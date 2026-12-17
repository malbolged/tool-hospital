// When did the AI SDK's overpass_query spans start failing (local SDK patch)? Read-only.
//   npx tsx scripts/masking-split.ts
import 'dotenv/config';
const API = process.env.SENTRY_API!, ORG = process.env.SENTRY_ORG!;
if ((process.env.SENTRY_BLOCKED_ORGS ?? '').split(',').includes(ORG)) throw new Error('blocked org');
const qs = new URLSearchParams({
  dataset: 'spans',
  start: '2026-12-16T20:10:00',
  end: '2026-12-17T02:10:00',
  utc: 'true',
  query: 'span.op:gen_ai.execute_tool gen_ai.tool.name:overpass_query th.harness:aisdk',
  per_page: '100',
  sort: 'timestamp',
});
for (const f of ['timestamp', 'span.status', 'th.run']) qs.append('field', f);
const r = await fetch(`${API}/organizations/${ORG}/events/?${qs}`, { headers: { authorization: `Bearer ${process.env.SENTRY_AUTH_TOKEN}` } });
for (const row of ((await r.json()) as any).data) console.log(row.timestamp, row['span.status'], row['th.run']);
