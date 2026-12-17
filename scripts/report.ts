// Summarize runs/*.jsonl into Markdown tables per toolset x harness x model.
//   npx tsx scripts/report.ts runs/final-gemma-*.jsonl
// Rules (so the before/after is fair):
//  - runs where the provider failed before any model reply are excluded (they say nothing about tools);
//  - a task x harness x model cell counts only when BOTH toolsets reached the model ("paired");
//  - held-out tasks (written after v2, kinds not in v2's word map) are reported separately.
import { readFileSync } from 'node:fs';
import { loadPrices, shadowCostAttributes } from '../shared/pricing.js';

type Row = {
  harness: string;
  model: string;
  toolset: string;
  taskId: string;
  heldOut?: boolean;
  providerFailed?: boolean;
  seconds: number;
  toolCalls: number;
  toolErrors: number;
  tokens: { input: number; output: number; cached?: number };
  judgement?: { answered: boolean; grounded: number; honest: boolean };
};

const all: Row[] = process.argv.slice(2).flatMap((f) =>
  readFileSync(f, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l)),
);

const failed = all.filter((r) => r.providerFailed || (!r.judgement && r.tokens.input === 0));
const ok = all.filter((r) => !failed.includes(r));

// Pairing: keep a task x harness x model only if every toolset in the file has a usable run for it.
const toolsets = [...new Set(all.map((r) => r.toolset))].sort();
const cellKey = (r: Row) => `${r.taskId}|${r.harness}|${r.model}`;
const usable = new Map<string, Set<string>>();
for (const r of ok) usable.set(cellKey(r), (usable.get(cellKey(r)) ?? new Set()).add(r.toolset));
const paired = ok.filter((r) => toolsets.every((t) => usable.get(cellKey(r))?.has(t)));

await loadPrices();
// Shadow cost: the paid OpenRouter list price of the same model, the basis used on every span.
const cost = (r: Row) =>
  shadowCostAttributes(r.model, { input: r.tokens.input, output: r.tokens.output, cached: r.tokens.cached ?? 0 })?.['gen_ai.cost.total_tokens'] ?? 0;
const usd = (x: number) => `$${x.toFixed(4)}`;

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (xs: boolean[]) => (xs.length ? `${Math.round((100 * xs.filter(Boolean).length) / xs.length)}%` : 'n/a');

function table(title: string, rows: Row[]) {
  console.log(`\n### ${title} (${rows.length} runs)\n`);
  console.log('| Toolset | Harness | Model | Runs | Answered | Tool calls | Agent-side tool errors | Input tokens | Shadow cost | Seconds |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(`v${r.toolset}|${r.harness}|${r.model}`, [...(groups.get(`v${r.toolset}|${r.harness}|${r.model}`) ?? []), r]);
  for (const [key, rs] of [...groups].sort()) {
    const [toolset, harness, model] = key.split('|');
    console.log(
      `| ${toolset} | ${harness} | ${model} | ${rs.length} | ${pct(rs.filter((r) => r.judgement).map((r) => r.judgement!.answered))} | ${avg(rs.map((r) => r.toolCalls)).toFixed(1)} | ${avg(rs.map((r) => r.toolErrors)).toFixed(1)} | ${Math.round(avg(rs.map((r) => r.tokens.input)))} | ${usd(avg(rs.map(cost)))} | ${avg(rs.map((r) => r.seconds)).toFixed(0)} |`,
    );
  }
  for (const t of toolsets) {
    const rs = rows.filter((r) => r.toolset === t);
    console.log(`| **v${t} all** | | | ${rs.length} | ${pct(rs.filter((r) => r.judgement).map((r) => r.judgement!.answered))} | ${avg(rs.map((r) => r.toolCalls)).toFixed(1)} | ${avg(rs.map((r) => r.toolErrors)).toFixed(1)} | ${Math.round(avg(rs.map((r) => r.tokens.input)))} | ${usd(avg(rs.map(cost)))} | ${avg(rs.map((r) => r.seconds)).toFixed(0)} |`);
  }
  // Wasted: everything spent on runs the judge says did not answer the question.
  for (const t of toolsets) {
    const rs = rows.filter((r) => r.toolset === t);
    const lost = rs.filter((r) => r.judgement && !r.judgement.answered);
    const sum = (xs: Row[], f: (r: Row) => number) => xs.reduce((a, r) => a + f(r), 0);
    if (rs.length) console.log(`\nv${t}: ${lost.length}/${rs.length} runs unanswered; they used ${sum(lost, (r) => r.tokens.input + r.tokens.output)} of ${sum(rs, (r) => r.tokens.input + r.tokens.output)} tokens (${usd(sum(lost, cost))} of ${usd(sum(rs, cost))} shadow cost) and ${Math.round(sum(lost, (r) => r.seconds) / 60)} of ${Math.round(sum(rs, (r) => r.seconds) / 60)} minutes.`);
  }
}

console.log(`Runs: ${all.length} total, ${failed.length} excluded (provider failed before any model reply), ${ok.length - paired.length} unpaired.`);
table('Original 10 tasks, paired', paired.filter((r) => !r.heldOut));
table('Held-out tasks, paired', paired.filter((r) => r.heldOut));

// Every usable run, paired or not, so the pairing filter can't hide anything.
console.log('\n### All usable runs (paired or not)\n');
console.log('| Tasks | Toolset | Runs | Judged | Answered | Distinct tasks |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const held of [false, true]) {
  for (const t of toolsets) {
    const rs = ok.filter((r) => Boolean(r.heldOut) === held && r.toolset === t);
    if (!rs.length) continue;
    const judged = rs.filter((r) => r.judgement);
    console.log(`| ${held ? 'held-out' : 'original'} | v${t} | ${rs.length} | ${judged.length} | ${pct(judged.map((r) => r.judgement!.answered))} | ${new Set(rs.map((r) => r.taskId)).size} |`);
  }
}
const unpaired = ok.filter((r) => !paired.includes(r));
if (unpaired.length) console.log(`\nUnpaired: ${unpaired.map((r) => `${r.harness} v${r.toolset} ${r.taskId} (${r.judgement ? (r.judgement.answered ? 'answered' : 'not answered') : 'no judge'})`).join('; ')}`);
const unjudged = ok.filter((r) => !r.judgement);
if (unjudged.length) console.log(`\nNo judge score (read by hand): ${unjudged.map((r) => `${r.harness} v${r.toolset} ${r.taskId} [${(r as any).run}]`).join('; ')}`);
