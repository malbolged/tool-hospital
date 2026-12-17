// Probe: does Sentry's Mastra integration attach its exporter to a Mastra instance?
import { Mastra } from '@mastra/core/mastra';
import { Agent } from '@mastra/core/agent';
const agent = new Agent({ id: 'probe', name: 'probe', instructions: 'x', model: 'google/gemini-3.1-flash-lite' });
const m: any = new Mastra({ agents: { probe: agent }, logger: false });
const inst = m.observability?.getDefaultInstance?.();
console.log('observability default instance:', Boolean(inst));
console.log('exporters:', (inst?.getExporters?.() ?? []).map((e: any) => e?.name ?? e?.constructor?.name));
