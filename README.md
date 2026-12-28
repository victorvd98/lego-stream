# lego-stream

A live-stream scene: loose toy bricks lie scattered on a wooden desk. When a viewer names something ("lamp"), the bricks lift off the desk and snap themselves together into it on a baseplate, stay up for a few seconds, then shake apart and tumble back across the desk.

Nine models are built in (lamp, house, tree, duck, rocket, mushroom, mug, car, heart). With an OpenAI or Anthropic key, an AI designs anything else viewers ask for, and every design is cached so a repeat costs nothing.

## Run
```bash
npm install
cp .env.example .env              # then put your OPENAI_API_KEY (or ANTHROPIC_API_KEY) in .env (git-ignored)
npm start                         # MOCK_AI=1 npm start: no API calls, unknown objects become a wrapped present
```
Open http://127.0.0.1:8140/?dev in Chrome for the test controls: a text box, one button per model, "Scatter now", a demo toggle and a sound toggle. Drag to orbit, scroll to zoom.
Without `?dev` the page is the clean stream view (graphics only). `?demo` builds random models whenever the desk is idle, and `?mute` starts without sound.
The page also works without the server (any static file server pointed at `public/`), just without chat or AI.

## Chat
Set `TWITCH_CHANNEL=yourchannel` in `.env` (Twitch chat is read anonymously, no key needed), or `YOUTUBE_API_KEY` + `YOUTUBE_VIDEO_ID` for YouTube. Viewers type `!build lamp` (change the prefix with `CHAT_PREFIX`; empty = every message counts).
Anything else can send requests too: `POST http://127.0.0.1:8140/api/request` with `{"name": "lamp", "by": "viewer_name"}` (header `x-token` if `REQUEST_TOKEN` is set).
OBS: Browser Source → http://127.0.0.1:8140, 1920x1080, "Control audio via OBS" ticked.

## The AI pipeline
Viewer text → built-in model? → cache (`server/cache/`, including every wording seen before) → library (`library/`) → guard (a cheap model checks it is something wholesome to build and gives it a clean name; the viewer's text never reaches the designer) → agent → cache → page.
The agent (`server/agent.js`) writes the model in the same JSON format as the built-in ones. It can preview drafts: `server/modelcheck.js` validates them, counts bricks, flags parts that float, and draws front/side/top views as letter grids so the AI can see and fix its shape before submitting. The page shows "Checking…" / "Designing …" notes meanwhile, and a friendly note when something is rejected.
With OpenAI the agent uses the Responses API, so the model can reason between previews (Chat Completions turns reasoning off when tools are used). A new design takes about 10-20 s and roughly $0.01 with gpt-6.1-terra; gpt-6-luna is cheaper but its designs are poor, so it only does the guard check. The log prints the time (per AI round-trip), piece count and estimated cost of each new design. While a design is pending, the loose pieces around the plate start hopping, more eagerly the longer it takes, so the wait reads as part of the show.

## Pre-built library
New designs take 10-20 s, so the likely requests are designed ahead of time: `npm run library` designs everything in `scripts/library-list.txt` that is not in `library/` yet (about 280 objects, roughly $2.50 and 15 minutes with gpt-6.1-terra), and those requests then start building instantly. `-- --limit 10` does a cheap test run, `-- --only "cat,dog"` re-designs specific ones, `-- --concurrency 6` runs more at once. Edit the list to add your own; delete a file in `library/` to have it designed again. `library/` is committed, so the designs ship with the repo.

## How it works
- `public/models.js` describes each object as a few voxel shapes in JSON (`box`, `cyl`, `cone`, `ball`, `voxels`, each with a colour and an add/cut/paint mode) on the 24x24-stud baseplate grid, one plate (1/3 brick) tall per voxel. This is also the format the AI writes.
- The same file turns those voxels into pieces, plate row by plate row: the biggest bricks that fit where a column is 3 plates tall, plates elsewhere, alternating direction per layer so the joints overlap like a real build. Then 1x1 slopes (straight, inside corner, outside corner, 1-3 plates tall) fill every step on top of the shape, so domes, cones and roofs come out smooth. It prefers pieces that are actually lying on the desk, so the loose pieces really are what the model is built from.
- Designs cached before plates existed (counted in bricks) are converted when they are loaded.
- `public/show.js` runs the show: picks the matching loose bricks, flies them onto their spots (bottom layer first), holds the model up, then shakes it and throws every brick to a free place on the desk (a coarse grid keeps them from landing inside each other).
- `public/bricks.js` holds brick geometry (studs, bevels, the underside), the colour palette and the ways a loose brick can lie. All pieces of one type are a single instanced mesh, so 1,500 pieces render in 27 draw calls.
- `public/sound.js` synthesises the click, clatter, rumble and the little fanfare when a model is done.
- `server/` holds the stream server (static files, `/api/request`, WebSocket `/ws`), the Twitch/YouTube chat readers, the guard, the agent and the provider helpers (`llm.js`).

## Config (env)
`PORT` (8140) · `HOST` · `CHAT_PREFIX` (`!build`) · `USER_COOLDOWN_S` (20, per chat user) · `MAX_PENDING` (10) · `REQUEST_TOKEN` · `TWITCH_CHANNEL` · `YOUTUBE_API_KEY` / `YOUTUBE_VIDEO_ID` / `CHAT_POLL_MS`
AI: `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` · `LLM_PROVIDER` (openai|anthropic) · `AGENT_MODEL` / `GUARD_MODEL` (OpenAI: gpt-6.1-terra / gpt-6-luna; Claude: opus-5-5 / haiku-5-5) · `AGENT_EFFORT` / `GUARD_EFFORT` · `AGENT_MAX_TURNS` (6) · `AGENT_MAX_PREVIEWS` (3) · `MAX_BUILDS_PER_DAY` (0 = unlimited) · `MOCK_AI=1`.
