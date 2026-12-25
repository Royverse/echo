<div align="center">

# ECHO

### A robot footballer you direct in plain English, by voice or by typing.

[**Live demo →**](https://roymootsana.art/echo/) · Built with Three.js, the Web Speech API, and Gemini

</div>

---

Tell ECHO several things in one breath, *"walk to the ball, dribble it to the box, then chip it over the
keeper"*, and he does them one after another. You see the steps he understood before he moves, each one fills in
as he does it, and if something goes wrong he works round it, tells you, or asks.

It is small and light on dependencies: **vanilla ES modules and Three.js**, no framework, no 3D models and no
audio files. The robots, the pitch and the sound are all made in code.

## What it does

- **Reads whole sentences.** A local [grammar](src/plan/grammar.js) turns plain English into an ordered plan, with
  or without commas (speech has none). It knows the ball, both goals, the keeper, Nova, the defenders, three cones
  and the parts of the pitch, and what "it" and "there" refer to. The same sentence always gives the same plan.
- **Says what it didn't understand.** A part it can't read is shown as such and never guessed at. The sentence goes
  to a language model, whose answer has to fit [the same table of steps](src/plan/schema.js) before it is used.
- **Keeps the goal and changes the route.** If the target moves, he follows it. If he's tackled, he wins the ball
  back and carries on with the same step. If a step no longer makes sense he skips it and says why. If he's stuck
  he asks one question. ([The rule](docs/CHAINED-PLANS.md).)
- **Can be steered while he's at it.** "Then shoot" adds to the plan, "make it bottom left" changes the shot,
  "wait", "carry on", "skip it" and "stop" do what they say, and a new sentence starts a new plan.
- **Typing is as good as talking.** Both go down the same path. The microphone is only opened when you ask, and the
  plan, its progress and its questions are announced to screen readers.
- **Keeps the API key on the server.** In production the model is called through
  [Netlify Functions](netlify/functions/). (See [security](#security).)

## How it works

```
speech ─► VoiceController ─► Utterance ─┐
typing, chips, keys ────────────────────┴─► Director ─► grammar (local) ─► plan ─► PlanRunner ─► Body ─► the match
                                                └─ new to it? ─► model ─► checked ─┘        └─► the row of steps, sound, ECHO's words
```

A plan is a list of plain objects, whoever wrote it:

```js
[{ type: 'go', to: 'ball' }, { type: 'dribble', to: 'box' }, { type: 'kick', loft: 'chip', over: 'keeper' }]
```

New to the code? Start with [`AGENTS.md`](AGENTS.md): it maps every module and shows how to add a step end to end.

## Getting started

```bash
git clone https://github.com/Royverse/echo.git
cd echo
npm install

cp .env.example .env.development.local   # then add your Gemini API key
npm run dev                              # http://localhost:5173
```

> **Use a real browser tab (Chrome/Edge), not an embedded preview pane** — the Web Speech API needs a true
> browser context and a secure origin (localhost counts).

A [Gemini API key](https://aistudio.google.com/apikey) is optional: the local grammar handles most sentences
without it. The key is only for sentences the grammar can't read.

```bash
npm test             # everything
npm run test:unit    # the grammar, the runner and the server function, in under a second
```

## Controls

Press `?` for everything ECHO understands. Some to start with:

| Say or type | ECHO does |
| --- | --- |
| "walk to the red cone, jump over it, then wave to Nova" | three steps, in order |
| "pass to Nova, run into the box, then shoot low" | Nova gives it back when he needs it |
| "put the ball on the spot, step back three steps, then blast it top left" | a penalty |
| "then dance" | adds to the plan he's on |
| "make it bottom left", "chip it instead" | changes the shot still to come |
| "wait", "carry on", "skip it", "stop" | what they say |
| "call that blitz", later "blitz" | saves the last plan and does it again |

**Keyboard**: `/` to type, hold `Space` to talk (a tap jumps), `W A S D` or arrows to drive, `Shift` to run, `E` shoot,
`Q` feint, `C` camera, `M` sound, `Esc` stop.

## Security

`VITE_*` variables are baked into the client bundle at build time, so the Gemini key is handled in two paths:

- **Dev** — `VITE_GEMINI_API_KEY` in `.env.development.local` (loaded by Vite *only* in dev mode) is used to
  call Google directly. Convenient, and never shipped.
- **Prod** — no client key. The client calls the Netlify Functions, which read a **server-side**
  `GEMINI_API_KEY`. Set it with `netlify env:set GEMINI_API_KEY "<key>"`.

## Deployment

Hosted on **Netlify** (static `dist/` + serverless functions):

```bash
netlify env:set GEMINI_API_KEY "<key>"   # server-side only
netlify deploy --build --prod
```

## Tech stack

Vanilla JS · [Three.js](https://threejs.org) (WebGL, OrbitControls, ACES tone mapping) · Web Speech API ·
Web Audio API · [Gemini](https://ai.google.dev) · [Vite](https://vitejs.dev) ·
[Playwright](https://playwright.dev) · Netlify Functions.

## License

[MIT](LICENSE) © Royverse
