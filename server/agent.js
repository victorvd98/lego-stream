// The model-builder agent: turns a (guard-approved) object name into a brick model in the public/models.js format.
// One provider-neutral tool loop: preview_model (text views + stats, as often as allowed) then submit_model.
import { PROVIDER, MODELS, EFFORT, createMessage, openai } from './llm.js';
import { inspect, MAX_OPS, MAX_BRICKS } from './modelcheck.js';
import { COLOR_NAMES } from '../public/palette.js';
import { MODELS as EXAMPLES } from '../public/models.js';

const MAX_TURNS = Number(process.env.AGENT_MAX_TURNS || 6);
const MAX_PREVIEWS = Number(process.env.AGENT_MAX_PREVIEWS || 3);
// Rough list prices, $ per million tokens [input, output]. Only used for the cost estimate in the log.
const PRICE = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'gpt-6-luna': [0.2, 1.0], 'gpt-5.6-luna': [0.2, 1.2], 'gpt-6.1-terra': [1.0, 5.0] };
const price = () => PRICE[MODELS.agent];

const SYSTEM_PROMPT = `You design small toy-brick models for a live stream. Viewers name an object; loose bricks on a desk then fly together into your model on a 24x24-stud baseplate, so it must read clearly at a glance from the camera.

# The grid
- x runs -12..11 (left to right as the camera sees it), z runs -12..11 (back to front; +z faces the camera), y counts PLATES upward from 0 (the baseplate) to 80.
- A plate is 0.4 studs tall and a brick is 3 plates, so 5 plates are as tall as 2 studs are wide. Keep this in mind for proportions: a cube 6 studs wide is 15 plates tall, a sphere of radius 4 studs has ry = 10.
- Voxel (x, y, z) has its centre at (x+0.5, y+0.5, z+0.5). Shapes centred on 0 are centred on the plate.
- The builder uses bricks where it can and plates elsewhere, and it puts slope pieces on every step of the top surface, so curves, domes, cones and roofs come out smooth. Make round things with ball/cone/cyl rather than stacked boxes, and let the slopes do the smoothing.

# Ops (applied in order; later ops win)
Each op has exactly one shape, plus "color" and an optional "mode": "add" (default), "cut" (remove, no colour) or "paint" (recolour only voxels that already exist, so it is the way to put eyes, windows, stripes and spots onto a surface).
- {"box": [x0, x1, y0, y1, z0, z1]}  inclusive voxel ranges
- {"cyl": [cx, cz, r, y0, y1]}  upright cylinder (radius in studs). Lying cylinders: {"cyl": [cy, cz, r, x0, x1], "axis": "x"} or {"cyl": [cx, cy, r, z0, z1], "axis": "z"} (wheels, logs, barrels on their side)
- {"cone": [cx, cz, r0, r1, y0, y1]}  radius changes from r0 at plate y0 to r1 at y1 (lamp shades, roofs, tree tops, noses)
- {"ball": [cx, cy, cz, rx, ry, rz]}  ellipsoid; cy and ry are in plates (heads, bodies, fruit)
- {"voxels": [[x, y, z], ...]}  single voxels for small details
Colors: ${COLOR_NAMES.join(', ')}.

# What makes a good model
- Recognisable silhouette first: get the main masses and proportions right, then 2-6 details in contrasting colours (eyes, windows, buttons, stripes) painted onto the surface that faces the camera (+z) or the top.
- Use most of the plate: about 12-20 studs wide and 25-60 plates tall. Small objects (a key, a banana) are shown as big toys. Long objects lie along x. Animals and vehicles usually face +x (sideways, so their profile shows) or +z.
- Everything must connect down to the baseplate (y=0): no floating parts. Put a stand or base under things that would not stand on their own.
- Use bold, classic toy colours; at most 4-5 colours in total.
- Insides are hollowed automatically, so solid shapes cost nothing extra. Limits: ${MAX_OPS} ops, ${MAX_BRICKS} pieces.

# How to work
Call preview_model with your ops: it returns front/right/top views as letter grids plus the piece count and any problems. Check the views against what the object should look like. If it looks right, call submit_model with no ops (it submits that preview); otherwise fix what is off and preview again. Speed matters (viewers are waiting), so aim to get it right in one or two previews. Previews are limited (${MAX_PREVIEWS}), so think about the shape before the first one.

# Example: a rubber duck facing +x
${JSON.stringify(EXAMPLES.duck.ops)}`;

const OPS_SCHEMA = {
  type: 'object',
  properties: { ops: { type: 'array', description: 'The model, as ops in the format described in the instructions.', items: { type: 'object' } } },
  required: ['ops'],
};
const TOOLS = [
  { name: 'preview_model', description: 'Check a draft: returns front, right and top views as letter grids, the brick count and any problems.', input_schema: OPS_SCHEMA },
  { name: 'submit_model', description: 'Submit the finished model. Leave out ops to submit your last preview exactly as it was (fastest when the preview looked right). It is validated the same way as a preview; if it fails you get the error and can submit again.', input_schema: { ...OPS_SCHEMA, required: [] } },
];

// ── adapters: step() → {calls:[{id,name,input}], text, ended, refusal}; addResults([{id,text,error}]); nudge(text); cost ──
function anthropicAdapter(first) {
  const messages = [{ role: 'user', content: first }];
  const a = {
    cost: 0, tin: 0, tout: 0,
    async step() {
      const res = await createMessage({
        model: MODELS.agent, max_tokens: 16000, output_config: { effort: EFFORT.agent },
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        tools: TOOLS, tool_choice: { type: 'auto' }, messages,
      }, { fallbacks: true });
      const u = res.usage || {}, p = price();
      a.tin += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0); a.tout += u.output_tokens || 0;
      if (p) a.cost += (((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1) * p[0] + (u.output_tokens || 0) * p[1]) / 1e6;
      messages.push({ role: 'assistant', content: res.content });
      return {
        refusal: res.stop_reason === 'refusal', ended: res.stop_reason === 'end_turn',
        text: res.content.find((b) => b.type === 'text')?.text || '',
        calls: res.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input || {} })),
      };
    },
    addResults(rs) { messages.push({ role: 'user', content: rs.map((r) => ({ type: 'tool_result', tool_use_id: r.id, ...(r.error ? { is_error: true } : {}), content: r.text })) }); },
    nudge(t) { messages.push({ role: 'user', content: t }); },
  };
  return a;
}

// OpenAI via the Responses API: unlike Chat Completions, it lets these models reason between tool calls.
// Each turn continues the previous response (previous_response_id), so its reasoning carries over.
function openaiAdapter(first) {
  const tools = TOOLS.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false }));
  let prev = null, pending = [{ role: 'user', content: first }], effort = EFFORT.agent;
  const a = {
    cost: 0, tin: 0, tout: 0,
    async step() {
      const params = { model: MODELS.agent, instructions: SYSTEM_PROMPT, input: pending, tools, max_output_tokens: 24000, ...(prev ? { previous_response_id: prev } : {}) };
      let res;
      for (;;) {
        try { res = await openai().responses.create(effort ? { ...params, reasoning: { effort } } : params); break; }
        catch (e) {   // a model that rejects this effort level: step down once, then go without
          if (!(e?.status === 400 && /reasoning|effort/i.test(String(e.message))) || !effort) throw e;
          const next = { minimal: 'low', low: '', medium: 'low', high: 'medium' }[effort] ?? '';
          console.warn(`[agent] ${MODELS.agent}: reasoning effort "${effort}" rejected, trying ${next || 'none'}`); effort = next;
        }
      }
      prev = res.id; pending = [];
      const u = res.usage || {}, p = price();
      a.tin += u.input_tokens || 0; a.tout += u.output_tokens || 0;
      if (p) a.cost += ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1]) / 1e6;   // output includes reasoning tokens
      const out = res.output || [], msgs = out.filter((o) => o.type === 'message').flatMap((o) => o.content || []);
      const calls = out.filter((o) => o.type === 'function_call').map((c) => {
        let input; try { input = JSON.parse(c.arguments || '{}'); } catch { input = { __badjson: true }; }
        return { id: c.call_id, name: c.name, input };
      });
      return { refusal: msgs.some((c) => c.type === 'refusal'), ended: res.status === 'completed', text: msgs.filter((c) => c.type === 'output_text').map((c) => c.text).join(''), calls };
    },
    addResults(rs) { pending.push(...rs.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.text }))); },
    nudge(t) { pending.push({ role: 'user', content: t }); },
  };
  return a;
}

const report = (v) => `Pieces: ${v.stats.bricks} (${v.stats.kinds}), height: ${v.stats.layers} plates, colours: ${JSON.stringify(v.stats.colors)}\n${v.warnings.length ? 'Problems: ' + v.warnings.join('; ') + '\n' : ''}\n${v.views}`;

/**
 * @param {string} name canonical, already-validated object name
 * @param {(msg:string)=>void} onStatus
 * @returns {Promise<{name, ops, stats, cost, tokens}>}
 */
export async function buildModel(name, onStatus = () => {}) {
  const first = `Build this object: ${name}\n\nDecide what makes a "${name}" recognisable (shape, proportions, colours, which way it should face), then preview your model.`;
  const ad = PROVIDER === 'openai' ? openaiAdapter(first) : anthropicAdapter(first);
  let nudged = false, previews = 0, last = null; const steps = [];
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const t0 = Date.now(), r = await ad.step(); steps.push(((Date.now() - t0) / 1000).toFixed(1) + 's');
    if (r.refusal) throw new Error('model declined to build this');
    if (!r.calls.length) {
      if (nudged || !r.ended) throw new Error('agent finished without submitting: ' + r.text.slice(0, 200));
      nudged = true; ad.nudge('Please call submit_model now with your best version.'); continue;
    }
    const results = []; let done = null;
    for (const c of r.calls) {
      if (c.input?.__badjson) { results.push({ id: c.id, error: true, text: 'Your tool arguments were not valid JSON. Try again.' }); continue; }
      if (c.name !== 'preview_model' && c.name !== 'submit_model') { results.push({ id: c.id, error: true, text: `Unknown tool ${c.name}` }); continue; }
      const blind = c.name === 'submit_model' && previews === 0;   // never accept a model the designer has not looked at once
      const preview = c.name === 'preview_model' || blind;
      if (preview && ++previews > MAX_PREVIEWS) { results.push({ id: c.id, error: true, text: 'Preview limit reached. Call submit_model with your best version now.' }); continue; }
      if (preview) onStatus(`Designing ${name} (draft ${previews})`);
      const ops = c.name === 'submit_model' && c.input?.ops == null ? last : c.input?.ops;   // submit with no ops = the last preview, as is
      const v = inspect(ops);
      if (!v.ok) { results.push({ id: c.id, error: true, text: `Invalid model: ${v.error}${v.views ? '\n\n' + v.views : ''}` }); continue; }
      if (preview) { last = v.clean; results.push({ id: c.id, text: (blind ? 'Not submitted yet: here is what it looks like first. If it reads clearly as the object, call submit_model with no ops to submit it as is; otherwise fix it.\n\n' : '') + report(v) }); continue; }
      done = { name, ops: v.clean, stats: v.stats };
      results.push({ id: c.id, text: 'Accepted.' });
    }
    if (done) return { ...done, cost: ad.cost, tokens: `${ad.tin} in / ${ad.tout} out`, steps: steps.join(' + ') };
    ad.addResults(results);
  }
  throw new Error('agent ran out of turns without a valid model');
}
