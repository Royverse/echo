// App wiring: engine, ears and voice, the director, the plan on screen, sound and touch. No game
// logic and no language understanding live here.
import './style.css';
import { GameEngine } from './engine/GameEngine.js';
import { SoundManager } from './audio/SoundManager.js';
import { VoiceController } from './voice/VoiceController.js';
import { Director } from './voice/Director.js';
import { askModel, modelReady } from './voice/gemini.js';
import { reactTo, endLine } from './voice/replies.js';
import { handOver } from './plan/words.js';
import { PlanView } from './ui/PlanView.js';
import { Bubble } from './ui/Bubble.js';
import { events } from './core/EventBus.js';

const $ = (id) => document.getElementById(id);
const el = {
  scene: $('scene'), input: $('cmd-input'), composer: $('composer'), mic: $('mic'), suggestions: $('suggestions'),
  demoTag: $('demo-tag'), feed: $('feed'), drawer: $('help-drawer'), action: $('action-label'), dock: $('dock'),
  ballState: $('ball-state'), goals: $('sb-goals'), saves: $('sb-saves'), flash: $('flash'), cut: $('cut'),
  juggle: $('juggle-counter'), juggleValue: $('jc-value'), orderChip: $('order-chip'), orderLabel: $('order-label'),
};

const touch = matchMedia('(pointer: coarse)').matches;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sound = new SoundManager();
const bubble = new Bubble($('bubble'), $('bubble-text'), { still });
let muted = false;

/** A short buzz, on phones that can. Follows the sound button. */
const buzz = (pattern) => { if (touch && !muted) navigator.vibrate?.(pattern); };

// ---- ECHO talks ---------------------------------------------------------------------------------------
function log(who, text) {
  const row = document.createElement('div');
  row.className = `row ${who}`;
  const name = document.createElement('b');
  name.textContent = who === 'you' ? 'You' : 'ECHO';
  row.append(name, document.createTextNode(text));
  el.feed.appendChild(row);
  while (el.feed.childElementCount > 40) el.feed.firstChild.remove();
  el.feed.scrollTop = el.feed.scrollHeight;
}

/** `soft` lines (between steps, reactions) give way to a line that has only just begun. */
function say(line, { soft = false, hold = 0 } = {}) {
  if (!line || (soft && bubble.age < 1100)) return;
  bubble.say(line, { hold });
  if (!soft) log('echo', line);
  voice.speak(line, { soft });
}

// ---- the plan: on screen, in sound, in ECHO's words ---------------------------------------------------
const view = new PlanView($('plan'), $('announce'), {
  again: () => { stopDemo(); director.take('try again'); },
  skip: () => { stopDemo(); director.take('skip it'); },
  stop: () => { stopDemo(); director.take('stop'); },
});

function onPlan(event, plan, step) {
  view.update(event, plan, step);
  const n = plan.steps.length;
  const i = step ? plan.steps.indexOf(step) : 0;
  switch (event) {
    case 'understood': case 'replaced': case 'added':
      sound.playUnderstood(n);
      buzz([8, 50, 8]);
      engine.robot.gesturing('nod');
      break;
    case 'step':
      if (i > 0) { sound.playStepNote(i); buzz(10); say(handOver(step.step), { soft: true }); }
      break;
    case 'recover': sound.playTrouble(); buzz([14, 60, 14]); break;
    case 'stepSkipped':
      if (step.why === 'stopped') break;
      sound.playSkipped();
      buzz(24);
      engine.robot.gesturing('shake');
      if (step.why !== 'you skipped it') say(`Skipping "${step.label}": ${step.why}.`, { soft: true });
      break;
    case 'asking':
      sound.playAsking();
      buzz([10, 90, 10]);
      say(`${plan.question} Try again, skip it, or stop?`, { hold: 4000 });
      break;
    case 'done':
      if (n > 1) { sound.playResolved(); buzz([8, 40, 14]); }
      say(endLine(plan), { soft: true });
      break;
    default:
  }
}

for (const kind of ['tackled', 'nutmeg']) events.on(kind, () => say(reactTo(kind), { soft: kind === 'nutmeg' }));
events.on('feint_beat', () => say(reactTo('feint'), { soft: true }));
events.on('goal', () => setTimeout(() => say(reactTo('goal')), 300));
events.on('save', () => setTimeout(() => say(reactTo('saved')), 200));
for (const kind of ['blocked', 'wide', 'woodwork']) events.on(kind, () => setTimeout(() => say(reactTo(kind)), 200));
events.on('cone_down', () => say(reactTo('hit'), { soft: true }));

// ---- suggestions that fit the moment --------------------------------------------------------------------
const SUGGEST = {
  have: ['Dribble to the box, then chip the keeper', 'Pass to Nova, run into the box, then shoot', 'Walk to the red cone, jump over it, then wave'],
  loose: ['Walk to the ball, then shoot', 'Get the ball, take it round the blue cone, then shoot', 'Walk to Nova and wave'],
};
const last = {};
function suggest(key) {
  if (key === last.suggest) return;
  last.suggest = key;
  el.suggestions.replaceChildren(...SUGGEST[key].map((label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'suggest';
    b.textContent = label;
    b.addEventListener('click', () => { stopDemo(); send(label); });
    return b;
  }));
}

// ---- engine -----------------------------------------------------------------------------------------------
const engine = new GameEngine(el.scene, sound, {
  still,
  onPlan,
  onTouch: (force) => buzz(force === 'goal' ? [20, 50, 20, 50, 60] : force > 0.6 ? 26 : force > 0.3 ? 12 : 5),
  onFrame: (e, dt) => { bubble.place(e, dt); view.tick(dt); },
  onTelemetry: ({ action, juggleStreak, possession, ballState, score, flash, order, cut, busy }) => {
    if (action !== last.action) { last.action = action; el.action.textContent = action; }
    const have = possession === 'robot';
    const ball = have ? 'ECHO has the ball' : possession === 'nova' ? 'Nova has the ball' : { shot: 'Shot', saved: 'Saved', goal: 'Goal' }[ballState] || 'Loose ball';
    if (ball !== last.ball) {
      last.ball = ball;
      el.ballState.textContent = ball;
      el.ballState.classList.toggle('have', Boolean(possession));
    }
    if (!busy) suggest(have ? 'have' : 'loose');
    if (juggleStreak !== last.juggle) {
      last.juggle = juggleStreak;
      el.juggle.classList.toggle('show', juggleStreak > 0);
      if (juggleStreak) el.juggleValue.textContent = juggleStreak;
    }
    if (score.goals !== last.goals || score.saves !== last.saves) {
      last.goals = score.goals; last.saves = score.saves;
      el.goals.textContent = score.goals;
      el.saves.textContent = score.saves;
    }
    if (flash !== last.flash) {
      last.flash = flash;
      if (flash) el.flash.textContent = flash;
      el.flash.className = flash ? `flash show ${flash === 'GOAL' ? 'goal' : ''}` : `flash ${el.flash.classList.contains('goal') ? 'goal' : ''}`;
    }
    const orderText = order ? `Until you say otherwise: ${order.label}` : '';
    if (orderText !== last.order) {
      last.order = orderText;
      if (orderText) el.orderLabel.textContent = orderText;
      el.orderChip.classList.toggle('hidden', !orderText);
    }
    if (cut !== last.cut) { last.cut = cut; el.cut.style.opacity = cut.toFixed(3); }
  },
});
window.gameEngine = engine;

// ---- what the player says ----------------------------------------------------------------------------------
const director = new Director({
  engine,
  ask: askModel,
  canAsk: modelReady,
  say,
  thinking: (on) => { el.composer.classList.toggle('thinking', on); if (on) say('Let me think.', { soft: true }); },
  state: () => ({
    goals: engine.score.goals,
    saves: engine.score.saves,
    possession: engine.possession === 'robot' ? 'ECHO has the ball' : engine.possession === 'nova' ? 'Nova has the ball' : 'loose ball',
    ball: engine.ballState,
    keeper: engine.keeper.x > 0.4 ? 'leaning left' : engine.keeper.x < -0.4 ? 'leaning right' : 'central', // +x is the player's left
    lastPlan: (engine.runner.last?.steps || []).map((s) => s.type).join(', '),
  }),
});

const preview = (text) => view.showDraft(text.trim() ? director.preview(text) : null, { busy: engine.runner.busy });

function take(text, better = false) {
  const said = better && [...el.feed.querySelectorAll('.row.you')].at(-1);
  if (said) said.lastChild.textContent = text; // the same sentence, heard better
  else log('you', text);
  preview('');
  return director.take(text, better);
}

function send(text) {
  if (!text.trim()) return;
  sound.init();
  sound.resume();
  el.input.value = '';
  take(text);
}

// ---- hearing ------------------------------------------------------------------------------------------------
const listening = () => voice.state === 'listening';

/** Speech appears in the same field you'd type in, and previews the same way. */
function heard(text) {
  el.input.value = text;
  el.input.classList.toggle('heard', Boolean(text));
  el.input.scrollLeft = el.input.scrollWidth;
  preview(text);
}

const voice = new VoiceController({
  onHear: heard,
  onTake: (text, better) => { heard(''); take(text, better); },
  onStop: () => { heard(''); log('you', 'stop'); director.take('stop'); },
  onLevel: (level) => { el.mic.style.setProperty('--level', level.toFixed(3)); engine.robot.level = level; },
  onSpeaking: (on) => sound.hush(on),
  onState: (state, message) => {
    const on = state === 'listening';
    el.mic.classList.toggle('listening', on);
    el.mic.classList.toggle('blocked', state === 'blocked');
    el.mic.setAttribute('aria-pressed', String(on));
    el.input.placeholder = on ? 'Listening' : placeholder();
    engine.robot.mood = on ? 'listen' : 'calm';
    if (on !== last.listening) { if (last.listening !== undefined) sound.playListening(on); last.listening = on; }
    if (!on) heard('');
    if (message) say(message);
  },
});
const placeholder = () => (touch ? 'Tell ECHO what to do' : 'Tell ECHO what to do, or hold Space to talk');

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
  } else if (listening()) voice.stop();
  else voice.start();
});

// Nothing listens in a tab you can't see
addEventListener('visibilitychange', () => { if (document.hidden && listening()) voice.stop(); });

// ---- typing -------------------------------------------------------------------------------------------------
el.composer.addEventListener('submit', (e) => { e.preventDefault(); stopDemo(); send(el.input.value); });
el.input.addEventListener('input', () => { stopDemo(); el.input.classList.remove('heard'); preview(el.input.value); });
el.input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { el.input.value = ''; preview(''); el.input.blur(); } });
document.querySelectorAll('.drawer .chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    stopDemo();
    send(chip.dataset.cmd || chip.textContent);
    if (innerWidth < 720) setDrawer(false);
  });
});

// ---- top bar ------------------------------------------------------------------------------------------------
function toggle(button, on) {
  button.classList.toggle('on', on);
  button.setAttribute('aria-pressed', String(on));
}
const btnCam = $('btn-cam');
function toggleCamera() {
  const orbit = engine.cameraMode !== 'orbit';
  engine.setCameraMode(orbit ? 'orbit' : 'follow');
  toggle(btnCam, orbit);
}
btnCam.addEventListener('click', toggleCamera);

const btnVoice = $('btn-voice');
btnVoice.addEventListener('click', () => {
  voice.setSpoken(!voice.spoken);
  toggle(btnVoice, voice.spoken);
  if (voice.spoken) say('I\'ll say my replies out loud.');
});

const btnSound = $('btn-sound');
function toggleMute() {
  muted = !muted;
  sound.setMuted(muted);
  toggle(btnSound, !muted);
}
btnSound.addEventListener('click', toggleMute);

const btnHelp = $('btn-help');
function setDrawer(open) {
  el.drawer.classList.toggle('open', open);
  btnHelp.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('deck-open', open);
  engine.onResize();
  if (open) $('btn-help-close').focus({ preventScroll: true });
  else btnHelp.focus({ preventScroll: true });
}
btnHelp.addEventListener('click', () => setDrawer(!el.drawer.classList.contains('open')));
$('btn-help-close').addEventListener('click', () => setDrawer(false));

// The dock grows with the plan; the scene's centre moves up with it so ECHO is never behind it
new ResizeObserver(([entry]) => document.documentElement.style.setProperty('--dock-h', `${Math.round(entry.contentRect.height)}px`)).observe(el.dock);

// ---- keyboard: drive directly, hold Space to talk --------------------------------------------------------------
const held = new Set();
let spaceTimer = 0;
let pushToTalk = false;
const MOVE_KEYS = { w: 'fwd', arrowup: 'fwd', s: 'back', arrowdown: 'back', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
const ACTION_KEYS = { e: 'shoot', q: 'feint left', z: 'rainbow flick', x: 'one two', f: 'wave', g: 'dance', j: 'juggle', r: 'reset' };

function drive() {
  engine.setThrottle((held.has('fwd') ? 1 : 0) - (held.has('back') ? 1 : 0));
  engine.setSteer((held.has('left') ? 1 : 0) - (held.has('right') ? 1 : 0));
}

addEventListener('keydown', (e) => {
  if (document.activeElement === el.input || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  // Leave Space, Enter and the arrows to whatever button or list has the focus
  const onControl = document.activeElement?.closest?.('button, a, .drawer');
  if (onControl && [' ', 'enter', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) return;
  if (k === 'tab') return;
  stopDemo();
  if (MOVE_KEYS[k]) { held.add(MOVE_KEYS[k]); drive(); e.preventDefault(); return; }
  if (k === 'shift') { engine.setRunning(true); return; }
  if (e.repeat) { if (k === ' ') e.preventDefault(); return; }
  if (k === ' ') {
    // A tap jumps. Only a hold opens the microphone.
    e.preventDefault();
    sound.init();
    if (voice.isSupported && !listening()) spaceTimer = setTimeout(() => { spaceTimer = 0; pushToTalk = true; voice.start(); }, 220);
    return;
  }
  if (ACTION_KEYS[k]) { send(ACTION_KEYS[k]); return; }
  switch (k) {
    case '/': case 'enter': e.preventDefault(); el.input.focus(); break;
    case 'c': toggleCamera(); break;
    case 'm': toggleMute(); break;
    case 'escape': held.clear(); drive(); if (el.drawer.classList.contains('open')) setDrawer(false); else director.take('stop'); break;
    case '?': setDrawer(!el.drawer.classList.contains('open')); break;
    default:
  }
});

function letGo() {
  if (pushToTalk) { voice.stop(); pushToTalk = false; }
}
addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (MOVE_KEYS[k]) { if (held.delete(MOVE_KEYS[k])) drive(); }
  else if (k === 'shift') engine.setRunning(false);
  else if (k === ' ') {
    if (spaceTimer) { clearTimeout(spaceTimer); spaceTimer = 0; send('jump'); }
    letGo();
  }
});
addEventListener('blur', () => { if (held.size) { held.clear(); drive(); } engine.setRunning(false); letGo(); });

// A button pressed with the mouse gives the keyboard back, so Space jumps instead of pressing it again
addEventListener('click', (e) => { if (e.detail) e.target.closest?.('button')?.blur(); });

// Any tap or click unlocks audio (browsers need a gesture) and hands the demo over
addEventListener('pointerdown', () => { sound.init(); sound.resume(); stopDemo(); });

// ---- the demo: until you take over, ECHO shows what it does -------------------------------------------------------
// It types real sentences into the real composer, so the preview, the plan and the robot all respond
// exactly as they would to a visitor.
const DEMO = [
  'walk to the ball, dribble it to the box, then chip it over the keeper',
  'walk to the red cone, jump over it, then wave to Nova',
  'pass to Nova, run into the box, then shoot low',
  'dribble through the cones, then curl it into the top corner',
];
const demo = { on: !new URLSearchParams(location.search).has('nodemo'), i: 0, timers: [] };
const wait = (ms) => new Promise((r) => demo.timers.push(setTimeout(r, ms)));
const idle = () => !engine.runner.busy && !engine.cutting && !engine._kickoffIn;

async function runDemo() {
  el.demoTag.classList.add('show');
  // start once the loading screen has gone, so the greeting is seen
  for (let t = 0; t < 40 && $('app-preloader') && !$('app-preloader').classList.contains('preloader-hidden'); t++) await wait(150);
  await wait(700);
  say('Hi, I\'m ECHO. Tell me a few things to do, one after another. Like this:', { hold: 600 });
  await wait(3200);
  while (demo.on) {
    const line = DEMO[demo.i++ % DEMO.length];
    for (let n = 1; n <= line.length; n++) {
      el.input.value = line.slice(0, n);
      preview(el.input.value);
      await wait(still ? 0 : 30 + Math.random() * 34);
    }
    await wait(700);
    send(line);
    await wait(1200);
    for (let t = 0; t < 120 && !idle(); t++) await wait(300);
    await wait(2400);
  }
}

function stopDemo() {
  if (!demo.on) return;
  demo.on = false;
  demo.timers.forEach(clearTimeout); // the pending wait never resolves, so runDemo just stops
  el.demoTag.classList.remove('show');
  el.input.value = '';
  el.input.placeholder = placeholder();
  preview('');
}

if (demo.on) runDemo();
else el.input.placeholder = placeholder();
