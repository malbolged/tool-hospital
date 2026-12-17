// The fixed task set. Every agent, harness and toolset version runs the same questions,
// so differences in the traces come from the agent or the tools, not the prompt.
// All locations are public landmarks.
export type Task = { id: string; prompt: string; heldOut?: boolean };

export const TASKS: Task[] = [
  { id: 'berlin-pharmacy', prompt: "I'm at Alexanderplatz in Berlin. Is there a pharmacy open right now within walking distance? Give me the closest one and when it closes." },
  { id: 'rome-water', prompt: 'Where can I refill my water bottle near the Colosseum in Rome?' },
  { id: 'tokyo-bakery', prompt: "I'm near Shibuya Station in Tokyo. Is there a bakery open right now nearby?" },
  { id: 'nyc-toilet', prompt: "What's the nearest public toilet to Times Square, New York, and is it open now?" },
  { id: 'amsterdam-bike', prompt: 'My bike has a flat. Is there a bike repair station near Amsterdam Centraal?' },
  { id: 'paris-ev', prompt: 'Find the closest EV charging station to the Eiffel Tower and tell me how many cars it can charge at once.' },
  { id: 'london-cafe', prompt: 'I need a café with wifi near the British Museum in London that is open on Sunday at 9am.' },
  { id: 'sydney-vet', prompt: 'My dog is sick. Is there a vet open right now near the Sydney Opera House?' },
  { id: 'nyc-playground', prompt: 'Is there a playground near the Central Park Zoo for my kids?' },
  { id: 'barcelona-atm', prompt: 'Is there an ATM I can use at night near the Sagrada Família in Barcelona?' },
  // Held out: written after toolset v2, for kinds of place that v2's word-to-tag map does not
  // know. They show whether v2 generalises or was fitted to the ten tasks above.
  { id: 'vienna-books', prompt: 'Is there a bookshop open right now near Stephansplatz in Vienna?', heldOut: true },
  { id: 'lisbon-post', prompt: 'Where can I post a letter near Praça do Comércio in Lisbon?', heldOut: true },
  { id: 'prague-laundry', prompt: 'I need a laundromat near Old Town Square in Prague. Is one open now?', heldOut: true },
  { id: 'madrid-library', prompt: 'Is there a public library near Puerta del Sol in Madrid that is open today?', heldOut: true },
  { id: 'seoul-hospital', prompt: 'Where is the nearest hospital to Gyeongbokgung Palace in Seoul?', heldOut: true },
];

export const SYSTEM_PROMPT = [
  'You help people find real places using OpenStreetMap tools.',
  'Use the tools to look things up; never invent places, distances or opening hours.',
  'Answer in a few sentences: the place name, roughly how far it is, and whether it is open when the user asked.',
  "If the data can't answer the question, say so plainly.",
].join(' ');

export function taskById(id: string): Task {
  const t = TASKS.find((t) => t.id === id);
  if (!t) throw new Error(`Unknown task "${id}". Known: ${TASKS.map((t) => t.id).join(', ')}`);
  return t;
}
