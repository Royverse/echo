// ECHO's own lines, with no network: what he says about a plan, about how it went, and in small talk.
// Lines that say what he understood come from src/plan/words.js and never vary; the ones here take
// turns through a short list, so he doesn't repeat himself but isn't random either.
import { readBack } from '../plan/words.js';

const turns = new Map();
function pick(key, lines) {
  const i = turns.get(key) || 0;
  turns.set(key, i + 1);
  return lines[i % lines.length];
}

/** ECHO saying what he is about to do. `unknown`: parts he couldn't read; `left`: things not to do. */
export function planLine(steps, { unknown = [], left = [], added = false } = {}) {
  if (steps.length === 1 && steps[0].type === 'wave' && !steps[0].to && !unknown.length) return 'Hello!';
  let line = readBack(steps);
  if (added) line = `After that, ${line}`;
  if (left.length) line += ` And I won't ${left[0].replace(/ (?:it|the ball)$/, '')}.`;
  if (unknown.length) line = `I don't know "${unknown[0]}", so I'll leave that out. ${line}`;
  return line;
}

/** How a finished plan went, or null when the pitch has already said it. */
export function endLine(plan) {
  const kick = plan.steps.findLast((s) => s.result);
  const missed = plan.steps.filter((s) => s.status === 'skipped');
  if (missed.length === plan.steps.length) return null;
  if (kick) return null;
  if (plan.steps.length > 1) return missed.length ? 'That\'s the rest of it done.' : pick('done', ['Done.', 'That\'s all of it.', 'Done. What next?']);
  return null;
}

/** A line for something that happened on the pitch. */
export function reactTo(event) {
  switch (event) {
    case 'goal': return pick('goal', ['Goal!', 'In! Did you see that?', 'Back of the net.', 'Goal. Your plan, my feet.']);
    case 'saved': return pick('saved', ['Saved. He read it.', 'The keeper got a hand to it.', 'Saved. Again?']);
    case 'blocked': return pick('blocked', ['Blocked.', 'He got in the way of it.']);
    case 'wide': return pick('wide', ['Wide.', 'Missed. My fault.']);
    case 'woodwork': return pick('wood', ['Off the frame. So close.', 'Woodwork!']);
    case 'hit': return pick('hit', ['Got it.', 'Down it goes.']);
    case 'missed': return pick('missed', ['Missed it.', 'Not quite.']);
    case 'tackled': return pick('tackled', ['Lost it. Getting it back.', 'He took it. One second.']);
    case 'nutmeg': return 'Through his legs.';
    case 'feint': return pick('feint', ['He bought it.', 'Gone past him.']);
    default: return null;
  }
}

const HELP = 'Tell me a few things in a row: "walk to the red cone, jump over it, then wave to Nova."';
const SMALL_TALK = [
  [/\b(who|what) are you\b|\byour name\b/, () => 'I\'m ECHO. A robot footballer. You say it, I do it.'],
  [/\bwhat can (?:you|i)\b|\bhelp\b|\bcommands?\b|\bwhat do i say\b/, () => HELP],
  [/\bhow are you\b|\bhow'?s it going\b/, () => pick('how', ['Fully charged. Give me something to do.', 'Good. My left foot is warm.'])],
  [/\b(thanks|thank you|nice|good job|well done|great|amazing|brilliant|love (?:it|you))\b/, () => pick('thanks', ['Anytime.', 'Thank you, coach.', 'Team effort.'])],
  [/\b(score|winning|how many)\b/, (c) => `${c.goals} scored, ${c.saves} saved by the keeper.`],
  [/\b(bad|rubbish|terrible|useless|awful)\b/, () => 'Harsh. Give me a better plan, then.'],
  [/^(?:hi|hello|hey|yo|morning|good (?:morning|evening|afternoon))\b/, () => 'Hello. Tell me what to do.'],
];

/** An answer when the words weren't a plan. */
export function chatReply(text, ctx = { goals: 0, saves: 0 }) {
  const t = text.toLowerCase();
  for (const [re, fn] of SMALL_TALK) if (re.test(t)) return fn(ctx);
  return pick('lost', [
    'I don\'t know how to do that. Try "dribble to the box, then shoot".',
    'That one\'s new to me. Try "walk to the red cone, then jump over it".',
    'I didn\'t follow. Try "pass to Nova, run into the box, then shoot".',
  ]);
}

/** True when the words look like conversation rather than an order. */
export const isSmallTalk = (text) => SMALL_TALK.some(([re]) => re.test(text.toLowerCase()));
