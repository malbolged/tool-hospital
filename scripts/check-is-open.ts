// Plain-client check of is_open in both toolsets: reproduces v1's time zone bug and checks v2.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
async function call(port: number, args: Record<string, unknown>) {
  const c = new Client({ name: 'check-is-open', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)));
  const r = await c.callTool({ name: 'is_open', arguments: args });
  await c.close();
  return (r.content as any)[0].text;
}
const tokyoHours = 'Mo-Su 10:00-21:00'; // FRUCTUS bakery, Shibuya (from OSM)
console.log('machine local time:', new Date().toString());
console.log('Tokyo local time:  ', new Date().toLocaleString('en-GB', { timeZone: 'Asia/Tokyo' }));
console.log('v1 is_open (Tokyo bakery, now):', await call(8787, { opening_hours: tokyoHours }));
console.log('v2 is_open (Tokyo bakery, now):', await call(8788, { opening_hours: tokyoHours, lat: 35.658, lon: 139.7016 }));
console.log('v2 London Sunday 09:00 local, Mo-Su 09:00-17:00:', await call(8788, { opening_hours: 'Mo-Su 09:00-17:00', lat: 51.5194, lon: -0.127, at: '2026-12-20T09:00' }));
console.log('v2 London Sunday 08:30 local, Mo-Su 09:00-17:00:', await call(8788, { opening_hours: 'Mo-Su 09:00-17:00', lat: 51.5194, lon: -0.127, at: '2026-12-20T08:30' }));
