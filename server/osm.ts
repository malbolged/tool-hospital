// Thin clients for the public OpenStreetMap APIs, with caching and polite rate limiting.
// Nominatim policy: at most 1 request per second and an identifying User-Agent.
// https://operations.osmfoundation.org/policies/nominatim/

const USER_AGENT = 'tool-hospital/1.0 (MCP server demo for the DEV Sentry Agent Tracing Challenge)';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly upstream: 'nominatim' | 'overpass',
  ) {
    super(message);
    this.name = status === 429 ? 'UpstreamRateLimited' : status === 504 || status === 0 ? 'UpstreamTimeout' : 'UpstreamError';
  }
}

const cache = new Map<string, { at: number; value: unknown }>();
const TTL_MS = 30 * 60_000;

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

let nominatimQueue: Promise<unknown> = Promise.resolve();
let lastNominatimAt = 0;

function throttledNominatim<T>(fn: () => Promise<T>): Promise<T> {
  const run = nominatimQueue.then(async () => {
    const wait = lastNominatimAt + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastNominatimAt = Date.now();
    return fn();
  });
  nominatimQueue = run.catch(() => undefined);
  return run;
}

export type GeocodeHit = {
  name: string;
  display_name: string;
  lat: number;
  lon: number;
  type: string;
  country_code?: string;
};

export async function geocode(query: string, limit = 5): Promise<GeocodeHit[]> {
  return cached(`geo:${query}:${limit}`, () =>
    throttledNominatim(async () => {
      const url = `${NOMINATIM}/search?format=jsonv2&addressdetails=1&limit=${limit}&q=${encodeURIComponent(query)}`;
      const res = await fetchWithTimeout(url, { headers: { 'user-agent': USER_AGENT } }, 15_000, 'nominatim');
      if (!res.ok) throw new UpstreamError(`Nominatim returned HTTP ${res.status}`, res.status, 'nominatim');
      const rows = (await res.json()) as Array<Record<string, any>>;
      return rows.map((r) => ({
        name: r.name || r.display_name.split(',')[0],
        display_name: r.display_name,
        lat: Number(r.lat),
        lon: Number(r.lon),
        type: `${r.category}=${r.type}`,
        country_code: r.address?.country_code,
      }));
    }),
  );
}

export type OsmElement = {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

export async function overpass(query: string, timeoutMs = 30_000): Promise<OsmElement[]> {
  return cached(`op:${query}`, async () => {
    const res = await fetchWithTimeout(
      OVERPASS,
      {
        method: 'POST',
        headers: { 'user-agent': USER_AGENT, 'content-type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      },
      timeoutMs,
      'overpass',
    );
    if (!res.ok) {
      const text = await res.text();
      // Overpass explains syntax errors in an HTML body; keep the useful line.
      const detail = text.match(/<strong[^>]*>Error<\/strong>:([^<]+)/)?.[1]?.trim() ?? text.slice(0, 200);
      throw new UpstreamError(`Overpass returned HTTP ${res.status}: ${detail}`, res.status, 'overpass');
    }
    const body = (await res.json()) as { elements: OsmElement[]; remark?: string };
    // Overpass only sets `remark` when the query did not finish (timeout, memory, runtime error),
    // and the elements it sends with it are partial, so any remark is a failure.
    if (body.remark) {
      throw new UpstreamError(`Overpass: ${body.remark}`, 504, 'overpass');
    }
    return body.elements;
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  upstream: 'nominatim' | 'overpass',
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new UpstreamError(`${upstream} request failed: ${(e as Error).message}`, 0, upstream);
  }
}

export function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// ---------------------------------------------------------------------------------------------
// Added in toolset v2 (doctor's report 2026-12-17, findings 1-2): Overpass was down for hours,
// so try several mirrors with a short timeout each, treat HTML-with-200 as a failure, and let
// the caller fall back to Nominatim.
// ---------------------------------------------------------------------------------------------
const OVERPASS_MIRRORS = (process.env.OVERPASS_MIRRORS ??
  'https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter').split(',');

export type OverpassAttempt = { mirror: string; ms: number; error?: string };

export async function overpassWithMirrors(query: string, perMirrorMs = 8_000): Promise<{ elements: OsmElement[]; attempts: OverpassAttempt[] }> {
  const attempts: OverpassAttempt[] = [];
  const hit = cache.get(`op:${query}`);
  if (hit && Date.now() - hit.at < TTL_MS) return { elements: hit.value as OsmElement[], attempts };
  for (const mirror of OVERPASS_MIRRORS) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(
        mirror,
        { method: 'POST', headers: { 'user-agent': USER_AGENT, 'content-type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}` },
        perMirrorMs,
        'overpass',
      );
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!text.trimStart().startsWith('{')) throw new Error(`HTTP 200 with a non-JSON body: ${text.match(/Error<\/strong>:([^<]+)/)?.[1]?.trim() ?? text.slice(0, 80)}`);
      const body = JSON.parse(text) as { elements: OsmElement[]; remark?: string };
      if (body.remark) throw new Error(`Overpass remark (partial result): ${body.remark}`); // see overpass() above
      attempts.push({ mirror, ms: Date.now() - t0 });
      cache.set(`op:${query}`, { at: Date.now(), value: body.elements });
      return { elements: body.elements, attempts };
    } catch (e) {
      attempts.push({ mirror, ms: Date.now() - t0, error: (e as Error).message.slice(0, 120) });
    }
  }
  throw Object.assign(new UpstreamError(`All ${OVERPASS_MIRRORS.length} Overpass mirrors failed`, 503, 'overpass'), { attempts });
}

export type NominatimPlace = { name: string; lat: number; lon: number; category: string; address: string; tags: Record<string, string> };

/** Free-text POI search inside a bounding box, e.g. "pharmacy" around a point. 1 req/s policy applies. */
export async function nominatimNearby(what: string, lat: number, lon: number, radiusM: number, limit = 20): Promise<NominatimPlace[]> {
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const viewbox = [lon - dLon, lat + dLat, lon + dLon, lat - dLat].map((n) => n.toFixed(5)).join(',');
  return cached(`nomnear:${what}:${viewbox}:${limit}`, () =>
    throttledNominatim(async () => {
      const url = `${NOMINATIM}/search?format=jsonv2&bounded=1&extratags=1&addressdetails=1&limit=${limit}&viewbox=${viewbox}&q=${encodeURIComponent(what)}`;
      const res = await fetchWithTimeout(url, { headers: { 'user-agent': USER_AGENT } }, 15_000, 'nominatim');
      if (!res.ok) throw new UpstreamError(`Nominatim returned HTTP ${res.status}`, res.status, 'nominatim');
      const rows = (await res.json()) as Array<Record<string, any>>;
      return rows.map((r) => ({
        name: r.name || r.display_name.split(',')[0],
        lat: Number(r.lat),
        lon: Number(r.lon),
        category: `${r.category}=${r.type}`,
        address: [r.address?.road, r.address?.house_number].filter(Boolean).join(' '),
        tags: (r.extratags ?? {}) as Record<string, string>,
      }));
    }),
  );
}
