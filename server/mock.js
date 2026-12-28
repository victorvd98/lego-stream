// MOCK_AI=1: no API calls. Lets you test the whole pipeline (guard → agent → cache → page) without a key.
// Every unknown object becomes a wrapped present, so you can tell a mock build from a real one.
export async function mockGuard(text) {
  const t = String(text).toLowerCase().replace(/[^a-z\- ]/g, '').trim().replace(/^(a|an|the|some|my) /, '').slice(0, 40);
  if (t.length < 2 || /(gun|bomb|knife|nazi)/.test(t)) return { allowed: false, reason: 'Mock guard: not allowed.' };
  return { allowed: true, name: t, slug: t.replace(/[^a-z]+/g, '-') };
}
export async function mockAgent(name, onStatus) {
  onStatus(`Designing ${name} (mock)`);
  await new Promise((r) => setTimeout(r, 1500));
  const ops = [
    { box: [-5, 4, 0, 6, -5, 4], color: 'blue' },
    { box: [-1, 0, 0, 7, -6, 5], color: 'yellow' },
    { box: [-6, 5, 0, 7, -1, 0], color: 'yellow' },
    { ball: [-2, 8.5, 0, 2, 1.4, 1.2], color: 'yellow' },
    { ball: [2, 8.5, 0, 2, 1.4, 1.2], color: 'yellow' },
  ];
  return { name, ops, stats: {}, cost: 0, tokens: 'mock' };
}
