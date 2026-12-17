// Probe: where does Mastra put failed MCP tool calls in its generate() result?
import { Mastra } from '@mastra/core/mastra';
import { Agent } from '@mastra/core/agent';
import { MCPClient } from '@mastra/mcp';
process.env.GOOGLE_GENERATIVE_AI_API_KEY ??= process.env.GEMINI_API_KEY;
const agent = new Agent({ id: 'probe', name: 'probe', instructions: 'Use find_places once with lat 52.52 lon 13.41 amenity pharmacy, then answer.', model: 'google/gemini-3.1-flash-lite' });
const m = new Mastra({ agents: { probe: agent }, logger: false });
const mcp = new MCPClient({ id: 'probe-mcp', servers: { th: { url: new URL('http://localhost:8787/mcp') } } });
const r: any = await m.getAgent('probe').generate('Find a pharmacy.', { toolsets: await mcp.listToolsets(), maxSteps: 3 });
console.log('keys', Object.keys(r));
console.log('toolCalls', r.toolCalls?.length, 'toolResults', r.toolResults?.length);
for (const s of r.steps ?? []) for (const c of s.content ?? []) if (c.type === 'tool-result') console.log('RESULT', JSON.stringify(c).slice(0, 500));
console.log('toolCall[0]', JSON.stringify(r.toolCalls?.[0]).slice(0, 300));
await mcp.disconnect();
