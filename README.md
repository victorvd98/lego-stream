# lego-stream

A live-stream scene: loose toy bricks lie scattered on a wooden desk. When a viewer names something ("lamp"), the bricks lift off the desk and snap themselves together into it on a baseplate, stay up for a few seconds, then shake apart and tumble back across the desk.

The 3D scene runs on its own. The AI step (turning any name into a model) is not wired up yet: for now the page knows nine built-in models: lamp, house, tree, duck, rocket, mushroom, mug, car and heart.

## Run
```bash
npm install
npm start
```
Open http://127.0.0.1:8140/?dev in Chrome for the test controls: a text box, one button per model, "Scatter now", a demo toggle and a sound toggle. Drag to orbit, scroll to zoom.
Without `?dev` the page is the clean stream view (graphics only). `?demo` builds random models whenever the desk is idle, and `?mute` starts without sound.
The page also works without the server (any static file server pointed at `public/`), just without chat.

## Chat
Set `TWITCH_CHANNEL=yourchannel` in `.env` (Twitch chat is read anonymously, no key needed), or `YOUTUBE_API_KEY` + `YOUTUBE_VIDEO_ID` for YouTube. Viewers type `!build lamp` (change the prefix with `CHAT_PREFIX`; empty = every message counts).
Anything else can send requests too: `POST http://127.0.0.1:8140/api/request` with `{"name": "lamp", "by": "viewer_name"}` (header `x-token` if `REQUEST_TOKEN` is set).
OBS: Browser Source → http://127.0.0.1:8140, 1920x1080, "Control audio via OBS" ticked.

## How it works
- `public/models.js` describes each object as a few voxel shapes in JSON (`box`, `cyl`, `cone`, `ball`, `voxels`, each with a colour and an add/cut/paint mode) on the 24x24-stud baseplate grid. This is the format the AI will write.
- The same file turns those voxels into a brick layout, layer by layer: it uses the biggest bricks that fit and alternates their direction per layer, so the joints overlap like a real build. It prefers bricks that are actually lying on the desk, so the loose bricks really are what the model is built from.
- `public/show.js` runs the show: picks the matching loose bricks, flies them onto their spots (bottom layer first), holds the model up, then shakes it and throws every brick to a free place on the desk (a coarse grid keeps them from landing inside each other).
- `public/bricks.js` holds brick geometry (studs, bevels, the underside), the colour palette and the ways a loose brick can lie. All bricks of one size are a single instanced mesh, so 800+ bricks render in a few draw calls.
- `public/sound.js` synthesises the click, clatter, rumble and the little fanfare when a model is done.
- `server/` holds the stream server (static files, `/api/request`, WebSocket `/ws`) and the Twitch/YouTube chat readers. `llm.js` and `guard.js` (a content check on viewer requests) are kept for the AI step and are not used yet.

## Config (env)
`PORT` (8140) · `HOST` · `CHAT_PREFIX` (`!build`) · `USER_COOLDOWN_S` (20, per chat user) · `REQUEST_TOKEN` · `TWITCH_CHANNEL` · `YOUTUBE_API_KEY` / `YOUTUBE_VIDEO_ID` / `CHAT_POLL_MS`.
