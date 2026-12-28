// Checks a model file without any AI call: the same validation, piece count and front/right/top views the
// designer agent gets. For designing library models by hand.
//   node scripts/preview.mjs library/cat.json            (a {v, name, ops} file, or a bare ops array)
//   node scripts/preview.mjs library/cat.json --brief    stats and problems only, no views
import fs from 'node:fs';
import { inspect } from '../server/modelcheck.js';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/preview.mjs <model.json> [--brief]'); process.exit(2); }
let data; try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`cannot read ${file}: ${e.message}`); process.exit(2); }
const ops = Array.isArray(data) ? data : data.ops;
if (!Array.isArray(data) && data.v !== 2) console.log('warning: file has no "v": 2, so the server will read its y values as brick layers, not plates');
const r = inspect(ops);
if (!r.ok) { console.log(`INVALID: ${r.error}`); if (r.views) console.log('\n' + r.views); process.exit(1); }
console.log(`OK  pieces: ${r.stats.bricks} (${r.stats.kinds}), height: ${r.stats.layers} plates, colours: ${JSON.stringify(r.stats.colors)}`);
if (r.warnings.length) console.log('Problems: ' + r.warnings.join('; '));
if (!process.argv.includes('--brief')) console.log('\n' + r.views);
