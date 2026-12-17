// Preloaded with `--import` so Sentry patches http, express and the MCP SDK before they load.
import 'dotenv/config';
import * as Sentry from '@sentry/node';
import { mcpFeedbackIntegration } from '@sentry/mcp';
import { TOOLSET_VERSION } from './version.js';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? 'development',
  release: `tool-hospital-mcp@${TOOLSET_VERSION}`,
  // Every MCP request matters for this experiment, so keep all of them.
  tracesSampleRate: 1.0,
  integrations: [
    // Adds `submit_feedback` to the server and a hint to failing tool results,
    // so calling agents can tell us when a tool is broken or confusing.
    mcpFeedbackIntegration({ serverName: 'Tool Hospital (OpenStreetMap)' }),
  ],
  initialScope: { tags: { 'toolset.version': TOOLSET_VERSION, service: 'mcp-server' } },
});
