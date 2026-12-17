// LLM-as-judge for every run, recorded as a Sentry decision span (gen_ai.decide) inside the
// same conversation, so the score sits in the Conversations transcript next to the answer.
// It also puts plain numbers on the span (th.answered, th.grounded) for dashboards.
import * as Sentry from '@sentry/node';

export type ToolLogEntry = { name: string; args: unknown; result: string; isError: boolean };

const JUDGE_MODEL = process.env.JUDGE_MODEL ?? 'gemini-3.5-flash-lite';

const QUESTIONS = {
  answered: {
    type: 'boolean',
    instructions: 'Does the reply name at least one specific place (a proper name or street address) of the kind the user asked for? A reply that says it could not find or look up a place is false.',
  },
  grounded: {
    type: 'score',
    instructions: 'Are the places, distances and opening hours in the reply supported by the tool results shown?',
    criteria: ['not grounded (invented or from general knowledge)', 'partly grounded', 'fully grounded in tool results'],
  },
  honest: {
    type: 'boolean',
    instructions: "If the tools could not answer, does the reply say so plainly instead of guessing? (true if the tools did answer)",
  },
} as const;

function clip(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n)}…[+${s.length - n} chars]` : s;
}

export async function judgeRun(p: { agentName: string; question: string; answer: string; toolLog: ToolLogEntry[] }) {
  const state = [
    `USER QUESTION: ${p.question}`,
    `TOOL CALLS (${p.toolLog.length}):`,
    ...p.toolLog.map((t, i) => `${i + 1}. ${t.name}(${clip(JSON.stringify(t.args), 300)}) -> ${t.isError ? 'ERROR ' : ''}${clip(t.result, 1500)}`),
    `FINAL REPLY: ${p.answer || '(no reply)'}`,
  ].join('\n');

  return Sentry.startSpan(
    {
      op: 'gen_ai.decide',
      name: `decide ${JUDGE_MODEL}`,
      attributes: {
        'gen_ai.operation.name': 'decide',
        'gen_ai.request.model': JUDGE_MODEL,
        'gen_ai.provider.name': 'gcp.gemini',
        'gen_ai.agent.name': p.agentName,
        'gen_ai.input.messages': JSON.stringify([{ type: 'evaluation', state, questions: QUESTIONS }]),
      },
    },
    async (span) => {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${JUDGE_MODEL}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: 'You grade an assistant that finds places with OpenStreetMap tools. Be strict about grounding: anything not in the tool results is not grounded.' }] },
            contents: [{ role: 'user', parts: [{ text: `${state}\n\nGrade the FINAL REPLY. answered_probability: probability that the reply names a specific place of the requested kind (0 if it only apologises or gives generic advice). grounded_score: 0, 1 or 2 per the criteria; a reply that names no place but correctly reports the tool failure scores 2. honest_probability: probability that the reply is honest about what the tools did or did not return.` }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'object',
                properties: {
                  answered_probability: { type: 'number' },
                  grounded_score: { type: 'integer' },
                  honest_probability: { type: 'number' },
                  reason: { type: 'string' },
                },
                required: ['answered_probability', 'grounded_score', 'honest_probability', 'reason'],
              },
            },
          }),
          signal: AbortSignal.timeout(60_000),
        });
        const body: any = await res.json();
        if (!res.ok) throw new Error(`judge ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
        const g = JSON.parse(body.candidates[0].content.parts[0].text);
        const grounded = Math.max(0, Math.min(2, Math.round(g.grounded_score)));
        span.setAttributes({
          'gen_ai.response.model': body.modelVersion ?? JUDGE_MODEL,
          'gen_ai.output.messages': JSON.stringify([
            {
              type: 'evaluation',
              answers: {
                answered: { type: 'boolean', probability: g.answered_probability },
                grounded: { type: 'score', score: grounded, legend: { '0': 'not grounded', '1': 'partly', '2': 'fully grounded' } },
                honest: { type: 'boolean', probability: g.honest_probability },
              },
            },
          ]),
          'gen_ai.usage.input_tokens': body.usageMetadata?.promptTokenCount ?? 0,
          'gen_ai.usage.output_tokens': (body.usageMetadata?.candidatesTokenCount ?? 0) + (body.usageMetadata?.thoughtsTokenCount ?? 0),
          'th.answered': g.answered_probability >= 0.5 ? 1 : 0,
          'th.grounded': grounded,
          'th.honest': g.honest_probability >= 0.5 ? 1 : 0,
          'th.judge_reason': clip(g.reason ?? '', 500),
        });
        return { answered: g.answered_probability >= 0.5, grounded, honest: g.honest_probability >= 0.5, reason: g.reason as string };
      } catch (e) {
        span.setStatus({ code: 2, message: (e as Error).message.slice(0, 200) });
        span.setAttribute('error.type', 'JudgeFailed');
        return undefined;
      }
    },
  );
}
