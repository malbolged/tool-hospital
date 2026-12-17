# fix(server-utils): Mark Vercel AI tool spans as failed when an MCP tool returns isError

## What

When a tool from `@ai-sdk/mcp` fails, the MCP server answers with a `CallToolResult` that has `isError: true`. The AI SDK passes that back as a normal tool result. Sentry's `execute_tool` span used to stay `ok`, so the call never counted as a tool error.

These spans are now marked as failed (`tool_error`). No exception is captured, because nothing was thrown. Both the bare result and the `tool-result` content part that ai v7 wraps it in are handled.

## Why

In one trace, Sentry's own `mcp.server tools/call` span was `error` while the calling agent's `execute_tool` span was `ok`. So the agent-side tool error rate for Vercel AI agents reads 0% while the server reports most of the same calls as failed. Mastra and hand-written spans report those calls as errors, so only the Vercel AI integration hides them.

I left exception capture out on purpose. An MCP error result is a reply from the server, not a crash in the app, and capturing it would open one issue per failed tool call.

Closes: #
