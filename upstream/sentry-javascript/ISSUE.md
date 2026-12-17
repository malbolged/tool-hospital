# Vercel AI: execute_tool spans stay "ok" when an MCP tool returns isError: true (while Sentry's own mcp.server span says error)

**SDK:** `@sentry/node` 11.27.0 (`@sentry/server-utils` 11.27.0), `ai` 7.1.9, `@ai-sdk/mcp` 2.0.117

## What happens

1. An agent built with the Vercel AI SDK calls MCP tools through `@ai-sdk/mcp`.
2. When a tool fails, the MCP server replies with a `CallToolResult` with `isError: true`.
3. The server's own span, `mcp.server tools/call find_places`, is `error`.
4. In the same trace, the agent's `execute_tool find_places` span is `ok`.
5. The built-in **AI Agents Tool Details** dashboard undercounts tool errors. In my project over 6 hours it showed 112 `overpass_query` calls with 77 errors, while the server's spans recorded 115 of 115 `overpass_query` calls as failed. Split by agent, the `execute_tool` failure rate was 100% for a Mastra agent (25 calls) and for hand-written spans (41 calls), and 0% for the Vercel AI agent (34 calls). After I patched the SDK locally, its next 6 calls were marked as errors.

Sentry's own MCP server instrumentation marks the same result as an error (`mcp.tool.result.is_error`), and so does Mastra's MCP client. Only the Vercel AI integration reports these calls as `ok`, so the two sides of one trace disagree.

## Why

`enrichSpanOnEnd` in `packages/server-utils/src/integrations/vercel-ai/vercel-ai-dc-subscriber.ts` marks a tool span as failed only when `result.output.type === 'tool-error'`. That only happens when the tool's `execute` throws.

`@ai-sdk/mcp` returns `{ content, isError: true }` as a normal output. ai v7 publishes it wrapped in a `tool-result` content part:

```json
{
  "type": "tool-result",
  "toolName": "find_places",
  "output": { "content": [{ "type": "text", "text": "Upstream returned 502" }], "isError": true }
}
```

## Expected

The `execute_tool` span is marked as failed, so it counts as a tool error. No exception needs to be captured, since nothing was thrown.

## How to reproduce

1. Run an MCP server whose tool returns an error result, for example by throwing inside a `registerTool` handler, which the MCP SDK turns into `isError: true`.
2. Call it from `generateText` with `tools: await createMCPClient({ transport: { type: 'http', url } }).tools()` and `experimental_telemetry: { isEnabled: true }`.
3. Open the trace in Sentry. `execute_tool` is `ok`, while `mcp.server tools/call` is `error`.

I have a small patch: a check for `isError` in the `executeTool` branch that sets the span status without capturing an exception. I've verified it against real traces by applying it to the installed 11.27 bundle. I also have a vitest file modelled on `conversation-id.test.ts`, but I haven't run it inside the monorepo yet. If this sounds like the right approach, I'm happy to open a PR.

Patch: https://github.com/malbolged/tool-hospital/blob/main/upstream/sentry-javascript/mcp-iserror-tool-spans.patch
Proposed test: https://github.com/malbolged/tool-hospital/blob/main/upstream/sentry-javascript/mcp-tool-error.test.ts
The project where this showed up, with the traces and numbers: https://github.com/malbolged/tool-hospital
