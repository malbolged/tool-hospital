// Tool Hospital MCP server: OpenStreetMap tools over Streamable HTTP.
// Start with: npm run server  (preloads ./instrument.ts so Sentry instruments the MCP SDK)
import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/node';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { McpServer, isInitializeRequest } from '@modelcontextprotocol/server';
import type { Request, Response } from 'express';
import { TOOLSET_VERSION } from './version.js';
import { registerToolsV1 } from './tools/v1.js';
import { instrumentToolRegistration } from './tools/common.js';
import { HEADER_TO_ATTRIBUTE } from '../shared/labels.js';

const PORT = Number(process.env.PORT ?? 8786 + Number(TOOLSET_VERSION.split('.')[0]));

async function registerTools(server: McpServer) {
  const major = TOOLSET_VERSION.split('.')[0];
  if (major === '1') return registerToolsV1(server);
  const mod = await import(`./tools/v${major}.js`);
  return mod[`registerToolsV${major}`](server);
}

async function buildServer() {
  const server = new McpServer({ name: 'tool-hospital-osm', title: 'Tool Hospital (OpenStreetMap)', version: TOOLSET_VERSION });
  await registerTools(instrumentToolRegistration(server));
  return server;
}

type Session = { transport: NodeStreamableHTTPServerTransport };
const sessions = new Map<string, Session>();

const app = createMcpExpressApp();

Sentry.getGlobalScope().setAttributes({ 'th.toolset': TOOLSET_VERSION, 'th.service': 'mcp-server' });

// Copy the caller's run labels (x-th-* headers) onto this request's scope, so the
// server's own spans can be grouped by task, harness and model.
app.use((req, _res, next) => {
  const attrs: Record<string, string> = {};
  for (const [header, attr] of Object.entries(HEADER_TO_ATTRIBUTE)) {
    const v = req.headers[header];
    if (typeof v === 'string' && v) attrs[attr] = v;
  }
  if (Object.keys(attrs).length) Sentry.getIsolationScope().setAttributes(attrs);
  next();
});

const route = async (req: Request, res: Response) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  const session = sessionId ? sessions.get(sessionId) : undefined;
  if (session) return session.transport.handleRequest(req, res, req.body);

  if (!sessionId && req.method === 'POST' && isInitializeRequest(req.body)) {
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, { transport });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await (await buildServer()).connect(transport);
    return transport.handleRequest(req, res, req.body);
  }
  const code = sessionId ? 404 : 400;
  res.status(code).json({ jsonrpc: '2.0', error: { code: -32000, message: sessionId ? 'Session not found' : 'Session ID required' }, id: null });
};

app.post('/mcp', route);
app.get('/mcp', route);
app.delete('/mcp', route);
app.get('/healthz', (_req, res) => res.json({ ok: true, toolset: TOOLSET_VERSION }));

Sentry.setupExpressErrorHandler(app);

app.listen(PORT, () => {
  console.log(`tool-hospital MCP server v${TOOLSET_VERSION} on http://localhost:${PORT}/mcp`);
});
