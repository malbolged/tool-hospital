// Toolset v1: the first version, written the way most of us would write it on day one.
// Its problems are found by the traces, not planted. See ../../NOTES.md for what changed later and why.
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import opening_hours from 'opening_hours';
import { distanceMeters, geocode, overpass } from '../osm.js';

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

export function registerToolsV1(server: McpServer) {
  server.registerTool(
    'geocode',
    {
      description: 'Look up a place name or address and return matching locations with coordinates.',
      inputSchema: z.object({
        query: z.string().describe('Place name or address, e.g. "Alexanderplatz, Berlin"'),
      }),
    },
    async ({ query }) => json(await geocode(query)),
  );

  server.registerTool(
    'find_places',
    {
      description: 'Find OpenStreetMap amenities (e.g. pharmacy, cafe, toilets) around a coordinate.',
      inputSchema: z.object({
        lat: z.number(),
        lon: z.number(),
        amenity: z.string().describe('OSM amenity value, e.g. "pharmacy"'),
        radius_m: z.number().default(1000).describe('Search radius in meters'),
      }),
    },
    async ({ lat, lon, amenity, radius_m }) => {
      const elements = await overpass(
        `[out:json][timeout:25];nwr["amenity"="${amenity}"](around:${radius_m},${lat},${lon});out center tags;`,
      );
      const places = elements
        .map((e) => {
          const at = e.center ?? { lat: e.lat!, lon: e.lon! };
          return {
            id: `${e.type}/${e.id}`,
            name: e.tags?.name,
            lat: at.lat,
            lon: at.lon,
            distance_m: distanceMeters({ lat, lon }, at),
            tags: e.tags,
          };
        })
        .sort((a, b) => a.distance_m - b.distance_m);
      return json(places);
    },
  );

  server.registerTool(
    'is_open',
    {
      description: 'Check whether a place is open, given its OSM opening_hours value.',
      inputSchema: z.object({
        opening_hours: z.string().describe('The opening_hours tag, e.g. "Mo-Fr 08:00-18:00"'),
        at: z.string().optional().describe('ISO date-time to check; defaults to now'),
      }),
    },
    async ({ opening_hours: value, at }) => {
      const when = at ? new Date(at) : new Date();
      const oh = new opening_hours(value);
      return json({
        open: oh.getState(when),
        next_change: oh.getNextChange(when)?.toISOString() ?? null,
        comment: oh.getComment(when) ?? null,
      });
    },
  );

  server.registerTool(
    'overpass_query',
    {
      description: 'Run a raw Overpass QL query for anything the other tools do not cover.',
      inputSchema: z.object({
        query: z.string().describe('Overpass QL query with [out:json]'),
      }),
    },
    async ({ query }) => json(await overpass(query)),
  );
}
