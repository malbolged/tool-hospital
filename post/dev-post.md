---
title: "My agent's traces said its tool calls worked. The MCP server had failed 115 of 115."
published: true
tags: devchallenge, sentrychallenge, ai, mcp
cover_image: https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/cover.png
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).*

## What I Built

**Tool Hospital** is an MCP server that gives AI agents OpenStreetMap tools ("is there a pharmacy open right now near Alexanderplatz?"). I treated the server as a patient.

- **Three agents call it, each built on a different harness:** a hand-written loop with hand-written spans, the Vercel AI SDK 7, and Mastra. All of them run on free models only: the open-weight Gemma 4 26B and Gemini 3.1 Flash Lite.
- **Sentry Agent Tracing records everything in one trace.** That covers every model call and tool call, from the agent to the MCP server to the OpenStreetMap API behind it.
- **The agents report broken tools themselves**, using Sentry's new [Agent Feedback](https://docs.sentry.io/platforms/javascript/guides/node/mcp-monitoring/agent-feedback/) (`submit_feedback`).
- **A doctor agent reads the server's telemetry back.** It uses the Sentry API to read tool spans, failure causes, feedback reports and failing call arguments, then writes a diagnosis.
- **The fixes ship as toolset v2.** v1 and v2 run side by side on the same tasks, plus held-out tasks written after v2.
- **A judge scores every run.** It is a `gen_ai.decide` span that shows up inside Sentry's Conversations transcript.

It found two problems in Sentry's Vercel AI integration. I wrote the fix for one of them and verified it on real traces.

## Demo

{% embed https://www.youtube.com/watch?v=EdUmhiY9BAQ %}

A two-minute walkthrough of the traces, with no audio.

## Code

**[github.com/malbolged/tool-hospital](https://github.com/malbolged/tool-hospital)**. The repo has the server, the harnesses, the doctor, the judge, the raw run logs (`runs/*.jsonl`) and the lab notes (`NOTES.md`, every finding with its evidence).

## How I Traced My Agent with Sentry

**1. Three harnesses, three ways of instrumenting.**

| Harness | How the `gen_ai.*` spans get made |
| --- | --- |
| Hand-written loop | Manual `invoke_agent` → `chat` → `execute_tool`. Gemini's thinking tokens are counted inside `output_tokens`. |
| Vercel AI SDK 7 | Sentry's built-in `vercelAIIntegration` (no code) |
| Mastra | Sentry's built-in Mastra integration through `@mastra/observability` (no code) |

**2. One trace across processes.** The MCP server is a separate process on Streamable HTTP. Sentry's fetch instrumentation adds `sentry-trace`/`baggage` to the MCP requests, and the server's `http.server` span continues the trace. So the agent's `execute_tool find_places` contains the server's `mcp.server tools/call find_places`, which contains the upstream `POST overpass-api.de`.

**3. The same labels on both sides.** Each run sets scope attributes (`th.task`, `th.harness`, `th.model`, `th.toolset`). Tags don't reach streamed spans, but scope attributes do. The same values travel as `x-th-*` headers, and server middleware copies them onto the server's spans. That lets one Explore query compare what the agent saw with what the server saw.

**4. Why tools fail.** A wrapper around `registerTool` sets `th.failure` on the `mcp.server` span: `upstream_timeout`, `upstream_down`, `bad_query`, `empty_result` and so on.

**5. Conversations and a judge.** Every run calls `Sentry.setConversationId(run)`. A judge model then writes a `gen_ai.decide` span with three questions (answered, grounded, honest), and Sentry renders it as a row in the transcript.

**6. One cost basis.** Free models show $0, or prices from different sources. A `beforeSendSpan` hook prices every model-call span, in all three harnesses, at the paid OpenRouter list price of the same model ("shadow cost").

## What the Traces Showed

### 1. How the agent performs

Every task ran once per harness on v1 and once on v2, back to back, so both toolsets saw the same upstream outage. "Answered" is a judge's verdict (an apology doesn't count). When the judge call itself failed, I read the answer by hand; those runs are footnoted.

**Original 10 tasks, Gemini 3.1 Flash Lite.** 60 runs, all paired, no provider failures.

| Toolset | Harness | Runs | Answered | Tool calls | Tool errors (agent side) | Input tokens | Shadow cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v1 | hand-written loop | 10 | 0 of 10 | 4.3 | 2.6 | 6,983 | $0.0022 | 43 |
| v1 | Vercel AI SDK | 10 | 1 of 10 | 3.8 | 2.2 | 6,233 | $0.0020 | 32 |
| v1 | Mastra | 10 | 0 of 10* | 3.9 | 2.3 | 6,066 | $0.0019 | 33 |
| v2 | hand-written loop | 10 | 8 of 10* | 2.7 | 0.0 | 4,750 | $0.0015 | 22 |
| v2 | Vercel AI SDK | 10 | 8 of 10* | 2.7 | 0.0 | 4,837 | $0.0014 | 22 |
| v2 | Mastra | 10 | 9 of 10* | 2.7 | 0.0 | 5,095 | $0.0015 | 18 |
| **v1 all** | | 30 | **1 of 30** | 4.0 | 2.4 | 6,427 | $0.0020 | 36 |
| **v2 all** | | 30 | **25 of 30** | 2.7 | 0.0 | 4,894 | $0.0015 | 21 |

\* Four runs have no judge score. Read by hand: Mastra v1 Rome (no answer), Mastra v2 Paris (no station found), and both loop and AI SDK v2 on the NYC playground (answered, 265 m away).

v2's five misses: no EV charger found near the Eiffel Tower (twice; once every upstream failed, and the agent said so and filed a report), no café confirmed to have wifi and be open at 9:00 on a Sunday (the data doesn't say), and twice in Sydney, where the nearest vet was 2 km away and closed. All five answers were honest about it.

**Held-out tasks, Gemini 3.1 Flash Lite.** These were written after v2, for kinds of place its word map doesn't know. 30 runs, all paired, no provider failures.

| Toolset | Harness | Runs | Answered | Tool calls | Tool errors (agent side) | Input tokens | Shadow cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v1 | hand-written loop | 5 | 0 of 5 | 5.4 | 3.4 | 8,785 | $0.0028 | 71 |
| v1 | Vercel AI SDK | 5 | 0 of 5 | 4.8 | 3.0 | 7,831 | $0.0025 | 65 |
| v1 | Mastra | 5 | 0 of 5* | 5.0 | 3.4 | 7,919 | $0.0025 | 87 |
| v2 | hand-written loop | 5 | 5 of 5 | 2.8 | 0.0 | 4,897 | $0.0015 | 15 |
| v2 | Vercel AI SDK | 5 | 4 of 5 | 3.2 | 0.0 | 5,698 | $0.0017 | 15 |
| v2 | Mastra | 5 | 4 of 5* | 2.8 | 0.0 | 5,161 | $0.0015 | 12 |
| **v1 all** | | 15 | **0 of 15** | 5.1 | 3.3 | 8,178 | $0.0026 | 74 |
| **v2 all** | | 15 | **13 of 15** | 2.9 | 0.0 | 5,252 | $0.0016 | 14 |

\* Read by hand: Mastra v1 Vienna (no answer) and Mastra v2 Lisbon (named the closest post box, 140 m away).

**Second model: Gemma 4 26B.** Its free endpoint failed a lot of runs with "high demand" before any model reply. Those runs are excluded, and only task × harness cells with a usable run on both toolsets are paired. That left 12 pairs over 5 of the 10 original tasks:

| Toolset | Harness | Runs | Answered | Tool calls | Tool errors (agent side) | Input tokens | Shadow cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v1 | hand-written loop | 4 | 1 of 4 | 6.5 | 5.0 | 18,116 | $0.0019 | 419 |
| v1 | Vercel AI SDK | 5 | 0 of 5 | 6.6 | 5.2 | 18,445 | $0.0018 | 242 |
| v1 | Mastra | 3 | 0 of 3 | 7.3 | 6.0 | 21,127 | $0.0020 | 282 |
| v2 | hand-written loop | 4 | 4 of 4 | 2.3 | 0.0 | 5,009 | $0.0005 | 208 |
| v2 | Vercel AI SDK | 5 | 5 of 5 | 2.8 | 0.0 | 7,059 | $0.0007 | 163 |
| v2 | Mastra | 3 | 3 of 3 | 2.0 | 0.0 | 4,379 | $0.0005 | 73 |
| **v1 all** | | 12 | **1 of 12** | 6.8 | 5.3 | 19,006 | $0.0019 | 311 |
| **v2 all** | | 12 | **12 of 12** | 2.4 | 0.0 | 5,706 | $0.0006 | 156 |

The pairing doesn't flatter v2. Every unpaired Gemma run is a v2 run (v1 runs are longer, so they hit more 503s), and counting all usable runs, v2 answered 16 of 16 on the original tasks (one by hand-read) and 11 of 12 on the held-out ones (one by hand-read). Its one held-out miss: the loop agent made 9 tool calls for a Vienna bookshop and never answered.

### 2. What went wrong

**a) The data layer was down, and the agents kept calling it anyway.** Public Overpass answered 502 "at capacity" for hours. Two mirrors answered **HTTP 200 with an HTML error page**. In v1, over the 6 hours of data the doctor read:

| Tool | Calls | Failure rate | p95 latency |
| --- | --- | --- | --- |
| `find_places` | 66 | 95% | 30,019 ms |
| `overpass_query` (raw-query escape hatch) | 76 | 100% | 30,022 ms |

When `find_places` failed, agents fell back to writing raw Overpass QL. In that window it never worked once, and every attempt could burn up to 30 s. Over the whole experiment (two days, 232 server-side calls), 4 raw queries got through.

**b) One harness reported failed tool calls as successes.** Here are the same `overpass_query` calls over 6 hours (2026-12-16 20:10 to 2026-12-17 02:10 UTC), from both sides of the same traces:

| Side | Calls | Failure rate |
| --- | --- | --- |
| MCP server (`mcp.server tools/call`) | 115 | **100%** |
| Agent: hand-written loop | 41 | 100% |
| Agent: Mastra | 25 | 100% |
| Agent: **Vercel AI SDK**, before my fix | 34 | **0%** |
| Agent: Vercel AI SDK, after my fix | 6 | 100% |

Sentry's built-in AI Agents Tool Details dashboard showed 77 errors for 112 calls in that window. The 34 missing errors are the AI SDK agent's calls before the fix (one more call had no harness label).

I found the cause in Sentry's Vercel AI integration. It marks a tool span as failed only when the tool **throws**. MCP tools don't throw: they return `{ content, isError: true }`, and ai v7 wraps that in a `tool-result` part. So the error text lands in `gen_ai.tool.call.result` and the span stays green, while Sentry's own `mcp.server` span in the same trace says error.

I wrote the fix (one branch in `enrichSpanOnEnd`, no exception capture because nothing was thrown). The first version patched the wrong bundle, and the second missed the wrapping. The third turned those spans red on a real trace. The patch, a test and the issue write-up are in the repo under [`upstream/sentry-javascript/`](https://github.com/malbolged/tool-hospital/tree/main/upstream/sentry-javascript), and the upstream issue is [getsentry/sentry-javascript#27580](https://github.com/getsentry/sentry-javascript/issues/27580).

**c) A second, smaller gap.** The docs say Vercel AI's `functionId` names your agent. The SDK records it as `gen_ai.function_id`, and the Agents dashboard groups by `gen_ai.agent.name`, so every AI SDK run showed up as "(no value)". I fill the name in `beforeSendSpan` for now.

**d) Retries are configuration, and the traces show what they cost.** The free Gemma endpoint returned 503 "high demand" in bursts.
- Mastra (defaults) gave up after one attempt.
- The AI SDK (`maxRetries: 3`) and my loop (backoff of 5, 20 and 45 s) kept trying.

The same outage cost about 12 s, about 2 min or about 4.5 min per run, and each attempt shows as its own red `chat` span.

**e) A bug no trace could see.** v1's `is_open` evaluated opening hours in my server's time zone. I reproduced it with a plain MCP client at 10:51 in Tokyo. v1 said a Shibuya bakery with `Mo-Su 10:00-21:00` was **closed**, because it was 02:51 in Berlin. The span was green, because a wrong answer isn't an error. Overpass was down for most v1 runs, so few of them even got as far as checking hours, and a trace couldn't have flagged it anyway. I found it by reading the code.

### 3. How I fixed it

The doctor read v1's telemetry and prescribed:
1. retries with backoff
2. rate limiting
3. clearer error messages
4. a radius cap

It also claimed failures were worst "in high-density urban areas", and nothing in the data supports that. Doctors can be wrong too.

What shipped in v2, and where each change came from:

| Change | Source |
| --- | --- |
| Overpass mirrors with 8 s timeouts each; HTML-with-200 treated as failure | doctor (retries), my implementation |
| Nominatim as a second upstream when every mirror fails | me, from reading the traces |
| Actionable error text ("tell the user, do not guess") instead of raw 502s | doctor |
| `radius_m` capped at 3,000 m and results trimmed to the fields an answer needs (v1 averaged 1,421 chars) | doctor (radius), me (trimming) |
| `overpass_query` removed: 0 successes in the 76 calls the doctor read (4 in 232 over the whole experiment) | me, from the doctor's numbers |
| `find_places` takes plain words (`"bakery"` → `shop=bakery`; v1 only took `amenity=`) | code review |
| Opening hours evaluated in the place's own time zone | code review |

To check that v2 wasn't fitted to my ten tasks, I wrote five held-out tasks afterwards, for kinds of place v2's word map doesn't know: a bookshop, a post box, a laundromat, a library and a hospital.

On the original tasks, v2 answered 25 of 30 runs against v1's 1 of 30 on Flash Lite, and 12 of 12 against 1 of 12 on Gemma (tables in section 1). Input tokens per run fell 24% on Flash Lite and 70% on Gemma, whose v1 runs dragged on longer; wall time fell by 40–50%. Most of that gain during the outage comes from the Nominatim fallback: v2 had somewhere else to go when Overpass was down, and v1 didn't. The other changes show up as fewer calls (2.7 vs 4.0 per run on Flash Lite, 2.4 vs 6.8 on Gemma) and no raw-QL detours.

On the held-out tasks, v2 still answered most of the time, though not all of it (table in section 1). For a word its map doesn't know, v2 skips Overpass and sends the plain word to Nominatim's search, and that is what carried these tasks. When the first word found nothing, the agents tried others ("bookshop", "books", "bookstore"). The misses were honest ones: on the Vienna bookshop task the shops it found were closed, and on the Madrid library task the nearest library was 1.4 km away and closed. The judge marked both as not answered. That's strict, and not perfectly consistent: in Berlin it accepted "nothing is open right now, the nearest opens at 9:00" as an answer. I read 10 of v2's "answered" runs by hand, mostly ones where some places had no opening hours, and agreed with all 10. None claimed a place was open without data to back it.

## Traces and Screenshots

All from the personal Sentry project behind this entry.

**One trace across three processes.** The loop agent's `execute_tool find_places` contains the MCP server's `mcp.server tools/call find_places`, which contains the `POST overpass-api.de` call that came back 502. The server's `UpstreamError` is linked on the span.

![One trace: agent, MCP server, Overpass](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/01-connected-trace.png)

**Vercel AI SDK before the fix.** The tool output says `isError: true`, and the `execute_tool overpass_query` span has no error. The `mcp.server` span below it is red.

![AI SDK tool span ok while the tool returned isError](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/02-aisdk-before-fix.png)

**After the fix.** The same kind of call is now a Tool Error.

![AI SDK tool span marked Tool Error after the fix](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/03-aisdk-after-fix.png)

**Built-in AI Agents Tool Details** for the masking window: 112 `overpass_query` calls, 77 errors.

![Built-in Tool Details dashboard](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/10-tool-details.png)

**v1 in the Agent Activity timeline.** Failed tool calls, raw-query detours, and model calls retried after 503s.

![v1 agent timeline](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/04-agent-timeline-v1.png)

**Conversations, v1 then v2, same question.** v1 made 6 tool calls (5 failed) and apologised, and the judge row says `answered: No`. v2 made 2 calls, returned places with `open_now` in the place's own time zone, and got `answered: Yes`.

![v1 transcript with judge row](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/05-transcript-v1-judge.png)

![v2 transcript, same task](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/06-transcript-v2-same-task.png)

**Agent Feedback.** Reports the agents filed themselves through `submit_feedback`.

![Agent Feedback reports](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/07-agent-feedback.png)

**The doctor's own trace.** `tool-doctor` calling `toolHealth`, `toolSource` and `agentFeedback` against the Sentry API.

![Doctor agent trace](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/12-doctor-trace.png)

**Tool Hospital dashboard and the monitor.** The dashboard covers every run in its 12-hour window, including my early test batches, so its judge averages (v2 at 0.75–1.0 "answered") are lower than the tables above, which use only the final batches. The server-side widgets can't be split by batch: the batch label lives on the agent side.

![Tool Hospital dashboard](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/08-dashboard-top.png)

![Tool Hospital dashboard, lower widgets](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/09-dashboard-bottom.png)

![Failure-rate monitor](https://raw.githubusercontent.com/malbolged/tool-hospital/main/post/img/11-monitor.png)

## Bonus

- **Conversations.** Every run is one conversation: the agent, the server's tool spans and the judge's decision row. Failed tool calls are red, and `submit_feedback` shows what the agent reported.
- **Broken tool calls.**
  - The agents filed 68 Agent Feedback reports themselves, each one its own issue in Sentry (for example "Overpass API timing out searching for vets near Sydney Opera..." and "502 Gateway Timeout error when searching for Berlin pharmacies").
  - The AI SDK harness reported its failing calls as successes (bug and fix above).
- **Wasted tokens.** Across the 45 Flash Lite v1 runs (original and held-out), 42 never got an answer according to the judge. Those 42 used **307,814 of v1's 329,414 tokens (93%)**, mostly re-sending a growing context while the agent retried tools that couldn't work. v2 used 233,323 tokens over its 45 runs, 29% less in total. In the paired Gemma runs the same share was 91% (227,528 of 249,528 tokens), and v2's input tokens per run were 70% lower. The shadow-cost column puts a price on it: every model-call span carries `gen_ai.cost.*` at the paid list price of the same model, so the waste is visible in Sentry, not just in my logs.
