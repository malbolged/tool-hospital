// Run the task matrix: every task x harness x toolset, interleaved so that toolset versions
// see the same upstream conditions (Overpass is often down). Appends one JSON line per run.
//   npm run bench -- --toolsets 1 --harnesses loop,aisdk,mastra --model gemini-3.1-flash-lite
// --resume runs/<file>.jsonl appends to an earlier log and skips runs it already holds (provider
// failures are run again), so a killed batch can carry on in the same order.
import * as Sentry from '@sentry/node';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { TASKS } from '../shared/tasks.js';
import { runOne, summarize, providerFailed, type Harness, type ProviderName, type RunSpec } from './run.js';

const { values } = parseArgs({
  options: {
    toolsets: { type: 'string', default: '1' },
    harnesses: { type: 'string', default: 'loop,aisdk,mastra' },
    tasks: { type: 'string', default: 'all' },
    provider: { type: 'string', default: 'gemini' },
    model: { type: 'string', default: 'gemini-3.1-flash-lite' },
    repeat: { type: 'string', default: '1' },
    pause: { type: 'string', default: '4' }, // seconds between runs, to stay under free-tier RPM
    label: { type: 'string', default: 'bench' },
    resume: { type: 'string' },
  },
});

const taskIds =
  values.tasks === 'all' ? TASKS.filter((t) => !t.heldOut).map((t) => t.id)
  : values.tasks === 'heldout' ? TASKS.filter((t) => t.heldOut).map((t) => t.id)
  : values.tasks === 'everything' ? TASKS.map((t) => t.id)
  : values.tasks!.split(',');
const harnesses = values.harnesses!.split(',') as Harness[];
const toolsets = values.toolsets!.split(',');
mkdirSync('runs', { recursive: true });
const out = values.resume ?? `runs/${values.label}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.jsonl`;
const key = (s: { harness: string; model: string; taskId: string; toolset: string }) =>
  `${s.harness}|${s.model}|${s.taskId}|${s.toolset}`;
const done = new Map<string, number>(); // completed (non-provider-failed) runs per combination
if (values.resume && existsSync(out)) {
  for (const line of readFileSync(out, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line);
    if (!r.providerFailed) done.set(key(r), (done.get(key(r)) ?? 0) + 1);
  }
  console.log(`resuming ${out}: ${[...done.values()].reduce((a, b) => a + b, 0)} runs already done`);
}

let n = 0;
for (let rep = 0; rep < Number(values.repeat); rep++) {
  for (const taskId of taskIds) {
    for (const harness of harnesses) {
      // Alternate which toolset goes first, so neither always gets the "fresher" upstream.
      const order = (n++ % 2 === 0 ? toolsets : [...toolsets].reverse());
      for (const toolset of order) {
        const spec: RunSpec = { harness, provider: values.provider as ProviderName, model: values.model!, taskId, toolset };
        if ((done.get(key(spec)) ?? 0) > rep) continue; // already in the resumed log
        // Free tiers fail in bursts: retry a run that never got a model reply, up to twice.
        let r = await runOne(spec);
        for (let retry = 1; retry <= 2 && providerFailed(r); retry++) {
          console.log(`  provider failed, retry ${retry} in 60s`);
          await new Promise((res) => setTimeout(res, 60_000));
          r = await runOne(spec);
        }
        console.log(summarize(spec, r));
        appendFileSync(out, JSON.stringify({ at: new Date().toISOString(), batch: process.env.TH_BATCH ?? 'adhoc', providerFailed: providerFailed(r), heldOut: Boolean(TASKS.find((t) => t.id === taskId)?.heldOut), ...spec, ...r }) + '\n');
        await Sentry.flush(5_000);
        await new Promise((res) => setTimeout(res, Number(values.pause) * 1000));
      }
    }
  }
}
console.log(`wrote ${out}`);
await Sentry.flush(15_000);
