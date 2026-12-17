// Smoke test for toolset v2: plain MCP client, no model.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
const c = new Client({ name: 'smoke-v2', version: '1' });
await c.connect(new StreamableHTTPClientTransport(new URL('http://localhost:8788/mcp')));
for (const [what, lat, lon] of [['bakery', 35.658, 139.7016], ['pharmacy', 52.5219, 13.4136], ['playground', 40.7678, -73.9718]] as const) {
  const t0 = Date.now();
  const r = await c.callTool({ name: 'find_places', arguments: { lat, lon, what, radius_m: 600, limit: 3 } });
  const t = (r.content as any)[0].text;
  console.log(`${what}: ${r.isError ? 'ERROR' : 'ok'} ${Date.now() - t0}ms ${t.length} chars\n  ${t.slice(0, 400)}`);
}
await c.close();
