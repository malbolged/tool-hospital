// Harness 1: a hand-written agent loop with hand-written Sentry spans.
//   invoke_agent  ->  chat  ->  execute_tool  ->  chat  -> ...
// The MCP client talks to the server over HTTP. Sentry's fetch instrumentation adds the
// sentry-trace and baggage headers, so the server's spans join this trace.
import * as Sentry from '@sentry/node';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { providers, type Msg, type ToolDecl, type ChatResult } from '../shared/providers.js';

import type { ToolLogEntry } from '../shared/judge.js';

const MAX_TURNS = 10;
const clip = (s: string, n = 20_000) => (s.length > n ? `${s.slice(0, n)}…[+${s.length - n} chars]` : s);

function toSentryMessages(messages: Msg[]) {
  return messages.map((m) => {
    if (m.role === 'user') return { role: 'user', parts: [{ type: 'text', content: m.text }] };
    if (m.role === 'tool') return { role: 'tool', parts: [{ type: 'tool_call_response', id: m.toolCallId, result: clip(m.result) }] };
    return {
      role: 'assistant',
      parts: [
        ...(m.reasoning ? [{ type: 'reasoning', content: clip(m.reasoning) }] : []),
        ...(m.text ? [{ type: 'text', content: m.text }] : []),
        ...m.toolCalls.map((c) => ({ type: 'tool_call', id: c.id, name: c.name, arguments: JSON.stringify(c.args) })),
      ],
    };
  });
}

export type RunResult = {
  answer: string;
  ok: boolean;
  turns: number;
  toolCalls: number;
  toolErrors: number;
  tokens: { input: number; output: number; reasoning: number };
  toolLog?: ToolLogEntry[];
};

export async function runLoopAgent(p: {
  provider: 'gemini' | 'openrouter';
  model: string;
  system: string;
  prompt: string;
  mcpUrl: string;
  agentName: string;
  headers?: Record<string, string>;
}): Promise<RunResult> {
  const provider = providers[p.provider];
  const client = new Client({ name: `tool-hospital-${p.agentName}`, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(p.mcpUrl), { requestInit: { headers: p.headers ?? {} } }));
  const toolset = client.getServerVersion()?.version ?? 'unknown';
  Sentry.setTag('toolset.version', toolset);

  const listed = await client.listTools();
  const tools: ToolDecl[] = listed.tools.map((t) => ({ name: t.name, description: t.description ?? '', parameters: t.inputSchema as Record<string, unknown> }));
  const toolDefs = JSON.stringify(tools.map(({ name, description }) => ({ name, description })));

  const messages: Msg[] = [{ role: 'user', text: p.prompt }];
  const totals = { input: 0, output: 0, reasoning: 0 };
  let toolCalls = 0;
  let toolErrors = 0;
  const toolLog: ToolLogEntry[] = [];

  const common = {
    'gen_ai.agent.name': p.agentName,
    'gen_ai.provider.name': provider.otelName,
    'gen_ai.request.model': p.model,
    'tool_hospital.harness': 'loop',
    'tool_hospital.toolset_version': toolset,
  };

  try {
    return await Sentry.startSpan(
      {
        op: 'gen_ai.invoke_agent',
        name: `invoke_agent ${p.agentName}`,
        attributes: {
          ...common,
          'gen_ai.operation.name': 'invoke_agent',
          'gen_ai.system_instructions': p.system,
          'gen_ai.tool.definitions': toolDefs,
          'gen_ai.input.messages': JSON.stringify(toSentryMessages(messages)),
        },
      },
      async (agentSpan) => {
        for (let turn = 1; turn <= MAX_TURNS; turn++) {
          const r = await chatWithRetry(p, provider.otelName, common, messages, tools);
          totals.input += r.usage.input;
          totals.output += r.usage.output;
          totals.reasoning += r.usage.reasoning;
          messages.push(r.message);

          if (!r.message.toolCalls.length) {
            agentSpan.setAttributes({
              'gen_ai.output.messages': JSON.stringify([{ role: 'assistant', parts: [{ type: 'text', content: r.message.text }] }]),
              'gen_ai.response.model': r.responseModel,
              'gen_ai.usage.input_tokens': totals.input,
              'gen_ai.usage.output_tokens': totals.output,
              'gen_ai.usage.reasoning.output_tokens': totals.reasoning,
              'gen_ai.usage.total_tokens': totals.input + totals.output,
              'tool_hospital.turns': turn,
              'tool_hospital.tool_errors': toolErrors,
            });
            return { answer: r.message.text, ok: true, turns: turn, toolCalls, toolErrors, tokens: totals, toolLog };
          }

          // Model span is closed; now run the tools it asked for, each in its own span.
          for (const call of r.message.toolCalls) {
            toolCalls++;
            const result = await toolSpan(client, call, tools, common);
            if (result.isError) toolErrors++;
            toolLog.push({ name: call.name, args: call.args, result: result.text, isError: result.isError });
            messages.push({ role: 'tool', toolCallId: call.id, name: call.name, result: result.text, isError: result.isError });
          }
        }
        agentSpan.setStatus({ code: 2, message: 'max_turns_exceeded' });
        agentSpan.setAttribute('error.type', 'MaxTurnsExceeded');
        return { answer: '', ok: false, turns: MAX_TURNS, toolCalls, toolErrors, tokens: totals, toolLog };
      },
    );
  } finally {
    await client.close().catch(() => undefined);
  }
}

// Free tiers return 503 (overloaded) and 429 (rate limited) often. Each attempt is its own
// chat span, so the trace shows exactly how much time the retries cost.
const RETRY_DELAYS_MS = [5_000, 20_000, 45_000];

async function chatWithRetry(...args: Parameters<typeof chatSpan>): Promise<ChatResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await chatSpan(...args);
    } catch (e) {
      const retryable = ['ProviderUnavailable', 'RateLimited', 'Timeout'].includes((e as Error).name);
      if (!retryable || attempt >= RETRY_DELAYS_MS.length) throw e;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
}

async function chatSpan(
  p: { provider: 'gemini' | 'openrouter'; model: string; system: string },
  otelName: string,
  common: Record<string, string>,
  messages: Msg[],
  tools: ToolDecl[],
): Promise<ChatResult> {
  return Sentry.startSpan(
    {
      op: 'gen_ai.chat',
      name: `chat ${p.model}`,
      attributes: {
        ...common,
        'gen_ai.operation.name': 'chat',
        'gen_ai.input.messages': JSON.stringify(toSentryMessages(messages)),
        'gen_ai.system_instructions': p.system,
      },
    },
    async (span) => {
      try {
        const r = await providers[p.provider].chat({ model: p.model, system: p.system, messages, tools });
        span.setAttributes({
          'gen_ai.response.model': r.responseModel,
          ...(r.responseId ? { 'gen_ai.response.id': r.responseId } : {}),
          'gen_ai.response.finish_reasons': JSON.stringify([r.finishReason]),
          'gen_ai.output.messages': JSON.stringify(toSentryMessages([r.message])),
          'gen_ai.usage.input_tokens': r.usage.input,
          'gen_ai.usage.output_tokens': r.usage.output,
          'gen_ai.usage.reasoning.output_tokens': r.usage.reasoning,
          'gen_ai.usage.cache_read.input_tokens': r.usage.cached,
          'gen_ai.usage.total_tokens': r.usage.input + r.usage.output,

        });
        return r;
      } catch (e) {
        span.setStatus({ code: 2, message: (e as Error).message.slice(0, 200) });
        span.setAttribute('error.type', (e as Error).name);
        throw e;
      }
    },
  );
}

async function toolSpan(
  client: Client,
  call: { id: string; name: string; args: Record<string, unknown> },
  tools: ToolDecl[],
  common: Record<string, string>,
): Promise<{ text: string; isError: boolean }> {
  const tool = tools.find((t) => t.name === call.name);
  return Sentry.startSpan(
    {
      op: 'gen_ai.execute_tool',
      name: `execute_tool ${call.name}`,
      attributes: {
        ...common,
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.tool.name': call.name,
        'gen_ai.tool.description': tool?.description ?? 'unknown tool',
        'gen_ai.tool.call.id': call.id,
        'gen_ai.tool.call.arguments': JSON.stringify(call.args),
      },
    },
    async (span) => {
      let text: string;
      let isError: boolean;
      let errorType: string | undefined;
      if (!tool) {
        text = `Unknown tool "${call.name}". Available: ${tools.map((t) => t.name).join(', ')}`;
        isError = true;
        errorType = 'UnknownTool';
      } else {
        try {
          const r = await client.callTool({ name: call.name, arguments: call.args });
          text = (r.content as Array<{ type: string; text?: string }> | undefined)?.map((c) => c.text ?? '').join('\n') || JSON.stringify(r);
          isError = Boolean(r.isError);
          if (isError) errorType = /invalid|validation|expected/i.test(text) ? 'InvalidToolArguments' : 'ToolError';
        } catch (e) {
          text = `Tool call failed: ${(e as Error).message}`;
          isError = true;
          errorType = (e as Error).name || 'McpError';
        }
      }
      span.setAttribute('gen_ai.tool.call.result', clip(text));
      span.setAttribute('tool_hospital.result_chars', text.length);
      if (isError) {
        span.setStatus({ code: 2, message: text.slice(0, 200) });
        span.setAttribute('error.type', errorType ?? 'ToolError');
      }
      return { text, isError };
    },
  );
}
