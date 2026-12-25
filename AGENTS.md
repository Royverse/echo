# AGENTS.md

Orientation for AI assistants (and humans) working in this repo. Read this before editing — it captures the
architecture and the conventions that aren't obvious from any single file.

## What this is

ECHO is a voice-driven 3D robot sandbox: **vanilla ES modules + Three.js**, no framework, no state
library, no 3D/audio asset files (everything is generated in code). It's deployed as a static site plus
Netlify Functions. Keep it small, dependency-light, and readable.

## The one idea that ties it together: the plan

A sentence becomes a **plan**: an ordered list of **steps**, each one plain object. The local grammar and the
language model both produce them, the runner carries them out, and the HUD shows them. One table defines every
kind of step: `STEPS` in `src/plan/schema.js` (fields, defaults, what it needs before it starts, what finishes it).

```js
// "walk to the ball, dribble it to the box, then chip it over the keeper"
[{ type: 'go', to: 'ball' }, { type: 'dribble', to: 'box' }, { type: 'kick', loft: 'chip', over: 'keeper' }]
```

The rule when something goes wrong is in `src/plan/PlanRunner.js` and nowhere else: **keep the goal, change the
route** (follow a target that moves; win the ball back, twice for each step; skip a step that no longer makes
sense and say why; otherwise ask one question). [`docs/CHAINED-PLANS.md`](./docs/CHAINED-PLANS.md) has the
reasoning, and what the player sees and hears in each state.

## Data flow

```
mic ─► VoiceController ─► Utterance (when is a sentence finished?) ─┐
composer, chips, keys ──────────────────────────────────────────────┴─► Director.take(text)
    Director: read(text)                      # src/plan/grammar.js, local and instant
       ├─ about the plan ("stop", "carry on", "make it bottom left") ─► PlanRunner
       ├─ a plan ─► engine.runPlan(steps) ─► PlanRunner
       └─ something in it is new ─► askModel(text) ─► validSteps ─► engine.runPlan(steps)

PlanRunner.update(dt), once per physics tick
    step by step: pointless? ─ skip · missing the ball? ─ Body.fetch · Body[step.type]() until it reports
    every change ─► onPlan(event, plan, step) ─► PlanView (row, screen reader line), sound, vibration, ECHO's words
```

## Module map (who owns what)

| File | Responsibility |
| --- | --- |
| `src/main.js` | Wiring only: what each plan event sounds and looks like, the composer, keys, and the demo (`?nodemo` turns it off). |
| `src/plan/schema.js` | The table of steps, `validStep(s)`, and the model's prompt, built from the table. Copied to the server by `npm run sync`. |
| `src/plan/grammar.js` | The local grammar: sentence → steps, plus the parts it couldn't read. No network, no randomness, no clock. |
| `src/plan/PlanRunner.js` | Carries a plan out and holds the rule above. Knows nothing about Three.js. |
| `src/plan/places.js` | Where "box", "red-cone", "nova" are, and `forecast()`: where a plan will take ECHO. |
| `src/plan/ballistics.js` | The ball in flight, and the launch that puts it where a shot is aimed. |
| `src/plan/words.js`, `plays.js` | Labels and ECHO saying a plan back; plans the player has named. |
| `src/engine/GameEngine.js` | Scene, fixed-timestep match, locomotion, possession, goals and kick-offs, camera. |
| `src/engine/Body.js` | What ECHO can do: one generator per step type. |
| `src/engine/Robot.js` | The rig everyone shares, and its animation: walk, clips, looking at things, springs. |
| `src/engine/Teammate.js`, `Defender.js`, `Goalkeeper.js`, `Cones.js` | The others on the pitch. |
| `src/engine/PlanOverlay.js` | Draws the forecast on the pitch: the way, and the arc of the shot. |
| `src/engine/Stadium.js`, `JuiceManager.js` | Scenery; shake, slow motion, trail and goal burst. |
| `src/voice/VoiceController.js`, `Utterance.js` | Recognition, mic level, speaking; deciding when a sentence is done. |
| `src/voice/Director.js` | What a sentence does. The only place that decides. |
| `src/voice/gemini.js`, `replies.js` | The model, for sentences the grammar can't read; ECHO's own lines. |
| `src/ui/PlanView.js`, `Bubble.js` | The plan on screen and in the live region; the speech bubble. |
| `src/orders/*` | Standing orders ("press", "carry it") that run when there is no plan; steering maths. |
| `src/audio/SoundManager.js` | Synthesised sound. The plan's notes (`playUnderstood`, `playStepNote`, `playResolved`) are here. |
| `netlify/functions/*` | Copies of the portfolio's functions (`roymootsana.art/echo/api/*` is served from `portfolio-v1/netlify/functions`). |

## Recipe: add a new kind of step end-to-end

Say you want **"crouch"**, or "crouch behind the red cone":

1. **`src/plan/schema.js`**: add `crouch` to `STEPS` (fields, `needs: 'ball'` if it does, `done` in words). Run
   `npm run sync`, and copy `_plan.mjs` and `parse.mjs` to `portfolio-v1/netlify/functions` when you ship.
2. **`src/plan/grammar.js`**: a line in `VERBS` with the words for it. Things and "it" are already found for you.
3. **`src/plan/words.js`**: its label, and how it reads after "I'll".
4. **`src/engine/Body.js`**: `*crouch(step, memo)`. Move with `travel`, `turnTo` and `gather`; `yield` once per
   tick; return `OK`, `LOST`, or a reason. Never set a position directly.
5. **`index.html`**: a chip in the Commands drawer. The tests run every chip through the grammar and the match.

## Conventions

- **PascalCase files export a class** (`GameEngine.js`, `Robot.js`, `PlanRunner.js`); camelCase files export
  functions (`grammar.js`, `gemini.js`).
- `src/plan/*` stays free of Three.js and the DOM (`plays.js` uses localStorage), so it is tested in Node.
- Every module starts with a short comment explaining its job. Keep it accurate when you change behavior.
- Engine math is frame-rate independent (`dt`-scaled, or `1 - exp(-k*dt)` smoothing). Don't introduce
  per-frame constants that assume 60fps.
- No dead code or unused imports. If you remove a feature, remove its wiring.
- The grammar must stay zero-network and deterministic; only `gemini.js` may make requests.
- Anything random in the match uses `RNG` (seeded), so a test or a replay plays out the same way.

## Commands

```bash
npm run dev       # Vite dev server (use a real browser tab for the mic)
npm run build     # production build → dist/
npm run preview   # serve the production build
npm test          # unit tests, then Playwright against the production build (PORT=…; CHROMIUM_PATH=… for your own browser)
npm run test:unit # the grammar, the runner, the schema and the parse function, in Node: under a second
npm run sync      # copy the step table to netlify/functions/_plan.mjs (a unit test fails if you forget)
```

## Gotchas

- **Mic needs a real browser + secure origin.** Embedded preview panes often block `getUserMedia`/Speech;
  test on `http://localhost` or HTTPS in Chrome/Edge.
- **Key handling differs by mode.** `VITE_GEMINI_API_KEY` lives in `.env.development.local` (dev only, never
  bundled). Production uses server-side `GEMINI_API_KEY` via the functions. Never put the key in `.env.local`
  or `.env` — those load during `vite build` and would ship it.
- **Left is +x.** The chase camera looks down +z, so the player's left (and "top left" in the goal) is +x.
- **The mic is only opened when asked** (mic button or holding Space) and released on stop. Firefox has no
  speech recognition: the mic shows as unavailable and typing does everything.
- **ECHO's voice is off by default** (the speaker button). It is the browser's own speech synthesis; the `tts`
  function isn't called by the app. `VoiceController` ignores him hearing himself and lets you talk over him.
- **Recognition sessions end by themselves** and are restarted on `onend`. On Android they run sentence by sentence,
  and the level meter stays off, because only one thing at a time can have the microphone there.
- **Driving with the keys pauses the plan**; "carry on" resumes it.
- **Testing the match**: set `engine.paused` and call `engine.advance(seconds, until)`. It steps the same physics
  without drawing. `engine.seed(n)` then `engine.kickoff()` gives the same match every time.
