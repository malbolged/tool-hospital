// Pick example traces for the post's screenshots (read-only).
//   npx tsx scripts/find-traces.ts
import 'dotenv/config';
const { spans } = await import('../doctor/sentry-api.js');
const rows = await spans({ fields: ['trace', 'span.description', 'span.status', 'th.run', 'timestamp'], query: 'span.op:gen_ai.execute_tool th.run:th_sydney-vet_47b6ef08', sort: '-timestamp', limit: 10, period: '48h' });
for (const r of rows) console.log(`${r.trace} ${r['span.status']} ${r['span.description']} ${r.timestamp}`);
