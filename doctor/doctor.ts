// The Tool Hospital doctor: a Mastra agent that reads the MCP server's own Sentry data
// (tool spans, failure causes, Agent Feedback reports, failing call arguments) and writes a
// diagnosis with concrete changes to the tool definitions. It is traced like any other agent.
//   npm run doctor -- --toolset 1.0.0 [--period 24h]
import * as Sentry from '@sentry/node';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { Mastra } from '@mastra/core/mastra';
import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { spans, feedback } from './sentry-api.js';

const { values } = parseArgs({
  options: {
    toolset: { type: 'string', default: '1.0.0' },
    period: { type: 'string', default: '24h' },
    model: { type: 'string', default: 'gemini-3.1-flash-lite' },
  },
});
const toolset = values.toolset!;
const period = values.period!;
process.env.GOOGLE_GENERATIVE_AI_API_KEY ??= process.env.GEMINI_API_KEY;

const toolHealth = createTool({
  id: 'tool_health',
  description:
    'Server-side health of every MCP tool for this toolset version: calls, failure rate, p95 latency, average result size in characters, grouped by failure cause (th.failure).',
  inputSchema: z.object({}),
  execute: async () =>
    spans({
      fields: ['span.description', 'th.failure', 'count()', 'failure_rate()', 'p95(span.duration)', 'avg(tags[th.result_chars,number])', 'max(tags[th.result_chars,number])'],
      query: `span.op:mcp.server th.toolset:${toolset} span.description:"tools/call*"`,
      sort: '-count()',
      period,
    }),
});

const toolHealthByHarness = createTool({
  id: 'tool_health_by_harness',
  description: 'Server-side tool calls and failure rate split by the calling agent harness (loop, aisdk, mastra) and task.',
  inputSchema: z.object({ tool: z.string().optional().describe('Tool name, e.g. find_places. Omit for all tools.') }),
  execute: async ({ tool }) =>
    spans({
      fields: ['span.description', 'th.harness', 'th.task', 'count()', 'failure_rate()'],
      query: `span.op:mcp.server th.toolset:${toolset} span.description:"tools/call ${tool ?? ''}*"`,
      sort: '-count()',
      limit: 100,
      period,
    }),
});

const agentFeedback = createTool({
  id: 'agent_feedback',
  description: 'Reports that calling agents filed with submit_feedback (Sentry Agent Feedback): what they tried, which tool, what went wrong.',
  inputSchema: z.object({}),
  execute: async () => feedback(30, period),
});

const failingCalls = createTool({
  id: 'failing_calls',
  description: 'Sample of failed tool calls as the calling agent saw them: the arguments the model sent and the error text it got back.',
  inputSchema: z.object({ tool: z.string().describe('Tool name, e.g. find_places'), limit: z.number().default(8) }),
  execute: async ({ tool, limit }) =>
    spans({
      fields: ['th.harness', 'th.task', 'gen_ai.tool.call.arguments', 'gen_ai.tool.call.result', 'span.status', 'timestamp'],
      query: `span.op:gen_ai.execute_tool th.toolset:${toolset.split('.')[0]} gen_ai.tool.name:${tool}`,
      sort: '-timestamp',
      limit,
      period,
    }).then((rows) =>
      rows.map((r) => ({ ...r, 'gen_ai.tool.call.result': String(r['gen_ai.tool.call.result'] ?? '').slice(0, 600) })),
    ),
});

const tokenCost = createTool({
  id: 'token_cost_by_task',
  description: 'Model-side cost of agent runs: input/output tokens and shadow cost per task and harness, from the invoke_agent spans.',
  inputSchema: z.object({}),
  execute: async () =>
    spans({
      fields: ['th.task', 'th.harness', 'count()', 'avg(gen_ai.usage.input_tokens)', 'avg(gen_ai.usage.output_tokens)', 'sum(gen_ai.cost.total_tokens)'],
      query: `span.op:gen_ai.invoke_agent th.toolset:${toolset.split('.')[0]}`,
      sort: '-avg(gen_ai.usage.input_tokens)',
      limit: 60,
      period,
    }),
});

const toolSource = createTool({
  id: 'tool_source',
  description: 'The TypeScript source of the current toolset: tool names, descriptions, input schemas and handlers.',
  inputSchema: z.object({}),
  execute: async () => readFileSync(`server/tools/v${toolset.split('.')[0]}.ts`, 'utf8'),
});

const INSTRUCTIONS = `You are the doctor for an MCP server that gives AI agents OpenStreetMap tools.
Your patients are the server's tools. Use your tools to read the server's Sentry telemetry, then write a diagnosis.

Method:
1. Read tool_health, agent_feedback and tool_source first.
2. For every tool that fails or returns very large results, read failing_calls and tool_health_by_harness for it.
3. Separate failures the tool design can fix (confusing parameters, missing fallbacks, oversized results, missing context such as time zones) from ones it cannot.
4. Check token_cost_by_task for runs that spend many tokens.

Write the diagnosis in Markdown with these sections:
## Vital signs: a short table per tool (calls, failure rate, p95 ms, avg result chars).
## Findings: numbered. Each one: what the telemetry shows (quote numbers and agent feedback), why it happens, severity (high/medium/low).
## Prescription: numbered, concrete changes to tool names, descriptions, input schemas, results or fallbacks, each linked to a finding.
Only claim what the data shows. If data is missing, say so.`;

const agent = new Agent({ id: 'tool-doctor', name: 'tool-doctor', instructions: INSTRUCTIONS, model: `google/${values.model}`, tools: { toolHealth, toolHealthByHarness, agentFeedback, failingCalls, tokenCost, toolSource } });
const mastra = new Mastra({ agents: { 'tool-doctor': agent }, logger: false });

const run = `doctor_v${toolset}_${randomUUID().slice(0, 8)}`;
const report = await Sentry.withIsolationScope(async () => {
  Sentry.setConversationId(run);
  Sentry.getIsolationScope().setAttributes({ 'th.harness': 'doctor', 'th.toolset': toolset, 'th.run': run });
  const r = await mastra.getAgent('tool-doctor').generate(`Diagnose toolset ${toolset} using data from the last ${period}.`, { maxSteps: 14 });
  return r.text;
});

mkdirSync('doctor/reports', { recursive: true });
const file = `doctor/reports/${new Date().toISOString().slice(0, 10)}-toolset-${toolset}.md`;
writeFileSync(file, `# Doctor's report: toolset ${toolset}\n\nRun \`${run}\`, model \`${values.model}\`, data from the last ${period}.\n\n${report}\n`);
console.log(report);
console.log(`\nwrote ${file}`);
await Sentry.flush(15_000);
