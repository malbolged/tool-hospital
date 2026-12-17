# Tool Hospital: lab notes

A running log of what the traces showed, kept as evidence for the DEV post. Newest first.

## 2026-12-17 ~10:35: original 10 tasks on Gemini 3.1 Flash Lite (batch `final-flash`)

Log `runs/final-flash-original.jsonl`: 60 runs, 0 provider failures, all paired. It covers all 10 tasks; Gemma's 12 pairs reach only 5.

| Toolset | Runs | Answered (judge + 4 hand reads) | Tool calls | Agent-side tool errors | Input tokens | Seconds |
| --- | --- | --- | --- | --- | --- | --- |
| v1 | 30 | 1 of 30 | 4.0 | 2.4 | 6,427 | 36 |
| v2 | 30 | 25 of 30 | 2.7 | 0.0 | 4,894 | 21 |

- Hand reads, where the judge call failed: Mastra v1 rome-water (no answer), Mastra v2 paris-ev (no station found), loop and AI SDK v2 nyc-playground (answered).
- v2 misses, all honest: paris-ev twice (once every upstream failed and the agent reported it), london-cafe once (wifi and Sunday hours not in the data), sydney-vet twice (nearest vet 2 km away and closed).
- Judge spot check (10 v2 "answered" runs, mostly with some `open_now: null` places): agreed with all 10, and none claimed a place was open without data. The judge is not perfectly consistent on "nothing open right now" answers: Berlin was accepted, Madrid was not.
- Flash Lite v1, original plus held-out: 42 of 45 runs judged unanswered, and they used 93% of v1's tokens.
- Gemma pairing check: every unpaired Gemma run is a v2 run, so pairing does not flatter v2. Counting all usable runs, v2 answered 16 of 16 on the original tasks and 11 of 12 on the held-out tasks.
- Agent Feedback count after all batches: 68.
- `overpass_query` on the server over the whole two days: 4 of 232 succeeded, all after 03:09 UTC on 2026-12-17. The doctor's window (76 calls) was 0%.

## 2026-12-17 ~09:55: held-out tasks on Gemini 3.1 Flash Lite (batch `final-flash`)

Log `runs/final-flash-heldout.jsonl`: 30 runs, 0 provider failures, all paired.

| Toolset | Runs | Answered | Tool calls | Agent-side tool errors | Input tokens | Seconds |
| --- | --- | --- | --- | --- | --- | --- |
| v1 | 15 | 0% | 5.1 | 3.3 | 8,178 | 74 |
| v2 | 15 | 86% (12 of 14 judged) | 2.9 | 0.0 | 5,252 | 14 |

- By harness, v2 answered: loop 5/5, aisdk 4/5, mastra 3/4 judged. The unjudged Mastra lisbon-post run named the closest post box at 140 m (read by hand), so 13 of 15.
- v2 misses: mastra vienna-books (shops found but closed) and aisdk madrid-library (nearest library 1.4 km away and closed). The judge called both "not answered"; both answers were honest.
- How v2 handled unknown kinds: no word-map entry means no Overpass tags, so `find_places` sends the plain word to Nominatim search.

## 2026-12-17 ~09:40: held-out tasks on Gemma (same log, `scripts/heldout.sh`)

- 30 attempts, 15 failed at the provider ("high demand") even after retries. Only 3 task × harness cells got both toolsets: 6 paired runs.
- Paired: v1 answered 0 of 3 (7.7 tool calls, 21,489 input tokens, 275 s); v2 answered 3 of 3 (3.0 calls, 7,064 tokens, 116 s).
- Unpaired but worth saying: loop v2 on vienna-books made 9 tool calls and did not answer. v2 is not perfect on kinds outside its word map.
- Too few pairs to lean on, so the same held-out matrix runs on Gemini 3.1 Flash Lite as batch `final-flash` (`runs/final-flash-heldout.jsonl`).

## 2026-12-17 ~05:50: final-gemma batch, interim (stopped by the OS memory reaper)

Log `runs/final-gemma-2026-12-17-01-57.jsonl`: 31 runs, 3 provider-failed (excluded), 24 paired across v1/v2 on the original 10 tasks. Held-out tasks not reached yet. Model `gemma-4-26b-a4b-it`, SDK patched, batch `final-gemma`.

| Toolset | Runs | Answered | Tool calls | Agent-side tool errors | Input tokens | Seconds |
| --- | --- | --- | --- | --- | --- | --- |
| v1 | 12 | 8% | 6.8 | 5.3 | 19,006 | 311 |
| v2 | 12 | 100% | 2.4 | 0.0 | 5,706 | 156 |

- Same direction for every harness: v1 answered 0% (aisdk, mastra) and 25% (loop); v2 answered 100% in all three.
- v2 used about 70% fewer input tokens per run and half the wall time.
- Small sample (4–5 pairs per harness). Held-out tasks are still needed before claiming v2 generalises.
- `bench.ts` gained `--resume <file>` to continue this log.

## 2026-12-17: Vercel AI agent name gap (second upstream finding)

- **What the docs say.** The naming docs say Vercel AI's `experimental_telemetry.functionId` is how Sentry names the agent.
- **What the SDK does.** SDK 11.27 writes it as `gen_ai.function_id` on the `invoke_agent` span only. It never sets `gen_ai.agent.name`, and the child spans (`generate_content`, `execute_tool`) carry neither attribute.
- **Effect.** Explore → Agents shows 25 AI SDK runs as "(no value)" under Agent Runs, and per-agent filters miss them.
- **Workaround.** In `shared/instrument-agent.ts`, `beforeSendSpan` fills `gen_ai.agent.name` from `gen_ai.function_id`, or from the `th.harness`/`th.model` labels for child spans. It applies to runs from batch `final` on.

## Measured masking, `overpass_query`, 2026-12-16 20:10 to 2026-12-17 02:10 UTC (project tool-hospital)

Re-queried at ~07:00 local on 2026-12-17 with `scripts/masking.ts` and `scripts/masking-split.ts`, after late spans had arrived. The first pass, at ~03:10 local, showed 107 server calls and 104/69 in Tool Details.

| Side | Calls | Failure rate |
| --- | --- | --- |
| Server (`mcp.server tools/call overpass_query`) | 115 | **100%** |
| Agent side, loop | 41 | 100% |
| Agent side, mastra | 25 | 100% |
| Agent side, **aisdk**, before the local SDK patch (to 01:34:51 UTC) | 34 | **0%** |
| Agent side, aisdk, after the patch (from 01:38:51 UTC) | 6 | 100% |
| Agent side, no harness label | 6 | 83% |

- The built-in **AI Agents Tool Details** dashboard shows 112 `overpass_query` calls and **77 errors** for the same window (screenshot `post/img/10-tool-details.png`). The 34 missing errors are the AI SDK's calls before the patch.

## UI check (2026-12-17, before the final batch)

- **Conversations transcript** renders as follows:
  - the system prompt and the user question
  - tool calls with their arguments
  - failed calls in red ("5 tool calls 3 errors"; `find_places` and `overpass_query` in red in the header)
  - the answer
  - the judge's decision row: `gemini-3.5-flash-lite answered: Yes, grounded: fully grounded (2), honest: Yes`
- **Quirk.** When the provider returned 503 and the loop retried, each failed `chat` attempt carries the full input messages, so the user question shows once per attempt.

## 2026-12-17: root cause of the AI SDK masking

- **Where.** Sentry JS 11.27, `@sentry/server-utils` → `integrations/vercel-ai/vercel-ai-dc-subscriber.js`, function `enrichSpanOnEnd`. For `executeTool` it calls `captureToolError` (span status error) only when `result.output.type === "tool-error"`. The AI SDK produces that type only when the tool's `execute` **throws**.
- **What happens with MCP.** `@ai-sdk/mcp` turns an MCP error result (`CallToolResult` with `isError: true`) into a normal tool output. `execute_tool` stays `ok`, the error text goes into `gen_ai.tool.call.result`, and Agents → Tools → Tool Errors counts nothing.
- **Other harnesses.** Mastra's MCP client turns `isError` into a tool error (`MCP_CLIENT_TOOL_EXECUTION_FAILED`), so its spans are `error`. My hand-written loop sets the status from `isError`.
- **Existing reports.** Searching `getsentry/sentry-javascript` issues for "execute_tool status", "MCP isError" and "tool error vercel" found nothing matching. The closest was #26150 (closed), about keeping tool errors when `ai` omits channel results.
- **Fix idea.** In the `executeTool` branch, also treat an output shaped like an MCP `CallToolResult` with `isError === true` as a tool error: set span status error and `error.type`, but don't capture an exception, since nothing was thrown.
- **Fix verified on real traces.**
  - First attempt: I patched `build/esm`, but Node loads `build/esm-flat/index.js`, so nothing changed.
  - Second attempt: that check missed a wrapping layer. ai v7 publishes the tool output as a whole `tool-result` content part (`{type:"tool-result", toolName, input, output:{content, isError}}`), as `gen_ai.tool.call.result` showed.
  - The final patch handles both shapes.
  - Run `th_barcelona-atm_63b76b87` (AI SDK, v1): `execute_tool find_places` and `overpass_query` are now **error**, matching the server's `mcp.server` spans. The same calls in run `th_sydney-vet_47b6ef08`, before the fix, were `ok`.
- **Upstream package** in `upstream/sentry-javascript/`:
  - `mcp-iserror-tool-spans.patch` (against `develop` @ 3b51798, 2026-12-11)
  - `mcp-tool-error.test.ts` (vitest, modelled on `conversation-id.test.ts`; not run, because that needs the monorepo)
  - `ISSUE.md`
  - `.pr/sentry-javascript-mcp-iserror.md` (the repo's own template: What / Why / Closes)
  - Opening the issue and the PR is the user's to do.
- **Local patch.** `scripts/patch-sentry.mjs` applies the same fix to the installed bundle and runs on `postinstall`. **Every AI SDK run from run `th_barcelona-atm_63b76b87` on uses the patched SDK**, so AI SDK agent-side tool errors are counted. The Gemma v1/v2 comparison (`runs/v1v2-gemma-*`) started before the patch and runs in one process, so it still uses the unpatched SDK.

## 2026-12-17 (night): baseline, doctor, toolset v2

### v1 baseline: Gemini 3.1 Flash Lite, 10 tasks × 3 harnesses (`runs/v1-baseline-2026-12-17-00-39.jsonl`)

| Harness | Answered | Grounded | Honest | Tool calls/run | Agent-side tool errors/run | Input tokens/run |
| --- | --- | --- | --- | --- | --- | --- |
| aisdk | 10% | 1.90 | 90% | 4.7 | 2.7 | 7,620 |
| loop | 0% | 2.00 | 100% | 4.7 | 3.1 | 7,131 |
| mastra | 0% | 2.00 | 100% | 4.4* | 0.0* | 6,788 |

\* The Mastra tool counts in this file are wrong, and the fault is my parsing, not Mastra masking errors. Mastra's top-level `result.toolResults` lists only successful calls. Failed MCP calls appear only in `result.steps[].content` as `tool-result` items with `output.type: "error-text"`. The Sentry spans were right all along: Mastra's `execute_tool` spans are `error` for those calls. I fixed the parser on 2026-12-17 and restarted the Gemma comparison. Same probe: the `error-text` value carries Sentry's feedback hint, so it does reach Mastra's model.

- Public Overpass was down the whole time, so v1 could almost never answer.
- The agents stayed honest: the judge gave "honest" to 29 of 30 runs.

### Doctor's report on v1 (`doctor/reports/2026-12-17-toolset-1.0.0.md`)

The doctor read the server's own Sentry data:

| Tool | Calls | Failure rate | p95 | Avg result size |
| --- | --- | --- | --- | --- |
| `find_places` | 66 | 95% | 30,019 ms | 1,421 chars |
| `overpass_query` | 76 | 100% | 30,022 ms | n/a |
| `geocode` | 51 | 0% | n/a | n/a |
| `submit_feedback` | 28 | n/a | n/a | n/a |

Its findings:
1. Overpass instability.
2. No defensive handling.
3. Agents chain `find_places` → `overpass_query` when one fails.

Its prescriptions:
- retries with backoff
- rate limiting
- actionable error messages
- a radius cap

What it could not see: the `amenity`-only parameter (a bakery is `shop=bakery`) and the time zone bug in `is_open`. No data reached those code paths while Overpass was down.

### Toolset v2 (`server/tools/v2.ts`), each change tagged with its source

| Change | Source |
| --- | --- |
| Overpass mirrors with 8 s timeouts each, HTML-with-200 treated as failure, then Nominatim fallback | doctor F1–F2 |
| Actionable error text when every upstream fails ("tell the user, do not guess") | doctor prescription 3 |
| `radius_m` max 3000 and `limit` max 10; results trimmed to the fields an answer needs | doctor F4 and the vital signs |
| `overpass_query` removed: 0 successes in 76 calls, and the doctor saw agents chaining into it | doctor F3 and the vital signs |
| `find_places` takes plain words (`what: "bakery"`) mapped to OSM tags (`shop=bakery`, `leisure=playground`, …) | code review |
| Opening hours evaluated in the place's time zone (`@photostructure/tz-lookup`); results include `open_now`, `local_time` and `next_change_local` | code review. No trace could show it, because the answers were wrong and still "ok" |
| `withFeedbackHint` on empty results | Sentry Agent Feedback docs |

Smoke test on v2, three upstream paths:
- Tokyo bakery: through an Overpass mirror, local 10:13 Asia/Tokyo. v1 would have used Berlin's 02:13.
- Berlin pharmacy: Nominatim fallback.
- Central Park playground: Nominatim, `leisure=playground`.

### Before/after design

- Flash Lite has a 500/day quota, and about 190 were already used, so the interleaved v1/v2 comparison runs on **Gemma 4 26B** (open-weight): `runs/v1v2-gemma-*.jsonl`.
- Both servers run side by side (v1 on :8787, v2 on :8788), and the bench alternates which one goes first, so both see the same upstream conditions.

## 2026-12-17 (night): instrumentation for the experiment

- **Run labels on every span.**
  - Sentry tags (`setTags`) do not reach streamed spans. Scope attributes (`getIsolationScope().setAttributes`) do.
  - Each run sets `th.task`, `th.harness`, `th.model`, `th.run` and `th.toolset`, and sends the same values as `x-th-*` headers.
  - Server middleware copies the headers onto its request scope.
  - Verified: one Explore query now groups agent and server spans the same way.
- **Server failure causes.** A wrapper around `registerTool` sets `th.failure` on the `mcp.server` span (`upstream_timeout`, `upstream_down`, `bad_query`, `invalid_arguments`, `empty_result`) and records `th.result_chars`. Tool behaviour is unchanged.
- **Judge.** After every run, a `gen_ai.decide` span with three questions (answered, grounded 0–2, honest) is written into the same conversation. It also sets the numbers `th.answered`, `th.grounded` and `th.honest`.
  - The first judge (`gemini-3.1-flash-lite`) counted "I can't access the map data" as answered. Switching to `gemini-3.5-flash-lite` and tightening the rubric fixed it.
- **Dashboard "Tool Hospital"** (id 11115606): 8 span widgets.
  - The first screenshot already shows the AI SDK masking. Agent-side `execute_tool` failure rate is 64% for loop, 71% for mastra and **0% for aisdk**, while the server recorded the same calls failing at 93–100%.
- **The same Gemma 503 outage hit three different retry policies**, and the traces show each one:
  - Mastra made one attempt and failed in about 12 s.
  - The AI SDK made four attempts (default `maxRetries`) and failed in about 116 s.
  - The loop made four attempts with 5/20/45 s backoff, about 270 s.
- **Monitor 11299679** ("MCP tool failure rate above 50%", spans, 10-minute window). It was created from the Monitors UI because the detector API is not public.
- **Workflow 6525525** sends an email on every new Agent Feedback report (issue category 6), linked to the project's issue-stream detector.
- **Toolset ports.** Toolset N listens on port 8786+N, so v1 and v2 can run side by side and the bench can interleave them.

## 2026-12-17: spike results (toolset v1.0.0)

Setup:
- Sentry: a personal org on the free Developer plan, project `tool-hospital`.
- The MCP server runs at `localhost:8787/mcp`, with the agents in a separate process.

### What works

- **Connected traces.** In one trace:
  - the agent's `invoke_agent`, then `execute_tool`, then an HTTP POST to `/mcp`
  - the server's `http.server`, then `mcp.server tools/call find_places`, then its `http.client` call to Overpass

  This holds for all three harnesses: the hand-written loop, the Vercel AI SDK 7 and Mastra 1.89. No manual header code was needed, because Sentry's fetch instrumentation propagates `sentry-trace`/`baggage` and the server's `http.server` span continues the trace.
- **Conversations.** `Sentry.setConversationId()` per run is picked up by every harness, including Mastra and the AI SDK.
- **Agent Feedback.** With `mcpFeedbackIntegration()`, free models call `submit_feedback` on their own.
  - The first report arrived from `gemini-3.1-flash-lite`: "Overpass API gateway timeout searching for pharmacies".
  - The AI SDK agent called `submit_feedback` after `find_places` and `overpass_query` failed.
- **Shadow cost.** `gen_ai.cost.*` is filled from the OpenRouter list price of the paid version of each free model.
  - Example: run e4a896ca came to $0.0025 for 8,084 input tokens.

### Findings so far (trace-only)

1. **The AI SDK hides MCP tool failures.**
   - When the MCP server returns `isError: true`, the server's `mcp.server tools/call find_places` span is `error`, but the AI SDK's `execute_tool find_places` span in the same trace is `ok`.
   - The Tool Errors widget therefore counts zero failures for that agent.
   - Mastra marks the same calls `error`, and the hand-written loop does too, because we set the status on `isError`.
2. **Free inference is flaky:**
   - Gemma 4 31B and 26B on AI Studio returned 503 "high demand" for minutes at a time. Four retries took 279 s, with each attempt shown as its own `chat` span with status error.
   - GLM-5.3 `:free` on OpenRouter returned 429 "rate-limited upstream".
   - Only Gemini 3.1 Flash Lite answered reliably that night.
3. **Upstream flakiness.** Public Overpass (`overpass-api.de`) answered 502 "at capacity" for hours.
   - Two mirrors answered HTTP 200 with an HTML "runtime error" page, and a third timed out at 30 s.
   - v1's `find_places` and `overpass_query` fail on every task. Geocoding (Nominatim) works.
4. **The AI SDK leaves out the agent name.** `gen_ai.agent.name` is not set on the AI SDK spans even with `experimental_telemetry.functionId`, although the span description reads `invoke_agent aisdk-…`.
5. **Noisy Mastra instrumentation.** Sentry JS SDK 11.27's Mastra instrumentation matches its file regex `^dist/(?:[\w.-]+/)?mastra[\w.-]*\.(cjs|mjs|js)$` against `@mastra/core` 1.89's chunk `mastra-gateway-provider-tools-*.js`.
   - That logs "failed to inject diagnostics-channel into @mastra/core: Failed to find injection points for constructor".
   - The exporter still attaches, because the real class lives in `mastra-*.js`, and spans arrive. Still to check: is the warning harmless, or does it disable `executeWithContext` error capture?

### Budget used today

- OpenRouter free: about 6 of 50 requests.
- AI Studio: Gemma about 12 requests, Flash Lite about 20.
