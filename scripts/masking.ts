// Server-side vs agent-side failure rate for one tool in a fixed window (read-only).
//   npx tsx scripts/masking.ts overpass_query 2026-12-16T20:10:00 2026-12-17T02:10:00
import 'dotenv/config';
const [tool = 'overpass_query', start = '2026-12-16T20:10:00', end = '2026-12-17T02:10:00'] = process.argv.slice(2);
const API = process.env.SENTRY_API!, ORG = process.env.SENTRY_ORG!;
if ((process.env.SENTRY_BLOCKED_ORGS ?? '').split(',').includes(ORG)) throw new Error('blocked org');
async function q(field: string[], query: string) {
  const qs = new URLSearchParams({ dataset: 'spans', start, end, utc: 'true', query, per_page: '50' });
  for (const f of field) qs.append('field', f);
  const r = await fetch(`${API}/organizations/${ORG}/events/?${qs}`, { headers: { authorization: `Bearer ${process.env.SENTRY_AUTH_TOKEN}` } });
  return ((await r.json()) as any).data as any[];
}
console.log('server', await q(['count()', 'failure_rate()'], `span.op:mcp.server span.description:"tools/call ${tool}"`));
console.log('agent', await q(['th.harness', 'th.sdk_patched', 'count()', 'failure_rate()'], `span.op:gen_ai.execute_tool gen_ai.tool.name:${tool}`));
