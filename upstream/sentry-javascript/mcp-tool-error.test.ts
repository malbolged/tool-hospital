// Proposed test for getsentry/sentry-javascript:
//   packages/server-utils/test/integrations/vercel-ai/mcp-tool-error.test.ts
// Modelled on conversation-id.test.ts in the same folder.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getMainCarrier, setCurrentClient, spanToStaticSpanJSON } from '@sentry/core';
import type { Span } from '@sentry/core';
import { createSpanFromMessage, enrichSpanOnEnd } from '../../../src/integrations/vercel-ai/vercel-ai-dc-subscriber';
import { getDefaultTestClientOptions, TestClient } from '../../mocks/client';

type Message = Parameters<typeof createSpanFromMessage>[0];
const channelOptions = {} as Parameters<typeof createSpanFromMessage>[1];

describe('Vercel AI SDK MCP tool errors', () => {
  let endedSpans: Span[];
  let captured: unknown[];

  beforeEach(() => {
    getMainCarrier().__SENTRY__ = undefined;
    const client = new TestClient(
      getDefaultTestClientOptions({
        dsn: 'https://public@dsn.ingest.sentry.io/1337',
        tracesSampleRate: 1,
        beforeSend: event => {
          captured.push(event);
          return null;
        },
      }),
    );
    setCurrentClient(client);
    client.init();
    endedSpans = [];
    captured = [];
    client.on('spanEnd', span => endedSpans.push(span));
  });

  afterEach(() => {
    getMainCarrier().__SENTRY__ = undefined;
  });

  function runTool(output: unknown) {
    const message: Message = {
      type: 'executeTool',
      event: { callId: 'call-1', toolCall: { toolName: 'find_places', toolCallId: 'tc-1', input: {} } },
      result: { output },
    } as Message;
    const span = createSpanFromMessage(message, channelOptions)!;
    enrichSpanOnEnd(span, message);
    span.end();
    return spanToStaticSpanJSON(endedSpans[endedSpans.length - 1]!);
  }

  it('marks an MCP CallToolResult with isError: true as a failed tool span', () => {
    const json = runTool({ content: [{ type: 'text', text: 'Upstream returned 502' }], isError: true });
    expect(json.status).toBe('tool_error');
    // Nothing was thrown, so no exception is captured.
    expect(captured).toHaveLength(0);
  });

  it('marks the result as failed when ai v7 wraps it in a tool-result content part', () => {
    // This is the shape ai v7 publishes for tools from `@ai-sdk/mcp` (seen in real traces).
    const json = runTool({
      type: 'tool-result',
      toolCallId: 'tc-1',
      toolName: 'find_places',
      input: {},
      output: { content: [{ type: 'text', text: 'Upstream returned 502' }], isError: true },
    });
    expect(json.status).toBe('tool_error');
    expect(captured).toHaveLength(0);
  });

  it('leaves a successful MCP CallToolResult as ok', () => {
    const json = runTool({ content: [{ type: 'text', text: '[]' }], isError: false });
    expect(json.status).not.toBe('tool_error');
  });

  it('does not treat an arbitrary tool output with an isError field as MCP', () => {
    const json = runTool({ isError: true, value: 'not an MCP result' });
    expect(json.status).not.toBe('tool_error');
  });
});
