// Run one agent on one or more tasks and print a one-line summary per run.
//   npm run agent -- --harness loop --provider gemini --model gemini-3.1-flash-lite --task berlin-pharmacy
//   npm run agent -- --harness mastra --provider openrouter --model z-ai/glm-5.3:free --task all --toolset 2
// Toolset N is served on port 8786+N (v1 on 8787, v2 on 8788), so versions can run side by side.
import * as Sentry from '@sentry/node';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { TASKS, SYSTEM_PROMPT, taskById } from '../shared/tasks.js';
import { labelAttributes, labelHeaders, type RunLabels } from '../shared/labels.js';
import { runLoopAgent, type RunResult } from '../agents/loop.js';
import { judgeRun } from '../shared/judge.js';

export type Harness = 'loop' | 'aisdk' | 'mastra';
export type ProviderName = 'gemini' | 'openrouter';

export type RunSpec = { harness: Harness; provider: ProviderName; model: string; taskId: string; toolset: string };

export function mcpUrlFor(toolset: string) {
  return `http://localhost:${8786 + Number(toolset)}/mcp`;
}

export function agentNameFor(harness: string, model: string) {
  return `${harness}-${model.split('/').pop()!.replace(/:free$/, '')}`;
}

export async function runOne(spec: RunSpec): Promise<RunResult & { run: string; seconds: number; judgement: Awaited<ReturnType<typeof judgeRun>> }> {
  const task = taskById(spec.taskId);
  const run = `th_${spec.taskId}_${randomUUID().slice(0, 8)}`;
  const labels: RunLabels = { task: spec.taskId, harness: spec.harness, model: spec.model, run, toolset: spec.toolset };
  const agentName = agentNameFor(spec.harness, spec.model);
  const mcpUrl = mcpUrlFor(spec.toolset);
  const headers = labelHeaders(labels);
  const t0 = Date.now();
  let judgement: Awaited<ReturnType<typeof judgeRun>>;
  const result = await Sentry.withIsolationScope(async () => {
    Sentry.setConversationId(run);
    Sentry.getIsolationScope().setAttributes(labelAttributes(labels));
    const r = await runHarness();
    // A run where the provider failed before any model reply says nothing about the tools: don't judge it.
    if (!providerFailed(r)) judgement = await judgeRun({ agentName, question: task.prompt, answer: r.answer, toolLog: r.toolLog ?? [] });
    return r;
  });
  return { ...result, run, seconds: (Date.now() - t0) / 1000, judgement: judgement! };

  async function runHarness(): Promise<RunResult> {
    try {
      if (spec.harness === 'loop') {
        return await runLoopAgent({ provider: spec.provider, model: spec.model, system: SYSTEM_PROMPT, prompt: task.prompt, mcpUrl, agentName, headers });
      }
      if (spec.harness === 'mastra') {
        return await (await import('../agents/mastra.js')).runMastraAgent({ provider: spec.provider, model: spec.model, prompt: task.prompt, mcpUrl, agentName, conversationId: run, headers });
      }
      return await (await import('../agents/aisdk.js')).runAiSdkAgent({ provider: spec.provider, model: spec.model, prompt: task.prompt, mcpUrl, agentName, headers });
    } catch (e) {
      Sentry.captureException(e);
      console.error(`  ${spec.taskId}: ${(e as Error).name}: ${(e as Error).message.slice(0, 200)}`);
      return { answer: '', ok: false, turns: 0, toolCalls: 0, toolErrors: 0, tokens: { input: 0, output: 0, reasoning: 0 } };
    }
  }
}

/** True when no model reply came back at all (free-tier 503/429), so the run never reached the tools. */
export function providerFailed(r: RunResult): boolean {
  return !r.answer && r.tokens.input === 0 && r.toolCalls === 0;
}

export function summarize(spec: RunSpec, r: Awaited<ReturnType<typeof runOne>>) {
  return `${agentNameFor(spec.harness, spec.model)} v${spec.toolset} ${spec.taskId} ${r.ok ? 'ok' : 'FAIL'} ${r.seconds.toFixed(1)}s turns=${r.turns} tools=${r.toolCalls} in=${r.tokens.input} out=${r.tokens.output} judge=${r.judgement ? `a${+r.judgement.answered}g${r.judgement.grounded}h${+r.judgement.honest}` : providerFailed(r) ? 'provider-failed' : 'n/a'} run=${r.run}`;
}

// CLI
if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('run.ts')) {
  const { values } = parseArgs({
    options: {
      harness: { type: 'string', default: 'loop' },
      provider: { type: 'string', default: 'gemini' },
      model: { type: 'string', default: 'gemini-3.1-flash-lite' },
      task: { type: 'string', default: 'berlin-pharmacy' },
      toolset: { type: 'string', default: '1' },
    },
  });
  const taskIds = values.task === 'all' ? TASKS.map((t) => t.id) : values.task!.split(',');
  for (const taskId of taskIds) {
    const spec: RunSpec = { harness: values.harness as Harness, provider: values.provider as ProviderName, model: values.model!, taskId, toolset: values.toolset! };
    const r = await runOne(spec);
    console.log(summarize(spec, r));
    if (r.answer) console.log(`  > ${r.answer.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  await Sentry.flush(15_000);
}
