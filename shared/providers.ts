// Two chat providers behind one small interface, so the hand-written loop can run any model.
// - "gemini": Google AI Studio REST (Gemini and the open-weight Gemma models), free tier.
// - "openrouter": OpenRouter chat completions, `:free` models only.
import { generate, type GContent, type GPart } from './gemini.js';

export type ToolCall = { id: string; name: string; args: Record<string, unknown> };
export type Msg =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; reasoning?: string; toolCalls: ToolCall[]; raw?: unknown }
  | { role: 'tool'; toolCallId: string; name: string; result: string; isError: boolean };

export type ToolDecl = { name: string; description: string; parameters: Record<string, unknown> };

export type Usage = { input: number; output: number; reasoning: number; cached: number };

export type ChatResult = {
  message: Extract<Msg, { role: 'assistant' }>;
  usage: Usage;
  finishReason: string;
  responseModel: string;
  responseId?: string;
};

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = status === 429 ? 'RateLimited' : status >= 500 ? 'ProviderUnavailable' : status === 0 ? 'Timeout' : 'ProviderError';
  }
}

export type Provider = {
  name: 'gemini' | 'openrouter';
  /** OTel gen_ai.provider.name */
  otelName: string;
  chat(p: { model: string; system: string; messages: Msg[]; tools: ToolDecl[] }): Promise<ChatResult>;
};

// ---------- Google AI Studio ----------

function toGemini(messages: Msg[]): GContent[] {
  const out: GContent[] = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', parts: [{ text: m.text }] });
    else if (m.role === 'assistant') {
      // Send back the model's own parts untouched: Gemini needs its thought signatures.
      out.push((m.raw as GContent) ?? { role: 'model', parts: [{ text: m.text }] });
    } else {
      const part: GPart = { functionResponse: { name: m.name, id: m.toolCallId, response: { result: m.result } } };
      const last = out.at(-1);
      if (last?.role === 'user' && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: 'user', parts: [part] });
    }
  }
  return out;
}

export const gemini: Provider = {
  name: 'gemini',
  otelName: 'gcp.gemini',
  async chat({ model, system, messages, tools }) {
    let r;
    try {
      r = await generate({ model, system, contents: toGemini(messages), tools, timeoutMs: 180_000 });
    } catch (e: any) {
      throw new ProviderError(e.message, e.status ?? 0);
    }
    const parts = r.content.parts;
    const toolCalls = parts
      .filter((p) => p.functionCall)
      .map((p, i) => ({ id: p.functionCall!.id ?? `call_${i}`, name: p.functionCall!.name, args: p.functionCall!.args ?? {} }));
    const u = r.usage;
    const reasoning = u.thoughtsTokenCount ?? 0;
    return {
      message: {
        role: 'assistant',
        text: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(''),
        reasoning: parts.filter((p) => p.thought).map((p) => p.text).join('') || undefined,
        toolCalls,
        raw: r.content,
      },
      // Gemini leaves thinking tokens out of candidatesTokenCount; Sentry wants them inside output.
      usage: {
        input: (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0),
        output: (u.candidatesTokenCount ?? 0) + reasoning,
        reasoning,
        cached: u.cachedContentTokenCount ?? 0,
      },
      finishReason: r.finishReason,
      responseModel: r.modelVersion,
      responseId: r.responseId,
    };
  },
};

// ---------- OpenRouter ----------

function toOpenAI(system: string, messages: Msg[]) {
  const out: any[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant')
      out.push({
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls.length
          ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
          : {}),
      });
    else out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.result });
  }
  return out;
}

export const openrouter: Provider = {
  name: 'openrouter',
  otelName: 'openrouter',
  async chat({ model, system, messages, tools }) {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) throw new ProviderError('OPENROUTER_API_KEY is not set', 401);
    if (!model.endsWith(':free') && model !== 'openrouter/free') throw new ProviderError(`Refusing paid model ${model}: free models only`, 400);
    let res: Response;
    try {
      res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-title': 'Tool Hospital' },
        body: JSON.stringify({
          model,
          messages: toOpenAI(system, messages),
          tools: tools.map((t) => ({ type: 'function', function: t })),
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (e) {
      throw new ProviderError(`request failed: ${(e as Error).message}`, 0);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body.error) {
      throw new ProviderError(`${res.status} ${JSON.stringify(body.error ?? body).slice(0, 300)}`, body.error?.code ?? res.status);
    }
    const choice = body.choices?.[0];
    const msg = choice?.message ?? {};
    const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((c: any, i: number) => {
      let args: Record<string, unknown> = {};
      try {
        args = c.function.arguments ? JSON.parse(c.function.arguments) : {};
      } catch {
        // Keep the raw string so the trace shows exactly what the model produced.
        args = { __unparseable_arguments: c.function.arguments };
      }
      return { id: c.id ?? `call_${i}`, name: c.function.name, args };
    });
    const u = body.usage ?? {};
    return {
      message: { role: 'assistant', text: msg.content ?? '', reasoning: msg.reasoning ?? undefined, toolCalls },
      usage: {
        input: u.prompt_tokens ?? 0,
        output: u.completion_tokens ?? 0,
        reasoning: u.completion_tokens_details?.reasoning_tokens ?? 0,
        cached: u.prompt_tokens_details?.cached_tokens ?? 0,
      },
      finishReason: choice?.finish_reason ?? 'unknown',
      responseModel: body.model ?? model,
      responseId: body.id,
    };
  },
};

export const providers = { gemini, openrouter };
