// Read-only Sentry API helpers for the doctor. Uses a user token with org:read, project:read,
// event:read. Never writes to Sentry.
const API = process.env.SENTRY_API ?? 'https://us.sentry.io/api/0';
const ORG = process.env.SENTRY_ORG!;

if ((process.env.SENTRY_BLOCKED_ORGS ?? '').split(',').map((s) => s.trim()).includes(ORG)) throw new Error(`Refusing to read blocked Sentry org "${ORG}".`);

async function get(path: string, params: Record<string, string | string[]>) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) for (const one of [v].flat()) qs.append(k, one);
  const res = await fetch(`${API}${path}?${qs}`, { headers: { authorization: `Bearer ${process.env.SENTRY_AUTH_TOKEN}` } });
  if (!res.ok) throw new Error(`Sentry API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

export async function spans(opts: { fields: string[]; query: string; sort?: string; limit?: number; period?: string }) {
  const body = await get(`/organizations/${ORG}/events/`, {
    dataset: 'spans',
    statsPeriod: opts.period ?? '24h',
    field: opts.fields,
    query: opts.query,
    ...(opts.sort ? { sort: opts.sort } : {}),
    per_page: String(opts.limit ?? 50),
  });
  return body.data as Array<Record<string, any>>;
}

export async function feedback(limit = 25, period = '24h') {
  const issues = (await get(`/organizations/${ORG}/issues/`, { query: 'issue.category:feedback', statsPeriod: period, limit: String(limit) })) as any[];
  return issues.map((i) => ({
    id: i.id,
    title: i.title,
    message: i.metadata?.message ?? '',
    count: Number(i.count),
    firstSeen: i.firstSeen,
    lastSeen: i.lastSeen,
  }));
}
