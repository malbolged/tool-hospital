// Minimal Gemini API (AI Studio) client over REST, with function calling.
// Works for Gemini and for the open-weight Gemma 4 models served by the same API.

export type GPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; id?: string; response: Record<string, unknown> };
};

export type GContent = { role: 'user' | 'model'; parts: GPart[] };

export type FunctionDecl = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type Usage = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  cachedContentTokenCount?: number;
  toolUsePromptTokenCount?: number;
  totalTokenCount?: number;
};

export type GenerateResult = {
  content: GContent;
  usage: Usage;
  finishReason: string;
  modelVersion: string;
  responseId?: string;
};

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly model: string,
  ) {
    super(message);
    this.name = status === 429 ? 'RateLimited' : status >= 500 ? 'ModelOverloaded' : status === 0 ? 'Timeout' : 'ModelError';
  }
}

export async function generate(opts: {
  model: string;
  system: string;
  contents: GContent[];
  tools?: FunctionDecl[];
  thinkingLevel?: 'low' | 'high';
  timeoutMs?: number;
}): Promise<GenerateResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError('GEMINI_API_KEY is not set', 401, opts.model);

  const generationConfig: Record<string, unknown> = {
    thinkingConfig: { includeThoughts: true, ...(opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {}) },
  };
  const body = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: opts.contents,
    ...(opts.tools?.length ? { tools: [{ functionDeclarations: opts.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] } : {}),
    generationConfig,
  };

  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${opts.model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 240_000),
    });
  } catch (e) {
    throw new GeminiError(`request failed: ${(e as Error).message}`, 0, opts.model);
  }
  if (!res.ok) {
    const text = await res.text();
    throw new GeminiError(`${res.status} ${text.slice(0, 300)}`, res.status, opts.model);
  }
  const json = (await res.json()) as {
    candidates?: { content?: GContent; finishReason?: string }[];
    usageMetadata?: Usage;
    modelVersion?: string;
    responseId?: string;
    promptFeedback?: { blockReason?: string };
  };
  const cand = json.candidates?.[0];
  if (!cand?.content) {
    throw new GeminiError(`empty candidate (${json.promptFeedback?.blockReason ?? cand?.finishReason ?? 'unknown'})`, 200, opts.model);
  }
  return {
    content: { role: 'model', parts: cand.content.parts ?? [] },
    usage: json.usageMetadata ?? {},
    finishReason: cand.finishReason ?? 'STOP',
    modelVersion: json.modelVersion ?? opts.model,
    responseId: json.responseId,
  };
}
