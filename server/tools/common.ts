// Shared by every toolset version: records WHY a tool failed on the server's mcp.server span.
// Sentry already marks the span as an error; `th.failure` separates causes the agent can fix
// (bad arguments, a bad query) from ones it can't (the upstream API is down).
import * as Sentry from '@sentry/node';
import { UpstreamError } from '../osm.js';

export type FailureCause = 'upstream_timeout' | 'upstream_rate_limited' | 'upstream_down' | 'bad_query' | 'invalid_arguments' | 'empty_result' | 'internal';

export function classify(e: unknown): FailureCause {
  if (e instanceof UpstreamError) {
    if (e.status === 0 || e.status === 504) return 'upstream_timeout';
    if (e.status === 429) return 'upstream_rate_limited';
    if (e.status === 400) return 'bad_query';
    return 'upstream_down';
  }
  if (e instanceof SyntaxError) return 'upstream_down'; // HTML error page where JSON was expected
  if (e instanceof RangeError || /invalid|unexpected|parse/i.test(String((e as Error)?.message))) return 'invalid_arguments';
  return 'internal';
}

const marked = new WeakSet<object>();

export function markFailure(cause: FailureCause, detail?: string) {
  const span = Sentry.getActiveSpan();
  if (span) marked.add(span);
  span?.setAttribute('th.failure', cause);
  if (detail) span?.setAttribute('th.failure_detail', detail.slice(0, 300));
}

export function markResult(text: string, items?: number) {
  const span = Sentry.getActiveSpan();
  span?.setAttribute('th.result_chars', text.length);
  if (items !== undefined) span?.setAttribute('th.result_items', items);
}

/**
 * Wraps every tool the server registers: classifies thrown errors and records result size on
 * the mcp.server span. Tool behaviour (results, errors) is unchanged.
 */
export function instrumentToolRegistration<S extends { registerTool: (...args: any[]) => any }>(server: S): S {
  const original = server.registerTool.bind(server);
  (server as any).registerTool = (name: string, config: unknown, handler: (...args: any[]) => Promise<any>) =>
    original(name, config, async (...args: any[]) => {
      try {
        const r = await handler(...args);
        const text = (r?.content ?? []).map((c: { text?: string }) => c.text ?? '').join('');
        markResult(text);
        const span = Sentry.getActiveSpan();
        if (r?.isError && !(span && marked.has(span))) markFailure('internal', text);
        return r;
      } catch (e) {
        markFailure(classify(e), (e as Error)?.message);
        throw e;
      }
    });
  return server;
}
