// How a plan is said and shown: names for things, the label on each step, ECHO reading a plan back,
// and the short lines between steps. Nothing random here: the same plan always reads the same.

const NAMES = {
  ball: 'the ball', nova: 'Nova', keeper: 'the keeper', defender: 'the defender', you: 'you',
  cone: 'the nearest cone', 'red-cone': 'the red cone', 'yellow-cone': 'the yellow cone', 'blue-cone': 'the blue cone', cones: 'the cones',
  box: 'the box', edge: 'the edge of the box', 'six-yard': 'the six-yard box', spot: 'the penalty spot', goal: 'the goal',
  'near-post': 'the near post', 'far-post': 'the far post', 'left-post': 'the left post', 'right-post': 'the right post',
  'left-corner': 'the left corner', 'right-corner': 'the right corner', 'left-wing': 'the left wing', 'right-wing': 'the right wing',
  centre: 'the centre circle', halfway: 'the halfway line', 'own-goal': 'our goal', 'own-box': 'our box',
};
export const nameOf = (id) => NAMES[id] || 'it';

const CORNER = {
  'top-left': 'top left', 'top-right': 'top right', 'top-corner': 'top corner', 'top-center': 'under the bar', 'bottom-left': 'bottom left',
  'bottom-right': 'bottom right', low: 'low', 'near-post': 'near post', 'far-post': 'far post',
};
const DIR = {
  forward: 'forward', backward: 'back', left: 'left', right: 'right', 'forward-left': 'forward and left',
  'forward-right': 'forward and right', 'backward-left': 'back and left', 'backward-right': 'back and right',
};
const paces = (n) => (n ? ` ${n} step${n === 1 ? '' : 's'}` : '');

function shotLabel(s) {
  const verb = s.loft === 'chip' ? 'chip' : s.curve || s.style === 'finesse' ? 'curl' : s.power === 'blast' ? 'blast' : s.style === 'knuckle' ? 'knuckleball' : 'shoot';
  if (s.at) return `${verb === 'shoot' ? 'shoot' : `${verb} it`} at ${nameOf(s.at)}`;
  if (s.over) return `${verb} over ${nameOf(s.over)}`;
  if (s.target) return `${verb} ${CORNER[s.target]}`;
  if (s.aim) return `${verb} ${s.aim}`;
  return verb;
}

/** What goes on a step's chip. */
export function labelOf(s) {
  const how = { round: 'round', past: 'past', through: 'through' }[s.how];
  switch (s.type) {
    case 'go': return `${s.pace === 'run' ? 'run' : 'walk'} ${how || 'to'} ${nameOf(s.to)}`;
    case 'move': return `${s.pace === 'run' ? 'run' : 'walk'} ${DIR[s.dir]}${paces(s.steps)}`;
    case 'turn': return s.dir === 'around' ? 'turn round' : s.degrees === 360 ? 'spin' : `turn ${s.dir}`;
    case 'face': return `face ${nameOf(s.to)}`;
    case 'collect': return 'get the ball';
    case 'dribble': return s.to ? `dribble ${how || 'to'} ${nameOf(s.to)}` : `dribble ${DIR[s.dir || 'forward']}${paces(s.steps)}`;
    case 'put': return `put the ball ${/box|goal|six/.test(s.to) ? 'in' : /spot|centre|halfway|edge|wing/.test(s.to) ? 'on' : 'by'} ${nameOf(s.to)}`;
    case 'pass': return `${s.loft === 'lofted' ? 'cross' : 'pass'} to ${nameOf(s.to || 'nova')}`;
    case 'kick': return shotLabel(s);
    case 'topple': return `kick over ${nameOf(s.to || 'cone')}`;
    case 'jump': return s.over ? `jump over ${nameOf(s.over)}` : 'jump';
    case 'wave': return s.to ? `wave to ${nameOf(s.to)}` : 'wave';
    case 'juggle': return s.count ? `juggle ${s.count} times` : 'juggle';
    case 'feint': return `feint ${s.dir || 'left'}`;
    case 'flick': return 'rainbow flick';
    case 'onetwo': return 'one-two with Nova';
    case 'bicycle': return 'bicycle kick';
    case 'knock': return 'knock it past';
    case 'trap': return 'stop the ball';
    case 'shield': return 'shield the ball';
    case 'wait': return s.for ? `wait for ${nameOf(s.for)}` : `wait${s.secs ? ` ${s.secs} second${s.secs === 1 ? '' : 's'}` : ''}`;
    case 'squad': return `Nova ${s.to ? `runs to ${nameOf(s.to)}` : s.verb === 'overlap' ? 'overlaps' : 'makes a run'}`;
    case 'order': return { carry: 'carry it at goal', hold: 'hold it up', press: 'press', screen: 'screen our goal', support: 'show for it' }[s.order];
    case 'speed': return { run: 'run', walk: 'walk', faster: 'faster', slower: 'slower' }[s.level];
    case 'reset': return 'back to the kick-off';
    default: return s.type; // dance, nutmeg
  }
}

const list = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')}, then ${parts.at(-1)}`);

// A step as something ECHO can say after "I'll"
function sayOf(s) {
  const label = labelOf(s);
  switch (s.type) {
    case 'kick': return label.replace(/^(chip|curl|blast) (?=over|top|bottom|low|near|far|under|left|right)/, '$1 it ').replace(/^(chip|curl|blast)$/, '$1 it').replace(/^knuckleball/, 'hit a knuckleball')
      .replace(/ top corner$/, ' into the top corner').replace(/ (near|far) post$/, ' at the $1 post');
    case 'flick': return 'try a rainbow flick';
    case 'onetwo': return 'play a one-two with Nova';
    case 'bicycle': return 'try an overhead kick';
    case 'nutmeg': return 'put it through his legs';
    case 'knock': return 'knock it past him';
    case 'squad': return `send Nova ${s.to ? `to ${nameOf(s.to)}` : 'on a run'}`;
    case 'speed': return `go ${{ run: 'faster', walk: 'at a walk' }[s.level] || s.level}`;
    case 'reset': return 'go back for the kick-off';
    case 'order': return `${{ carry: 'carry it at goal', hold: 'hold it up', press: 'press', screen: 'screen our goal', support: 'show for it' }[s.order]} until you say otherwise`;
    default: return label;
  }
}

/** ECHO saying the plan back: "I'll walk to the ball, dribble to the box, then chip it over the keeper." */
export function readBack(steps) {
  let named = null;
  const parts = steps.map((s) => {
    const id = s.to || s.over || s.at;
    const said = sayOf(s);
    // Named a moment ago: "walk to the red cone, jump over it"
    const line = id && id === named && id !== 'you' && id !== 'nova' ? said.replace(nameOf(id), 'it') : said;
    named = id || named;
    return line;
  });
  return `I'll ${list(parts)}.`;
}

/** What ECHO says as it hands over to a step part-way through a plan. */
export function handOver(s) {
  switch (s.type) {
    case 'go': return s.how ? `Now ${s.how} ${nameOf(s.to)}.` : `Now to ${nameOf(s.to)}.`;
    case 'dribble': return s.to ? `Now ${s.how || 'to'} ${nameOf(s.to)}.` : 'Now forward with it.';
    case 'collect': return 'Now the ball.';
    case 'pass': return s.to && s.to !== 'nova' ? `Now to ${nameOf(s.to)}.` : 'Nova, yours.';
    case 'wave': return s.to === 'nova' ? 'Hello, Nova.' : s.to === 'keeper' ? 'Hello, keeper.' : 'Hello!';
    case 'dance': return 'Now, a little dance.';
    case 'kick': return s.loft === 'chip' ? 'Now the chip.' : s.target ? `Now the shot, ${CORNER[s.target]}.` : 'Now the shot.';
    default: return `Now ${labelOf(s)}.`;
  }
}

const RESULT = {
  goal: 'Goal', saved: 'Saved', blocked: 'Blocked', wide: 'Wide', woodwork: 'Hit the frame', hit: 'Hit it', missed: 'Missed it',
};
export const resultWord = (r) => RESULT[r] || '';
