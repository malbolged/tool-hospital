// Did any server-side overpass_query call ever succeed? Read-only.
//   npx tsx scripts/overpass-ok.ts
import 'dotenv/config';
const API = process.env.SENTRY_API!, ORG = process.env.SENTRY_ORG!;
if ((process.env.SENTRY_BLOCKED_ORGS ?? '').split(',').includes(ORG)) throw new Error('blocked org');
async function q(field: string[], query: string, extra: Record<string, string> = {}) {
  const qs = new URLSearchParams({ dataset: 'spans', statsPeriod: '48h', query, per_page: '50', ...extra });
  for (const f of field) qs.append('field', f);
  const r = await fetch(`${API}/organizations/${ORG}/events/?${qs}`, { headers: { authorization: `Bearer ${process.env.SENTRY_AUTH_TOKEN}` } });
  return ((await r.json()) as any).data as any[];
}
console.log('all', await q(['count()', 'failure_rate()', 'min(timestamp)', 'max(timestamp)'], 'span.op:mcp.server span.description:"tools/call overpass_query"'));
console.log('ok spans', await q(['timestamp', 'span.status', 'th.failure', 'th.harness', 'trace'], 'span.op:mcp.server span.description:"tools/call overpass_query" span.status:ok', { sort: 'timestamp' }));
