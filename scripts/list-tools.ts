import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
const c = new Client({ name: 'probe', version: '1' });
await c.connect(new StreamableHTTPClientTransport(new URL(process.env.MCP_URL ?? 'http://localhost:8787/mcp')));
for (const t of (await c.listTools()).tools) console.log(`${t.name}: ${t.description?.slice(0, 160)}`);
await c.close();
