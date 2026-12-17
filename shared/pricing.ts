// Every model here runs on a free tier, so Sentry's cost columns would read $0 (Gemma) or use
// different price sources per model. We attach one consistent shadow cost to every model-call
// span, in every harness: the paid OpenRouter list price of the same model, fetched live at
// startup. Posts and dashboards call it "shadow cost".
type Price = { input: number; output: number; cacheRead?: number }; // USD per token

const table = new Map<string, Price>();

export async function loadPrices(): Promise<void> {
  if (table.size) return;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(15_000) });
    const { data } = (await res.json()) as { data: Array<{ id: string; pricing: Record<string, string> }> };
    for (const m of data) {
      const input = Number(m.pricing.prompt);
      const output = Number(m.pricing.completion);
      if (input > 0 || output > 0) {
        table.set(m.id, { input, output, cacheRead: m.pricing.input_cache_read ? Number(m.pricing.input_cache_read) : undefined });
      }
    }
  } catch {
    // No prices means no shadow cost; tracing still works.
  }
}

/** Map a model id as any harness reports it to the OpenRouter id of the paid variant. */
export function paidId(model: string): string {
  const bare = model.replace(/^models\//, '').replace(/:free$/, '').replace(/^google\//, '');
  if (model.includes('/') && !model.startsWith('models/') && !model.startsWith('google/')) return model.replace(/:free$/, '');
  return `google/${bare}`;
}

export function shadowCostAttributes(model: string, u: { input: number; output: number; cached: number }) {
  const id = paidId(model);
  const price = table.get(id);
  if (!price) return undefined;
  const cachedRate = price.cacheRead ?? price.input;
  const input = (u.input - u.cached) * price.input + u.cached * cachedRate;
  const output = u.output * price.output;
  return {
    'gen_ai.cost.input_tokens': input,
    'gen_ai.cost.output_tokens': output,
    'gen_ai.cost.total_tokens': input + output,
    'th.cost_basis': `shadow:openrouter:${id}`,
  };
}

/** Kept for the hand-written loop, which records usage itself. */
export async function shadowCost(model: string, u: { input: number; output: number; cached: number }) {
  await loadPrices();
  return shadowCostAttributes(model, u);
}
