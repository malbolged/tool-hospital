// Harness 2: Vercel AI SDK 7. Sentry's vercelAIIntegration instruments it automatically;
// we only name the agent (functionId). Free models only: AI Studio or OpenRouter `:free`.
import { generateText, isStepCount } from 'ai';
import { createMCPClient } from '@ai-sdk/mcp';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { SYSTEM_PROMPT } from '../shared/tasks.js';
import type { RunResult } from './loop.js';

function model(provider: 'gemini' | 'openrouter', id: string) {
  if (provider === 'gemini') return createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY })(id);
  if (!id.endsWith(':free')) throw new Error(`Refusing paid model ${id}: free models only`);
  return createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY })(id);
}

export async function runAiSdkAgent(p: { provider: 'gemini' | 'openrouter'; model: string; prompt: string; mcpUrl: string; agentName: string; headers?: Record<string, string> }): Promise<RunResult> {
  const mcp = await createMCPClient({ transport: { type: 'http', url: p.mcpUrl, headers: p.headers } });
  try {
    const tools = await mcp.tools();
    const result = await generateText({
      model: model(p.provider, p.model),
      system: SYSTEM_PROMPT,
      prompt: p.prompt,
      tools,
      stopWhen: isStepCount(10),
      maxRetries: 3,
      experimental_telemetry: { isEnabled: true, functionId: p.agentName },
    });
    const content = result.steps.flatMap((s) => s.content ?? []) as Array<{ type: string; output?: any; toolName?: string; input?: unknown; error?: unknown }>;
    const toolLog = content
      .filter((c) => c.type === 'tool-result' || c.type === 'tool-error')
      .map((c) => {
        const out = c.type === 'tool-error' ? c.error : c.output;
        const text = Array.isArray(out?.content) ? out.content.map((x: any) => x.text ?? '').join('') : typeof out === 'string' ? out : JSON.stringify(out);
        return { name: c.toolName ?? 'unknown', args: c.input, result: text, isError: c.type === 'tool-error' || Boolean(out?.isError) };
      });
    const results = content.filter((c) => c.type === 'tool-result');
    const errors = content.filter((c) => c.type === 'tool-error' || (c.type === 'tool-result' && c.output?.isError));
    return {
      answer: result.text,
      ok: Boolean(result.text),
      turns: result.steps.length,
      toolCalls: results.length + content.filter((c) => c.type === 'tool-error').length,
      toolErrors: errors.length,
      toolLog,
      tokens: { input: result.usage.inputTokens ?? 0, output: result.usage.outputTokens ?? 0, reasoning: result.usage.outputTokenDetails?.reasoningTokens ?? 0 },
    };
  } finally {
    await mcp.close();
  }
}
