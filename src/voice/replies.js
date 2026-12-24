// ECHO's side of the conversation, without a network: short in-character lines for what it was
// asked to do, for what just happened on the pitch, and for small talk. The model's own reply (via
// the parse function) replaces these when the local parser didn't understand and the model did.

const pick = (() => {
  const last = new Map();
  return (key, lines) => {
    let i = Math.floor(Math.random() * lines.length);
    if (lines.length > 1 && i === last.get(key)) i = (i + 1) % lines.length;
    last.set(key, i);
    return lines[i];
  };
})();

const CORNER = {
  'top-left': 'top left', 'top-right': 'top right', 'top-center': 'under the bar', 'bottom-left': 'bottom left',
  'bottom-right': 'bottom right', low: 'low and hard', 'near-post': 'near post', 'far-post': 'far post',
};

function shotLine(k) {
  const where = k.target ? CORNER[k.target] : null;
  if (k.loft === 'chip') return pick('chip', ['Over the keeper it goes.', 'A little chip. Watch.', 'Dinking it.']);
  if (k.curve && where) return pick('curl', [`Bending it ${where}.`, `Curling it ${where}.`, `Wrapping my foot round it, ${where}.`]);
  if (k.smart) return pick('smart', ['Keeper is leaning. Other side.', 'I see the gap.', 'Picking my corner.']);
  if (where) return pick('place', [`${where[0].toUpperCase()}${where.slice(1)}. Got it.`, `Aiming ${where}.`, `Going ${where}.`]);
  if (k.power === 'blast') return pick('blast', ['Laces.', 'Full power.', 'Hitting it hard.']);
  if (k.power === 'pass' || k.power === 'tap') return pick('pass', ['Gentle one.', 'Just a touch.']);
  return pick('kick', ['Striking it.', 'Here goes.']);
}

const ONE = {
  move: (i) => (i.dir === 'backward' ? 'Backing up.' : pick('move', ['On my way.', 'Moving.', 'Heading up.'])),
  turn: (i) => (i.dir === 'around' ? 'Turning round.' : `Turning ${i.dir}.`),
  speed: (i) => ({ run: 'Running.', walk: 'Easing off.', faster: 'Faster.', slower: 'Slowing down.' }[i.level] || 'Okay.'),
  jump: () => pick('jump', ['Hup!', 'Jumping.']),
  wave: () => pick('wave', ['Hello!', 'Hi there.', 'Waving back.']),
  dance: () => pick('dance', ['You asked for it.', 'One little dance.', 'Watch the feet.']),
  reset: () => 'Back to the middle.',
  dribble: () => pick('dribble', ['Ball at my feet.', 'Taking it forward.', 'Close control.']),
  juggle: () => pick('juggle', ['Keepie-uppies. Count with me.', 'Showing off a little.']),
  trap: () => 'Settling it.',
  shield: () => 'Holding him off.',
  knock: () => pick('knock', ['Knocking it past him.', 'Into the space.']),
  win: () => pick('win', ['Going to win it back.', 'Hunting the ball.']),
  feint: (i) => pick('feint', [`Dropping the shoulder ${i.dir}.`, `Selling him ${i.dir}.`, `Feint ${i.dir}. He'll buy it.`]),
  flick: () => pick('flick', ['Rainbow flick. Bold.', 'Over his head.']),
  onetwo: () => 'One-two with the wall drone.',
  nutmeg: () => pick('nutmeg', ['Through the legs.', 'Nutmeg. Sorry, mate.']),
  bicycle: () => 'Acrobatics. Stand back.',
  kick: shotLine,
  order: (i) => ({
    carry: 'I\'ll carry it at goal until you say otherwise.', hold: 'Holding it up.', press: 'Pressing. I want it back.',
    screen: 'Staying goal-side.', support: 'I\'ll show for it.',
  }[i.order] || 'Understood.'),
  squad: (i) => ({ overlap: 'Nova, overlap!', run: 'Nova, go!', cross: 'Crossing it in.', pass_to: `Finding ${i.target || 'Nova'}.` }[i.verb] || 'Got it.'),
  stop: () => pick('stop', ['Stopping.', 'Freezing.', 'Holding still.']),
};

/** A short reply to a plan the player gave. */
export function replyTo(intents) {
  const real = intents.filter((i) => i.type !== 'unknown' && i.type !== 'speed');
  if (!real.length) return intents.length ? ONE.speed(intents[0]) : null;
  if (real.length === 1) return (ONE[real[0].type] || (() => 'On it.'))(real[0]);
  // A sequence: acknowledge the shape of it and name the finish
  const last = real[real.length - 1];
  const finish = last.type === 'kick' ? shotLine(last) : (ONE[last.type] || (() => ''))(last);
  const lead = pick('seq', [`${real.length} moves.`, 'In that order.', 'Got the plan.', 'Copy that.']);
  return `${lead} ${finish}`.trim();
}

/** A line for something that happened on the pitch, or null to stay quiet. */
export function reactTo(event) {
  switch (event) {
    case 'goal': return pick('goal', ['Goal! Did you see that?', 'In! Top drawer.', 'Back of the net.', 'Goal. Your call, my feet.']);
    case 'save': return pick('save', ['Saved. He read it.', 'The keeper got a hand to it.', 'Unlucky. Again?']);
    case 'tackle': return pick('tackle', ['He took it off me.', 'Lost it. Tell me to win it back.', 'Fair tackle. Annoying.']);
    case 'woodwork': return pick('wood', ['Off the post!', 'Woodwork. So close.']);
    case 'nutmeg': return 'He never saw it.';
    case 'feint': return pick('feintbeat', ['He bought it.', 'Gone past him.']);
    case 'blocked': return 'Blocked. Find another angle?';
    default: return null;
  }
}

const SMALL_TALK = [
  [/\b(who|what) are you\b|\byour name\b/, () => 'I\'m ECHO. A robot footballer. You talk, I play.'],
  [/\bwhat can you do\b|\bhelp\b|\bcommands?\b|\bwhat do i say\b/, () => 'Try "dribble forward then shoot top left", "feint right", "chip the keeper" or "juggle".'],
  [/\bhow are you\b|\bhow\'?s it going\b/, () => pick('how', ['Fully charged. Give me something to do.', 'Good. My left foot is warm.'])],
  [/\b(thanks|thank you|nice|good job|well done|great|amazing|brilliant)\b/, () => pick('thanks', ['Anytime.', 'Team effort.', 'Thank you, coach.'])],
  [/\b(score|winning|how many)\b/, (ctx) => `${ctx.goals} scored, ${ctx.saves} saved by the keeper.`],
  [/\b(bad|rubbish|terrible|useless)\b/, () => 'Harsh. Give me a better plan then.'],
];

/** An answer when the words weren't a plan: small talk, or a nudge toward something it can do. */
export function chatReply(text, ctx = { goals: 0, saves: 0 }) {
  const t = text.toLowerCase();
  for (const [re, fn] of SMALL_TALK) if (re.test(t)) return fn(ctx);
  return pick('unknown', [
    'Not sure what that means on a pitch. Try "take him on and finish low".',
    'Lost me there. Something like "feint left, then shoot far post"?',
    'I only speak football. "Dribble forward and chip the keeper"?',
  ]);
}

/** True when the words look like conversation rather than a command. */
export function isSmallTalk(text) {
  const t = text.toLowerCase();
  return SMALL_TALK.some(([re]) => re.test(t));
}
