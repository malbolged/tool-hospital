// Preloaded with `--import` in every agent process, before any AI SDK loads.
import 'dotenv/config';
import * as Sentry from '@sentry/node';
import { readFileSync } from 'node:fs';
import { loadPrices, shadowCostAttributes } from './pricing.js';

// Guard against sending experiment data to an org it must never reach (set in .env, not in code).
const blocked = (process.env.SENTRY_BLOCKED_ORGS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (process.env.SENTRY_ORG && blocked.includes(process.env.SENTRY_ORG)) {
  throw new Error(`Refusing to send data to blocked Sentry org "${process.env.SENTRY_ORG}".`);
}

await loadPrices();

// Whether the local fix for MCP isError tool spans (scripts/patch-sentry.mjs) is in the SDK.
let sdkPatched = false;
try {
  sdkPatched = readFileSync('node_modules/@sentry/server-utils/build/esm-flat/index.js', 'utf8').includes('LOCAL PATCH (tool-hospital): MCP isError');
} catch {
  // not patched
}

const MODEL_CALL_OPS = new Set(['chat', 'generate_content', 'text_completion']);
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : 0);

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? 'development',
  release: `tool-hospital-agents@${process.env.npm_package_version ?? '1.0.0'}`,
  tracesSampleRate: 1.0,
  debug: process.env.SENTRY_DEBUG === '1',
  initialScope: { tags: { service: 'agents' } },
  // One shadow-cost basis for every harness: the loop, the AI SDK and Mastra spans all pass here.
  beforeSendSpan: Sentry.withStreamedSpan((span) => {
    const a = span.attributes as Record<string, unknown>;
    // Workaround: the Vercel AI integration records functionId as gen_ai.function_id on invoke_agent
    // only, but the Agents dashboard groups by gen_ai.agent.name. Fill it from the run labels.
    if (!a['gen_ai.agent.name'] && String(a['sentry.op'] ?? '').startsWith('gen_ai.') && a['th.harness']) {
      a['gen_ai.agent.name'] = a['gen_ai.function_id'] ?? `${a['th.harness']}-${String(a['th.model'] ?? '').split('/').pop()!.replace(/:free$/, '')}`;
    }
    if (MODEL_CALL_OPS.has(String(a['gen_ai.operation.name'])) && a['gen_ai.usage.input_tokens'] !== undefined) {
      const model = String(a['gen_ai.response.model'] ?? a['gen_ai.request.model'] ?? '');
      const cost = shadowCostAttributes(model, {
        input: num(a['gen_ai.usage.input_tokens']),
        output: num(a['gen_ai.usage.output_tokens']),
        cached: num(a['gen_ai.usage.cache_read.input_tokens']),
      });
      if (cost) Object.assign(a, cost);
    }
    return span;
  }),
});

Sentry.getGlobalScope().setAttributes({
  'th.batch': process.env.TH_BATCH ?? 'adhoc',
  'th.sdk_patched': sdkPatched ? 1 : 0,
});
