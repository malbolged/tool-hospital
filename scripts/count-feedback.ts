// Count Agent Feedback reports in the personal project (read-only).
//   npx tsx scripts/count-feedback.ts
import 'dotenv/config';
const { SENTRY_API, SENTRY_ORG, SENTRY_PROJECT, SENTRY_AUTH_TOKEN, SENTRY_BLOCKED_ORGS } = process.env;
if ((SENTRY_BLOCKED_ORGS ?? '').split(',').includes(SENTRY_ORG ?? '')) throw new Error('blocked org');
const url = `${SENTRY_API}/organizations/${SENTRY_ORG}/issues/?project=-1&query=${encodeURIComponent(`issue.category:feedback project:${SENTRY_PROJECT}`)}&statsPeriod=14d&limit=100`;
const res = await fetch(url, { headers: { Authorization: `Bearer ${SENTRY_AUTH_TOKEN}` } });
const issues = (await res.json()) as { title: string; count: string; firstSeen: string }[];
console.log(`${issues.length} feedback issues, ${issues.reduce((a, i) => a + Number(i.count), 0)} events`);
for (const i of issues.slice(0, 8)) console.log(`- ${i.count}× ${i.title.slice(0, 110)}`);
