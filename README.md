# Tool Hospital

An MCP server for OpenStreetMap that is treated like a patient. Three different AI agent
harnesses call its tools. Sentry Agent Tracing records every model call, every tool call and
every failure, connected in one trace from the agent to the server to the upstream API.

When a tool breaks, the calling agents report it with Sentry's
[Agent Feedback](https://docs.sentry.io/platforms/javascript/guides/node/mcp-monitoring/agent-feedback/).
A **doctor** agent reads that telemetry back through the Sentry API and prescribes changes to
the tools. Each change ships as a new toolset version, and every version runs on the same task
set, so the traces show before and after.

Built for the [DEV Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).
Only free models are used: Google AI Studio (Gemini, Gemma) and OpenRouter `:free` models.

## What's inside

| Path | What it is |
| --- | --- |
| `server/` | The MCP server (`@modelcontextprotocol/server` 2.x, Streamable HTTP). `tools/v1.ts`, `v2.ts`, … are the toolset versions. Sentry auto-instruments it and `mcpFeedbackIntegration()` adds `submit_feedback`. |
| `agents/loop.ts` | Harness 1: a hand-written agent loop with hand-written `gen_ai.*` spans. |
| `agents/aisdk.ts` | Harness 2: Vercel AI SDK 7, auto-instrumented. |
| `agents/mastra.ts` | Harness 3: Mastra, auto-instrumented through `@mastra/observability`. |
| `shared/judge.ts` | LLM-as-judge for every run, recorded as a `gen_ai.decide` span in the same conversation. |
| `shared/pricing.ts` | Shadow cost: free models are priced at the paid OpenRouter list price of the same model. |
| `doctor/` | The doctor agent (Mastra) and its read-only Sentry API tools. Reports go to `doctor/reports/`. |
| `scripts/bench.ts` | Runs every task × harness × toolset, interleaved, and logs to `runs/*.jsonl`. |
| `NOTES.md` | Lab notes: what the traces showed, in order. |

## Labels on every span

Each run sets Sentry scope attributes and sends the same values as `x-th-*` headers on its MCP
requests. The server copies them onto its own spans, so both sides of a trace can be grouped
the same way.

| Attribute | Meaning |
| --- | --- |
| `th.task` | The task id from `shared/tasks.ts` |
| `th.harness` | `loop`, `aisdk`, `mastra` or `doctor` |
| `th.model` | The model id |
| `th.run` | The run id, also used as `gen_ai.conversation.id` |
| `th.toolset` | The toolset version |
| `th.failure` | Server only: why a tool failed (`upstream_timeout`, `bad_query`, `invalid_arguments`, `empty_result`, …) |
| `th.answered` | On the `gen_ai.decide` span: whether the judge counted the run as answered |
| `th.grounded` | On the `gen_ai.decide` span: the judge's grounding score |

## Run it

```bash
cp .env.example .env          # Sentry DSN + read-only token, GEMINI_API_KEY, OPENROUTER_API_KEY
npm install
TOOLSET_VERSION=1.0.0 npm run server     # v1 on :8787 (toolset N listens on 8786+N)
npm run agent -- --harness loop --model gemini-3.1-flash-lite --task berlin-pharmacy
npm run bench -- --toolsets 1 --harnesses loop,aisdk,mastra --label v1-baseline
npm run doctor -- --toolset 1.0.0
```
