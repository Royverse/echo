// App wiring: engine + voice + composer + ECHO's speech bubble. No game logic lives here.
import './style.css';
import { GameEngine } from './engine/GameEngine.js';
import { SoundManager } from './audio/SoundManager.js';
import { VoiceController } from './voice/VoiceController.js';
import { saveMacro, previewCommand } from './voice/parser.js';
import { isSmallTalk, reactTo } from './voice/replies.js';
import { events } from './core/EventBus.js';

const $ = (id) => document.getElementById(id);
const el = {
  scene: $('scene'), input: $('cmd-input'), composer: $('composer'), mic: $('mic'), preview: $('preview'),
  plan: $('plan'), suggestions: $('suggestions'), bubble: $('bubble'), bubbleText: $('bubble-text'),
  demoTag: $('demo-tag'), feed: $('feed'), drawer: $('help-drawer'), action: $('action-label'),
  ballState: $('ball-state'), goals: $('sb-goals'), saves: $('sb-saves'), flash: $('flash'),
  juggle: $('juggle-counter'), juggleValue: $('jc-value'), orderChip: $('order-chip'), orderLabel: $('order-label'),
};

const touch = window.matchMedia('(pointer: coarse)').matches;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sound = new SoundManager();

// ---- ECHO's speech bubble ---------------------------------------------------------------------
const bubble = { until: 0, timer: 0, x: innerWidth / 2, y: innerHeight / 2, said: 0 };

function say(line, { hold = 0 } = {}) {
  if (!line) return;
  clearInterval(bubble.timer);
  bubble.said = performance.now();
  const linger = () => performance.now() + 1800 + line.length * 40 + hold;
  bubble.until = Infinity; // stays up while it is being typed, then lingers to be read
  el.bubble.classList.add('show');
  log('echo', line);
  if (reducedMotion) { el.bubbleText.textContent = line; bubble.until = linger(); return; }
  // Typed out a few letters at a time, so it reads as ECHO speaking rather than a toast
  const start = performance.now();
  el.bubbleText.textContent = '';
  bubble.timer = setInterval(() => {
    const n = Math.min(line.length, Math.ceil((performance.now() - start) / 16)); // by the clock, so a busy page doesn't slow it
    if (n < 1) return;
    el.bubbleText.textContent = line.slice(0, n);
    if (n >= line.length) { clearInterval(bubble.timer); bubble.until = linger(); }
  }, 28);
}

function placeBubble(engine) {
  if (bubble.until && performance.now() > bubble.until) {
    bubble.until = 0;
    el.bubble.classList.remove('show');
  }
  const head = engine.headOnScreen();
  const w = el.bubble.offsetWidth;
  const h = el.bubble.offsetHeight;
  const pad = 12;
  const top = innerWidth < 720 ? 64 : 76;
  const tx = Math.max(pad + w / 2, Math.min(innerWidth - pad - w / 2, head.x));
  const ty = Math.max(top + h, Math.min(innerHeight * 0.6, head.visible ? head.y - 14 : top + h));
  bubble.x += (tx - bubble.x) * 0.25;
  bubble.y += (ty - bubble.y) * 0.25;
  el.bubble.style.transform = `translate(${Math.round(bubble.x - w / 2)}px, ${Math.round(bubble.y - h)}px)`;
  // the tail points at the head even when the card is pushed in from the edge
  el.bubble.style.setProperty('--tail', `${Math.round(Math.max(18, Math.min(w - 18, head.x - (bubble.x - w / 2))))}px`);
}

// ---- the conversation log (in the Commands drawer) ------------------------------------------------
function log(who, text) {
  const row = document.createElement('div');
  row.className = `row ${who}`;
  const name = document.createElement('b');
  name.textContent = who === 'you' ? 'You' : 'ECHO';
  row.append(name, document.createTextNode(text));
  el.feed.appendChild(row);
  while (el.feed.childElementCount > 40) el.feed.removeChild(el.feed.firstChild);
  el.feed.scrollTop = el.feed.scrollHeight;
}

// ---- the plan strip: what ECHO understood, lit up as it plays -----------------------------------
let pid = 0;
let plan = null; // { said, steps: [{ pid, label, state }] }
let planFade = 0;

function labelOf(i) {
  if (i.type === 'order') return `${i.order}${i.order === 'carry' ? ' at goal' : ''}`;
  if (i.type === 'squad') return { overlap: 'Nova overlaps', run: 'Nova runs', cross: 'cross', pass_to: `pass to ${i.target || 'Nova'}` }[i.verb] || i.verb;
  return engine.labelFor(i).toLowerCase();
}

function chipRow(container, labels, states = []) {
  labels.forEach((label, i) => {
    if (i) {
      const arrow = document.createElement('span');
      arrow.className = 'then';
      arrow.textContent = '→';
      container.appendChild(arrow);
    }
    const chip = document.createElement('span');
    chip.className = `step ${states[i] || ''}`;
    chip.textContent = label;
    container.appendChild(chip);
  });
}

function showPlan(said, intents) {
  const instant = (i) => ['order', 'squad', 'speed', 'stop', 'trap', 'shield'].includes(i.type);
  plan = { said, steps: intents.map((i) => ({ pid: i._pid, label: labelOf(i), state: instant(i) ? 'done' : 'pending' })) };
  renderPlan();
}

function renderPlan() {
  clearTimeout(planFade);
  el.plan.replaceChildren();
  if (!plan) { el.plan.classList.remove('show'); return; }
  if (plan.said) {
    const q = document.createElement('span');
    q.className = 'said';
    q.textContent = `“${plan.said}”`;
    el.plan.appendChild(q);
  }
  chipRow(el.plan, plan.steps.map((s) => s.label), plan.steps.map((s) => s.state));
  el.plan.classList.add('show');
  if (plan.steps.every((s) => s.state === 'done')) planFade = setTimeout(() => el.plan.classList.remove('show'), 2600);
}

function onQueue(items) {
  if (!plan) return;
  const live = new Map(items.filter((it) => it.pid).map((it) => [it.pid, it.status]));
  const lastLive = plan.steps.findLastIndex((s) => live.has(s.pid));
  let changed = false;
  plan.steps.forEach((s, i) => {
    if (s.state === 'done') return;
    let now = live.get(s.pid);
    // Not in the queue any more: finished (or skipped, e.g. a nutmeg with nobody near)
    if (!now) now = s.state === 'active' || i < lastLive || lastLive === -1 ? 'done' : s.state;
    if (now !== s.state) { s.state = now; changed = true; }
  });
  if (changed) renderPlan();
}

// ---- live preview while typing or talking ---------------------------------------------------------
function preview(text) {
  el.preview.replaceChildren();
  const t = text.trim();
  const p = t ? previewCommand(t) : null;
  let lead = '';
  if (p?.confident && p.intents.length) lead = 'ECHO will';
  else if (t && isSmallTalk(t)) lead = 'Just chatting';
  else if (t.split(/\s+/).length >= 2) lead = 'New phrasing: ECHO will ask its language model';
  if (!lead) { el.preview.classList.remove('show'); return; }
  const span = document.createElement('span');
  span.className = 'lead';
  span.textContent = lead;
  el.preview.appendChild(span);
  if (lead === 'ECHO will') chipRow(el.preview, p.intents.map(labelOf));
  el.preview.classList.add('show');
}

// ---- suggestions that fit the moment ------------------------------------------------------------
const SUGGEST = {
  have: [['Feint left, then shoot top right', 'feint left then shoot top right'], ['Chip the keeper', 'chip the keeper'], ['Juggle', 'juggle']],
  loose: [['Dribble forward and shoot', 'dribble forward then shoot'], ['Win it back', 'press and win it'], ['Wave', 'wave']],
};
let suggestKey = '';
function renderSuggestions(key) {
  if (key === suggestKey) return;
  suggestKey = key;
  el.suggestions.replaceChildren(...SUGGEST[key].map(([label, cmd]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'suggest';
    b.textContent = label;
    b.addEventListener('click', () => { stopDemo(); send(cmd); });
    return b;
  }));
}

// ---- engine -------------------------------------------------------------------------------------
const last = {};
const engine = new GameEngine(el.scene, sound, {
  onTelemetry: ({ action, juggleStreak, possession, ballState, score, flash, order }) => {
    if (action !== last.action) {
      last.action = action;
      el.action.textContent = action.charAt(0) + action.slice(1).toLowerCase();
    }
    const have = possession === 'robot';
    const ball = have ? 'On the ball' : { shot: 'Shot', saved: 'Saved', goal: 'Goal' }[ballState] || 'Loose ball';
    if (ball !== last.ball) {
      last.ball = ball;
      el.ballState.textContent = ball;
      el.ballState.classList.toggle('have', have);
    }
    renderSuggestions(have ? 'have' : 'loose');
    el.juggle.classList.toggle('show', juggleStreak > 0);
    if (juggleStreak !== last.juggle) { last.juggle = juggleStreak; el.juggleValue.textContent = juggleStreak; }
    if (score && (score.goals !== last.goals || score.saves !== last.saves)) {
      last.goals = score.goals; last.saves = score.saves;
      el.goals.textContent = score.goals;
      el.saves.textContent = score.saves;
    }
    if (flash !== last.flash) {
      last.flash = flash;
      el.flash.textContent = flash || '';
      el.flash.className = flash ? `flash show ${flash === 'GOAL!' ? 'goal' : 'save'}` : 'flash';
    }
    const orderText = order ? order.label.toLowerCase().replace('→', 'at') : '';
    if (orderText !== last.order) {
      last.order = orderText;
      el.orderLabel.textContent = orderText ? `Standing order: ${orderText}` : '';
      el.orderChip.classList.toggle('hidden', !orderText);
    }
  },
  onQueueChange: onQueue,
  onFrame: placeBubble,
});
window.gameEngine = engine;

// The pitch talks back
const REACT = { goal: 'goal', save: 'save', tackle_won: 'tackle', woodwork: 'woodwork', nutmeg: 'nutmeg', feint_beat: 'feint' };
for (const [event, kind] of Object.entries(REACT)) {
  events.on(event, () => setTimeout(() => {
    // don't talk over a reply that has only just started, unless it's a goal or a save
    if (performance.now() - bubble.said > 1100 || kind === 'goal' || kind === 'save') say(reactTo(kind));
  }, kind === 'goal' ? 350 : 150));
}

// ---- voice + typed input share one path ----------------------------------------------------------
let lastCompound = [];
let micOn = false;

const voice = new VoiceController({
  onIntents: (intents, rawText, source) => {
    if (rawText) log('you', rawText);
    if (intents.length === 1 && intents[0].type === 'macro_record') {
      const name = intents[0].name;
      if (lastCompound.length) {
        saveMacro(name, lastCompound);
        say(`Saved. Say "${name}" and I'll run it again.`);
      } else {
        say('Give me a plan of two or more moves first, then name it.');
      }
      return;
    }
    const real = intents.filter((i) => i && i.type !== 'unknown').map((i) => ({ ...i, _pid: ++pid }));
    if (!real.length) {
      if (source !== 'chat') sound.playError();
      return;
    }
    if (real.length > 1) lastCompound = real.map(({ _pid, ...i }) => i);
    showPlan(rawText, real);
    if (real.some((i) => i.type !== 'stop')) sound.playBlip();
    engine.runIntents(real);
  },
  onStatus: (status) => {
    micOn = voice.isActive || status === 'listening';
    if (status === 'idle' || status === 'error') micOn = false;
    el.mic.classList.toggle('listening', micOn);
    el.composer.classList.toggle('thinking', status === 'thinking');
    if (status === 'error') {
      el.mic.classList.add('blocked');
      say('I can\'t hear you: the microphone is blocked. Typing works just as well.');
    }
    if (!micOn) clearHeard();
  },
  onTranscript: (text, isFinal) => {
    // Speech appears in the same field you'd type in, and previews the same way
    el.input.value = isFinal ? '' : text;
    el.input.classList.toggle('heard', !isFinal);
    preview(isFinal ? '' : text);
  },
  onLevel: (level) => el.mic.style.setProperty('--level', level.toFixed(3)),
  onResponse: (line) => say(line),
  getState: () => ({
    goals: engine.score.goals,
    saves: engine.score.saves,
    possession: engine.possession === 'robot' ? 'ECHO has the ball' : 'loose ball',
    ball: engine.ballState,
    keeper: engine.keeper.x > 0.4 ? 'leaning left' : engine.keeper.x < -0.4 ? 'leaning right' : 'central', // +x is the player's left
    lastPlan: plan ? plan.steps.map((s) => s.label).join(', ') : '',
  }),
});

function clearHeard() {
  if (!el.input.classList.contains('heard')) return;
  el.input.classList.remove('heard');
  el.input.value = '';
  preview('');
}

function send(text) {
  const t = text.trim();
  if (!t) return;
  sound.init();
  sound.resume();
  el.input.value = '';
  preview('');
  voice.processText(t);
}

el.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  stopDemo();
  send(el.input.value);
});
el.input.addEventListener('input', () => { stopDemo(); preview(el.input.value); });
el.input.addEventListener('keydown', (e) => { if (e.key === 'Escape') el.input.blur(); });

if (!voice.isSupported) {
  el.mic.classList.add('unsupported');
  el.mic.title = 'This browser has no speech recognition. Typing works the same.';
}

el.mic.addEventListener('click', () => {
  sound.init();
  stopDemo();
  if (!voice.isSupported) {
    say('I can\'t hear in this browser. Type to me instead: I understand the same things.');
    el.input.focus();
  } else if (micOn) {
    voice.stop();
  } else {
    voice.start();
  }
});

document.querySelectorAll('.drawer .chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    stopDemo();
    send(chip.dataset.cmd);
    if (innerWidth < 720) setDrawer(false);
  });
});

// ---- top bar -------------------------------------------------------------------------------------
const btnCam = $('btn-cam');
let orbit = false;
function toggleCamera() {
  orbit = !orbit;
  engine.setCameraMode(orbit ? 'orbit' : 'follow');
  btnCam.classList.toggle('on', orbit);
  btnCam.setAttribute('aria-pressed', String(orbit));
}
btnCam.addEventListener('click', toggleCamera);

const btnVoice = $('btn-voice');
let voiceReplies = false;
voice.setVoiceEnabled(false);
btnVoice.addEventListener('click', () => {
  voiceReplies = !voiceReplies;
  voice.setVoiceEnabled(voiceReplies);
  btnVoice.classList.toggle('on', voiceReplies);
  btnVoice.setAttribute('aria-pressed', String(voiceReplies));
  if (voiceReplies) voice.respond('I\'ll say my replies out loud.');
});

const btnSound = $('btn-sound');
let muted = false;
function toggleMute() {
  muted = !muted;
  sound.setMuted(muted);
  btnSound.classList.toggle('on', !muted);
  btnSound.setAttribute('aria-pressed', String(!muted));
}
btnSound.addEventListener('click', toggleMute);

const btnHelp = $('btn-help');
function setDrawer(open) {
  el.drawer.classList.toggle('open', open);
  btnHelp.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('deck-open', open);
  engine.onResize();
}
btnHelp.addEventListener('click', () => setDrawer(!el.drawer.classList.contains('open')));
$('btn-help-close').addEventListener('click', () => setDrawer(false));

// ---- keyboard: drive directly, hold Space to talk ------------------------------------------------
const held = new Set();
let spaceDownTime = 0;
let pushToTalk = false;
const MOVE_KEYS = { w: 'fwd', arrowup: 'fwd', s: 'back', arrowdown: 'back', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };

function recompute() {
  engine.setThrottle((held.has('fwd') ? 1 : 0) - (held.has('back') ? 1 : 0));
  engine.setSteer((held.has('left') ? 1 : 0) - (held.has('right') ? 1 : 0));
}

window.addEventListener('keydown', (e) => {
  if (document.activeElement === el.input || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  stopDemo();
  if (MOVE_KEYS[k]) { held.add(MOVE_KEYS[k]); recompute(); e.preventDefault(); return; }
  if (k === 'shift') { engine.setRunning(true); return; }
  if (e.repeat) return;
  if (k === ' ') {
    spaceDownTime = Date.now();
    sound.init();
    if (!micOn && voice.isSupported) { voice.start(); pushToTalk = true; }
    e.preventDefault();
    return;
  }
  switch (k) {
    case '/': case 'enter': e.preventDefault(); el.input.focus(); break;
    case 'e': engine.runIntents([{ type: 'kick' }]); break;
    case 'q': engine.runIntents([{ type: 'feint', dir: 'left' }]); break;
    case 'z': engine.runIntents([{ type: 'flick' }]); break;
    case 'x': engine.runIntents([{ type: 'onetwo' }]); break;
    case 'f': engine.runIntents([{ type: 'wave' }]); break;
    case 'g': engine.runIntents([{ type: 'dance' }]); break;
    case 'j': engine.runIntents([{ type: 'juggle' }]); break;
    case 'r': engine.runIntents([{ type: 'reset' }]); break;
    case 'c': toggleCamera(); break;
    case 'm': toggleMute(); break;
    case 'escape': engine.runIntents([{ type: 'stop' }]); held.clear(); recompute(); setDrawer(false); break;
    case '?': setDrawer(!el.drawer.classList.contains('open')); break;
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (MOVE_KEYS[k]) { held.delete(MOVE_KEYS[k]); recompute(); }
  else if (k === 'shift') engine.setRunning(false);
  else if (k === ' ' && document.activeElement !== el.input) {
    if (Date.now() - spaceDownTime < 280) engine.doJump();
    if (pushToTalk) { voice.stop(); pushToTalk = false; }
  }
});

window.addEventListener('blur', () => {
  held.clear();
  recompute();
  engine.setRunning(false);
  if (pushToTalk) { voice.stop(); pushToTalk = false; }
});

// Any tap or click unlocks audio (browsers need a gesture) and hands the demo over
window.addEventListener('pointerdown', () => { sound.init(); sound.resume(); stopDemo(); });

// ---- the demo: until you take over, ECHO shows what it does -------------------------------------
// It types real sentences into the real composer, so the preview, the plan and the robot all
// respond exactly as they would to a visitor.
const DEMO = [
  'dribble forward, then shoot top right',
  'feint left and curl it into the top left corner',
  'juggle',
  'take it forward and chip the keeper',
];
const demo = { on: !new URLSearchParams(location.search).has('nodemo'), i: 0, timers: [] };

const wait = (ms) => new Promise((r) => demo.timers.push(setTimeout(r, ms)));
const idle = () => !engine.active && !engine.queue.length && !engine._pendingKick && !engine.resetTween;

async function runDemo() {
  el.demoTag.classList.add('show');
  // start once the loading screen has gone, so the greeting is seen
  for (let t = 0; t < 40 && document.getElementById('app-preloader')?.offsetParent && !document.getElementById('app-preloader').classList.contains('preloader-hidden'); t++) await wait(150);
  await wait(700);
  say('Hi, I\'m ECHO. Tell me what to do, in your own words. Like this:', { hold: 600 });
  await wait(2800);
  while (demo.on) {
    const line = DEMO[demo.i++ % DEMO.length];
    for (let n = 1; n <= line.length; n++) {
      el.input.value = line.slice(0, n);
      preview(el.input.value);
      await wait(reducedMotion ? 0 : 38 + Math.random() * 40);
    }
    await wait(500);
    send(line);
    await wait(1200);
    for (let t = 0; t < 40 && !idle(); t++) await wait(300);
    await wait(2600);
  }
}

function stopDemo() {
  if (!demo.on) return;
  demo.on = false;
  demo.timers.forEach(clearTimeout); // the pending wait never resolves, so runDemo just stops
  el.demoTag.classList.remove('show');
  el.input.value = '';
  preview('');
  el.input.placeholder = touch ? 'Tell ECHO what to do' : 'Tell ECHO what to do, or hold Space to talk';
}

if (demo.on) runDemo();
else { demo.on = true; stopDemo(); }
