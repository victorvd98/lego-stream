// Pre-builds designs for things viewers are likely to ask for, so those requests start building instantly.
//   npm run library                      design everything in scripts/library-list.txt that is not in library/ yet
//   npm run library -- --limit 10        only the first 10 missing ones (a cheap test)
//   npm run library -- --only "cat,dog"  just these (also re-designs them if they exist)
//   npm run library -- --concurrency 6   designs in parallel (default 4)
// Uses the same agent as live requests (AGENT_MODEL etc. from .env); LIBRARY_PREVIEWS raises its preview limit
// for better designs, since nobody is waiting. Writes library/<slug>.json, which the server reads after its own cache.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'library');
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
process.env.AGENT_MAX_PREVIEWS ||= process.env.LIBRARY_PREVIEWS || '4';
process.env.AGENT_MAX_TURNS ||= '8';
const { buildModel } = await import('../server/agent.js');
const { MODELS: BUILT_IN } = await import('../public/models.js');

const slug = (n) => n.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const list = (await fs.readFile(path.join(ROOT, 'scripts', 'library-list.txt'), 'utf8'))
  .split('\n').map((l) => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean);
await fs.mkdir(LIB, { recursive: true });
const have = new Set((await fs.readdir(LIB)).map((f) => f.replace(/\.json$/, '')));

const only = arg('only', '') ? arg('only').split(',').map((s) => s.trim().toLowerCase()) : null;
let todo = only || [...new Set(list)].filter((n) => !have.has(slug(n)) && !BUILT_IN[n]);
const limit = Number(arg('limit', 0)); if (limit) todo = todo.slice(0, limit);
const conc = Number(arg('concurrency', 4));
console.log(`${todo.length} to design (${have.size} already in library/), ${conc} at a time`);

let done = 0, failed = 0, cost = 0; const t0 = Date.now();
async function worker() {
  while (todo.length) {
    const name = todo.shift();
    try {
      const r = await buildModel(name);
      await fs.writeFile(path.join(LIB, slug(name) + '.json'), JSON.stringify({ v: 2, name, ops: r.ops }));
      cost += r.cost || 0; done++;
      console.log(`✓ ${name.padEnd(22)} ${String(r.stats.bricks).padStart(3)} pieces  [${r.steps}]  ~$${(r.cost || 0).toFixed(3)}`);
    } catch (e) { failed++; console.log(`✗ ${name}: ${e.status || ''} ${String(e.message).slice(0, 120)}`); }
  }
}
await Promise.all(Array.from({ length: conc }, worker));
console.log(`\n${done} designed, ${failed} failed, ~$${cost.toFixed(2)}, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
