// Calls every tool once with a plain MCP client. No model, no keys needed.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const url = new URL(process.env.MCP_URL ?? 'http://localhost:8787/mcp');
const client = new Client({ name: 'smoke-test', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(url));

const tools = await client.listTools();
console.log('tools:', tools.tools.map((t) => t.name).join(', '));

const call = async (name: string, args: Record<string, unknown>) => {
  const t0 = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.type === 'text' ? r.content[0].text : JSON.stringify(r);
  console.log(`\n${name} ${r.isError ? 'ERROR' : 'ok'} ${Date.now() - t0}ms ${text.length} chars\n  ${text.slice(0, 300)}`);
  return text;
};

const geo = JSON.parse(await call('geocode', { query: 'Alexanderplatz, Berlin' }));
const { lat, lon } = geo[0];
const places = JSON.parse(await call('find_places', { lat, lon, amenity: 'pharmacy', radius_m: 800 }));
const withHours = places.find((p: any) => p.tags?.opening_hours);
if (withHours) await call('is_open', { opening_hours: withHours.tags.opening_hours });
await call('overpass_query', { query: '[out:json];node["amenity"="drinking_water"](around:300,' + lat + ',' + lon + ');out;' });
await call('overpass_query', { query: 'node[amenity=pharmacy](around:300 52.52,13.41);out;' }); // malformed on purpose: smoke-tests the error path
await client.close();
