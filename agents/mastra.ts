// Harness 3: Mastra. Sentry's built-in Mastra integration turns Mastra's own telemetry
// (via @mastra/observability) into gen_ai spans. No @mastra/sentry exporter: it conflicts.
import { Mastra } from '@mastra/core/mastra';
import { Agent } from '@mastra/core/agent';
import { MCPClient } from '@mastra/mcp';
import { SYSTEM_PROMPT } from '../shared/tasks.js';
import type { RunResult } from './loop.js';

export async function runMastraAgent(p: {
  provider: 'gemini' | 'openrouter';
  model: string;
  prompt: string;
  mcpUrl: string;
  agentName: string;
  conversationId: string;
  headers?: Record<string, string>;
}): Promise<RunResult> {
  let modelId: string;
  if (p.provider === 'gemini') {
    // Mastra's model router reads this variable for google/* models.
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ??= process.env.GEMINI_API_KEY;
    modelId = `google/${p.model}`;
  } else {
    if (!p.model.endsWith(':free')) throw new Error(`Refusing paid model ${p.model}: free models only`);
    modelId = `openrouter/${p.model}`;
  }
  const agent = new Agent({ id: p.agentName, name: p.agentName, instructions: SYSTEM_PROMPT, model: modelId });
  const mastra = new Mastra({
    agents: { [p.agentName]: agent },
    logger: false,
  });
  const mcp = new MCPClient({ id: `mcp-${p.conversationId}`, servers: { toolhospital: { url: new URL(p.mcpUrl), requestInit: { headers: p.headers ?? {} } } } });
  try {
    const result = await mastra.getAgent(p.agentName).generate(p.prompt, { toolsets: await mcp.listToolsets(), maxSteps: 10 });
    // Mastra's top-level toolResults lists only successful calls; failed MCP calls appear only
    // in steps[].content as tool-result items whose output.type is "error-text".
    const items = ((result.steps ?? []) as any[]).flatMap((st) => (st.content ?? []).filter((c: any) => c.type === 'tool-result'));
    const toolLog = items.map((c: any) => ({
      name: c.toolName ?? 'unknown',
      args: c.input,
      result: typeof c.output?.value === 'string' ? c.output.value : JSON.stringify(c.output?.value ?? c.output ?? null),
      isError: String(c.output?.type ?? '').startsWith('error'),
    }));
    const toolErrors = toolLog.filter((t) => t.isError).length;
    return {
      answer: result.text,
      ok: Boolean(result.text),
      turns: result.steps?.length ?? 0,
      toolCalls: toolLog.length,
      toolErrors,
      toolLog,
      tokens: { input: result.usage?.inputTokens ?? 0, output: result.usage?.outputTokens ?? 0, reasoning: result.usage?.reasoningTokens ?? 0 },
    };
  } finally {
    await mcp.disconnect();
  }
}
