// Run labels travel two ways:
//  - as Sentry scope attributes, so every span in the agent process carries them;
//  - as x-th-* headers on MCP requests, so the server's spans carry the same labels.
// Server spans are the one failure count that is identical across harnesses, so they need them.
export type RunLabels = { task: string; harness: string; model: string; run: string; toolset: string };

export function labelAttributes(l: RunLabels) {
  return { 'th.task': l.task, 'th.harness': l.harness, 'th.model': l.model, 'th.run': l.run, 'th.toolset': l.toolset };
}

export function labelHeaders(l: RunLabels): Record<string, string> {
  return { 'x-th-task': l.task, 'x-th-harness': l.harness, 'x-th-model': l.model, 'x-th-run': l.run, 'x-th-toolset': l.toolset };
}

export const HEADER_TO_ATTRIBUTE: Record<string, string> = {
  'x-th-task': 'th.task',
  'x-th-harness': 'th.harness',
  'x-th-model': 'th.model',
  'x-th-run': 'th.run',
};
