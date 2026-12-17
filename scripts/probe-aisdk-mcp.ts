// Probe: what does an @ai-sdk/mcp tool return when the MCP server reports a failure?
import { createMCPClient } from '@ai-sdk/mcp';
const mcp = await createMCPClient({ transport: { type: 'http', url: 'http://localhost:8787/mcp' } });
const tools: any = await mcp.tools();
const out = await tools.overpass_query.execute({ query: 'node[amenity=pharmacy](around:300 52.52,13.41);out;' }, { toolCallId: 'probe', messages: [] });
console.log("keys:", Object.keys(out), "isError:", out.isError);
await mcp.close();
