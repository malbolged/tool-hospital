// Toolset v2. Every change is tied to its source:
//   [doctor F1-F4] = doctor/reports/2026-12-17-toolset-1.0.0.md, findings/prescriptions 1-4
//   [traces]       = NOTES.md, read from Sentry by hand
//   [code review]  = found by reading the v1 source; no trace could show it
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import opening_hours from 'opening_hours';
import tzLookup from '@photostructure/tz-lookup';
import { withFeedbackHint } from '@sentry/mcp';
import { distanceMeters, geocode, overpassWithMirrors, nominatimNearby, UpstreamError } from '../osm.js';
import { markFailure } from './common.js';

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

// [code review] v1 took a raw `amenity` value, but many things people ask for are not amenities
// in OSM (a bakery is shop=bakery, a playground is leisure=playground). v2 takes plain words.
const WHAT_TO_TAGS: Array<[RegExp, string[]]> = [
  [/pharm|chemist|drug ?store|apothe/i, ['amenity=pharmacy']],
  [/water|fountain|refill/i, ['amenity=drinking_water']],
  [/toilet|restroom|wc|bathroom/i, ['amenity=toilets']],
  [/bak(e|er)/i, ['shop=bakery']],
  [/bike|bicycle|cycle/i, ['amenity=bicycle_repair_station', 'shop=bicycle']],
  [/charg|ev\b|electric/i, ['amenity=charging_station']],
  [/caf[eé]|coffee/i, ['amenity=cafe']],
  [/vet/i, ['amenity=veterinary']],
  [/playground/i, ['leisure=playground']],
  [/atm|cash/i, ['amenity=atm']],
];

function tagsFor(what: string): string[] {
  return WHAT_TO_TAGS.find(([re]) => re.test(what))?.[1] ?? [];
}

// [code review] v1 evaluated opening hours in the server's own time zone, so "open now" in
// Tokyo or New York was computed for Europe. v2 evaluates in the place's time zone.
function wallClock(timeZone: string, at = new Date()): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return new Date(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
}

const fmt = (d: Date) => d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** `at` with an offset (Z, +02:00) is an instant; without one it is a wall-clock time at the place. */
function localAt(timeZone: string, at?: string): Date {
  if (!at) return wallClock(timeZone);
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(at.trim())) return wallClock(timeZone, new Date(at));
  const m = at.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return wallClock(timeZone, new Date(at));
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
}

function openState(value: string | undefined, lat: number, lon: number, at?: string) {
  if (!value) return { open_now: null as boolean | null, note: 'no opening_hours in OpenStreetMap' };
  try {
    const timeZone = tzLookup(lat, lon);
    const local = localAt(timeZone, at);
    const oh = new opening_hours(value, null, 0);
    const next = oh.getNextChange(local);
    return { open_now: oh.getState(local), next_change_local: next ? fmt(next) : null, local_time: fmt(local), time_zone: timeZone };
  } catch {
    return { open_now: null as boolean | null, note: `could not parse opening_hours "${value}"` };
  }
}

const EXTRA_TAGS = ['internet_access', 'capacity', 'fee', 'wheelchair', 'access', 'socket:type2', 'phone'];

export function registerToolsV2(server: McpServer) {
  server.registerTool(
    'geocode',
    {
      description: 'Look up a place name or address and return matching locations with coordinates.',
      inputSchema: z.object({ query: z.string().describe('Place name or address, e.g. "Alexanderplatz, Berlin"') }),
    },
    async ({ query }) => text(await geocode(query)),
  );

  server.registerTool(
    'find_places',
    {
      // [doctor F4] explain limits; [doctor F3] one tool instead of find_places + overpass_query.
      description:
        'Find places of one kind near a coordinate, nearest first, with opening hours evaluated in local time. ' +
        'Use plain words for `what` (e.g. "pharmacy", "bakery", "drinking water", "public toilet", "bike repair", "EV charging", "cafe", "vet", "playground", "ATM"). ' +
        'Keep radius_m small in city centres (default 800 m, max 3000 m).',
      inputSchema: z.object({
        lat: z.number().describe('Latitude from geocode'),
        lon: z.number().describe('Longitude from geocode'),
        what: z.string().describe('What to look for, in plain words, e.g. "pharmacy"'),
        radius_m: z.number().min(100).max(3000).default(800),
        limit: z.number().int().min(1).max(10).default(5),
      }),
    },
    async ({ lat, lon, what, radius_m, limit }) => {
      const tags = tagsFor(what);
      let source = 'overpass';
      let places: Array<{ name?: string; lat: number; lon: number; address?: string; tags: Record<string, string> }> = [];
      let overpassAttempts: unknown[] = [];

      // [doctor F1-F2] mirrors with short timeouts, then a different upstream entirely.
      if (tags.length) {
        try {
          const q = `[out:json][timeout:8];(${tags.map((t) => { const [k, v] = t.split('='); return `nwr["${k}"="${v}"](around:${radius_m},${lat},${lon});`; }).join('')});out center tags;`;
          const r = await overpassWithMirrors(q);
          overpassAttempts = r.attempts;
          places = r.elements.map((e) => ({ name: e.tags?.name, lat: e.center?.lat ?? e.lat!, lon: e.center?.lon ?? e.lon!, address: [e.tags?.['addr:street'], e.tags?.['addr:housenumber']].filter(Boolean).join(' '), tags: e.tags ?? {} }));
        } catch (e) {
          overpassAttempts = (e as { attempts?: unknown[] }).attempts ?? [];
          source = 'nominatim';
        }
      } else {
        source = 'nominatim';
      }
      if (source === 'nominatim') {
        try {
          places = (await nominatimNearby(what, lat, lon, radius_m)).map((p) => ({ ...p }));
        } catch (e) {
          // [doctor F3 prescription 3] say what happened and what to do, instead of a raw 502.
          markFailure('upstream_down', (e as Error).message);
          return {
            isError: true,
            content: [{ type: 'text' as const, text: 'OpenStreetMap search is unavailable right now (all Overpass mirrors and Nominatim failed). Tell the user you could not look this up. Do not guess places or opening hours.' }],
          };
        }
      }

      const results = places
        .map((p) => ({ ...p, distance_m: distanceMeters({ lat, lon }, p) }))
        .filter((p) => p.distance_m <= radius_m * 1.2)
        .sort((a, b) => a.distance_m - b.distance_m)
        .slice(0, limit)
        // [doctor vital signs: avg 1,421 chars per result list] only the fields an answer needs.
        .map((p) => ({
          name: p.name ?? '(unnamed)',
          distance_m: p.distance_m,
          address: p.address || undefined,
          opening_hours: p.tags.opening_hours,
          ...openState(p.tags.opening_hours, p.lat, p.lon),
          ...Object.fromEntries(EXTRA_TAGS.filter((k) => p.tags[k]).map((k) => [k, p.tags[k]])),
        }));

      const body = { source, searched: { what, osm_tags: tags, radius_m }, results, ...(source === 'nominatim' && overpassAttempts.length ? { note: 'Overpass was unavailable; results come from Nominatim and may be incomplete.' } : {}) };
      if (!results.length) {
        markFailure('empty_result');
        return withFeedbackHint(text(body), 'If this stays empty after you widen radius_m or rephrase `what`');
      }
      return text(body);
    },
  );

  server.registerTool(
    'is_open',
    {
      description: "Check whether a place is open at a given time, using its OSM opening_hours and the place's own time zone.",
      inputSchema: z.object({
        opening_hours: z.string().describe('The opening_hours value, e.g. "Mo-Fr 08:00-18:00"'),
        lat: z.number(),
        lon: z.number(),
        at: z.string().optional().describe('Date-time to check, e.g. "2026-12-20T09:00" in the place\'s local time; defaults to now'),
      }),
    },
    async ({ opening_hours: value, lat, lon, at }) => {
      const s = openState(value, lat, lon, at);
      if (s.open_now === null) {
        markFailure('invalid_arguments', s.note);
        return { isError: true, content: [{ type: 'text' as const, text: s.note! }] };
      }
      return text(s);
    },
  );
}

export { UpstreamError };
