// The local grammar: plain English in, a list of plan steps out, instantly and with no network.
//
// Speech arrives without commas, so this doesn't rely on them. It reads left to right looking for
// verbs; the words after a verb, up to the next one or a joining word, are what the verb is about.
// It never guesses in silence: a part it can't read is returned in `unknown`, and a thing it doesn't
// know ("the fridge") makes that part unknown rather than a walk to nowhere.
//
// No randomness, no clock and no look at the pitch, so the same sentence always gives the same steps.
import { validStep, MAX_STEPS, MAX_PACES } from './schema.js';

// --------------------------------------------------------------------------------- tidying the words

const NUMBERS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30,
};

// Words speech recognition tends to hear instead, only where the football reading is the likely one
const MISHEARD = [
  [/\b(?:faint|fient|fainted|feigned|feign)\b/g, 'feint'],
  [/\b(?:ship|cheap|chick|chips)(?= (?:it|the|over)\b)/g, 'chip'],
  [/\b(?:girl|coral|curled)(?= it\b)/g, 'curl'],
  [/\b(?:triple|dribbled|drible|driblle|dribbles)\b/g, 'dribble'],
  [/\b(?:noah|no va|novak|novo)\b/g, 'nova'],
  [/\bgoal ?(?:keeper|keep|tender)\b|\bgoalie\b|\bgoaly\b/g, 'keeper'],
  [/\b(red|blue|yellow|nearest|first) (?:corn|cohn|cohen|comb|code|tone|phone|colon)\b/g, '$1 cone'],
  [/\bthe (?:bowl|boll|bull|bowls)\b/g, 'the ball'],
  [/\bcenter\b/g, 'centre'],
  [/\bnut ?mag\b/g, 'nutmeg'],
];

// -ing and -ed forms of the verbs below, so "after dribbling" reads like "dribble"
const BASE_VERBS = ['walk', 'run', 'jog', 'sprint', 'go', 'move', 'head', 'step', 'dribble', 'carry', 'take', 'pass', 'shoot', 'kick', 'strike', 'chip', 'curl', 'bend', 'lob', 'blast', 'smash', 'finish', 'score', 'turn', 'spin', 'face', 'look', 'jump', 'hop', 'wave', 'dance', 'juggle', 'feint', 'flick', 'wait', 'get', 'grab', 'collect', 'fetch', 'cross', 'stop', 'celebrate'];
const INFLECTED = new Map();
for (const v of BASE_VERBS) {
  const e = v.endsWith('e');
  const dbl = /[^aeiou][aeiou][bcdgmnpt]$/.test(v) && !['collect', 'wait'].includes(v) ? v + v.at(-1) : v;
  INFLECTED.set(e ? `${v.slice(0, -1)}ing` : `${dbl}ing`, v);
  if (!['go', 'run', 'take', 'shoot', 'strike', 'get', 'spin', 'bend'].includes(v)) INFLECTED.set(e ? `${v}d` : v.endsWith('y') ? `${v.slice(0, -1)}ied` : `${dbl}ed`, v);
}

function tidy(text) {
  let s = ` ${text.toLowerCase()} `
    .replace(/[’`']/g, '')
    .replace(/[-–—/]/g, ' ')
    .replace(/[.,;:!?…]+/g, ' , ')
    .replace(/[^a-z0-9, ]/g, ' ')
    .replace(/\s+/g, ' ');
  for (const [re, to] of MISHEARD) s = s.replace(re, to);
  return s.trim().split(' ').map((w) => INFLECTED.get(w) || w).join(' ')
    .replace(/(?:^| )(?:(?:um+|uh+|er+|erm|hmm|please|kindly|just|like um|you know|for me|if you can|real quick|as well|basically|okay|ok|alright|right so|so)(?= |$))/g, '')
    .replace(/(^|, )(?:hey |yo |hi )?echo(?: ,)?(?= )/g, '$1')
    .replace(/(^|, | then | and )(?:can|could|would|will) you (?:please )?/g, '$1')
    .replace(/(^|, | then | and )(?:i (?:want|need|d like|would like) you to|try to|try and|id like you to|lets|let us|now you|you should|you can|youre going to|i want to see you|make sure (?:you|to)|quickly) /g, (m, a) => (/quickly/.test(m) ? `${a}quickly ` : a))
    .replace(/(^|, | then | and )(?:after|once|when|as soon as)(?: youve| you have| you)(?! (?:are|get|have|get to|is)? ?(?:there|done|it)\b)(?= )/g, '$1,')
    .replace(/\bgot(?= (?:the|it|to)\b)/g, 'get')
    .replace(/^before (?:you )?(.+?) , (.+)$/, '$2 , $1')
    .replace(/\s+/g, ' ')
    .replace(/^[, ]+|[, ]+$/g, '')
    .trim();
}

// ------------------------------------------------------------------------------ the things on the pitch

const COLOUR = { red: 'red-cone', orange: 'red-cone', yellow: 'yellow-cone', blue: 'blue-cone' };
const NOUNS = [
  [/(red|orange|yellow|blue)(?: training)? (?:cone|one)\b/y, (m) => COLOUR[m[1]]],
  [/(first|second|third|last) cone\b/y, (m) => ({ first: 'red-cone', second: 'yellow-cone', third: 'blue-cone', last: 'blue-cone' }[m[1]])],
  [/(?:row of |line of |three |all (?:the )?)?cones\b|slalom\b/y, () => 'cones'],
  [/(?:nearest |closest |training |traffic )?cone\b/y, () => 'cone'],
  [/(?:our|your|own|my|the other|other|the opposite)(?: own)? (?:penalty )?(?:box|area)\b/y, () => 'own-box'],
  [/(?:our|your|own|my|the other|other|the opposite)(?: own)? (?:goal|net|end|half)\b/y, () => 'own-goal'],
  [/(?:edge|top|outside|lip) of (?:the |their )?(?:penalty )?(?:box|area|d)\b|the d\b/y, () => 'edge'],
  [/(?:6|six) yard(?: box| area| line)?\b/y, () => 'six-yard'],
  [/(?:penalty|pk) spot\b|the spot\b|spot\b/y, () => 'spot'],
  [/(?:(?:penalty|18 yard|eighteen yard) )?(?:box|area)\b/y, () => 'box'],
  [/(left|right)(?: hand)? (?:post|upright)\b/y, (m) => `${m[1]}-post`],
  [/(near|far|back|front) post\b/y, (m) => ({ near: 'near-post', front: 'near-post' }[m[1]] || 'far-post')],
  [/(left|right)(?: hand)? corner(?: flag)?\b/y, (m) => `${m[1]}-corner`],
  [/corner(?: flag)?\b/y, () => 'left-corner'],
  [/(left|right)(?: hand)? (?:wing|flank|side|touchline|sideline)\b/y, (m) => `${m[1]}-wing`],
  [/(?:the )?wing\b|(?:the )?(?:touchline|sideline)\b/y, () => 'left-wing'],
  [/(?:half ?way(?: line)?|half line)\b/y, () => 'halfway'],
  [/(?:centre|middle)(?: (?:circle|spot|of the (?:pitch|park|field)))?\b/y, () => 'centre'],
  [/(?:keeper|goalpost guy)s?\b/y, () => 'keeper'],
  [/(?:nova|(?:your |my |our |the )?team ?mate|your mate|your partner|the other robot)s?\b/y, () => 'nova'],
  [/(?:defender|opponent|marker|your man|the red (?:man|guy|player)|the other (?:man|guy|player|team))s?\b/y, () => 'defender'],
  [/(?:goal ?mouth|goal ?line|goal|net)\b/y, () => 'goal'],
  [/(?:foot)?ball\b/y, () => 'ball'],
  [/(?:me|the camera|camera|us|the crowd|the fans)\b/y, () => 'you'],
];
const PEOPLE = ['nova', 'keeper', 'defender'];
const CONE_IDS = ['cone', 'red-cone', 'yellow-cone', 'blue-cone', 'cones'];
const ZONES_FOR_ONE_WORD = { left: 'left-wing', right: 'right-wing' };

/** Reads a noun at `pos` in `s`, or null. */
function nounAt(s, pos) {
  for (const [re, id] of NOUNS) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (m) return { id: id(m), len: m[0].length };
  }
  return null;
}

const PREP = /(up to|over to|across to|back to|away from|next to|on to|in front of|out to|to|towards?|round|around|past|beyond|by|between|through|over|into|onto|at|in|on|near|behind|beside|for|from|against|with)$/;

/** Every known thing named in a piece of text, with the preposition in front of it. */
function thingsIn(args, focus) {
  const found = [];
  for (let i = 0; i < args.length; i++) {
    if (i && args[i - 1] !== ' ') continue;
    let hit = nounAt(args, i);
    if (!hit) {
      const p = /^(it|them|him|her|that|there|this one|that one)\b/.exec(args.slice(i));
      if (p) hit = { id: { pronoun: p[1] }, len: p[0].length };
    }
    if (!hit) continue;
    const before = args.slice(0, i).trimEnd().replace(/ ?\b(?:the|a|an|that|this|their|his|its|your|my)$/, '').trimEnd();
    const prep = PREP.exec(before)?.[1] || '';
    let id = hit.id;
    if (typeof id === 'object') {
      const p = id.pronoun;
      if (p === 'there') id = focus.place || null;
      else if (/^(him|her|them)$/.test(p)) id = focus.person || (/^(past|beyond|round|around|by)$/.test(prep) ? 'defender' : null);
      else id = focus.thing || null;
      if (id) found.push({ id, prep, pronoun: p });
    } else found.push({ id, prep });
    i += hit.len - 1;
  }
  return found;
}

/** What is left of a piece of text once the known things and their prepositions are taken out. */
function withoutThings(args) {
  let out = '';
  for (let i = 0; i < args.length; i++) {
    const hit = (!i || args[i - 1] === ' ') && nounAt(args, i);
    if (hit) i += hit.len - 1;
    else out += args[i];
  }
  return out.replace(/\b(?:to|towards?|round|around|past|through|into|onto|over|by|near|behind|one)\b/g, '').replace(/\s+/g, ' ').trim();
}

/** "to the fridge": a named destination that isn't on this pitch. */
function strangerIn(args) {
  const m = /\b(?:to|towards?|round|around|past|over|into|onto|at|behind|through) (?:the|a|an|that|this|my|your|his) ([a-z]+(?: [a-z]+)?)/.exec(args)
    || /^(?:up |over |back )?to ([a-z]+)$/.exec(args);
  if (!m) return null;
  const w = m[1].split(' ')[0];
  if (/^(?:it|him|her|them|there|that)$/.test(w)) return null;
  if (/^(left|right|side|front|back|top|bottom|bit|little|few|couple|half|full|corner|roof|bar|crossbar|other|last|same|end|air|ground|turn|way|open|empty|legs|space|gap|power|first|second)$/.test(w)) return null;
  return m[1];
}

// ----------------------------------------------------------------------------- reading the small words

const has = (args, re) => re.test(` ${args} `);
const LEFT = / (?:left|anticlockwise|counter ?clockwise) /;
const RIGHT = / (?:right|clockwise) /;
const side = (args) => (has(args, LEFT) ? 'left' : has(args, RIGHT) ? 'right' : null);
const pace = (args) => (has(args, / (?:quickly|fast|run|at pace|full speed|at speed|flat out|sprint|quick) /) ? 'run' : has(args, / (?:slowly|slow|gently|calmly|careful(?:ly)?) /) ? 'walk' : undefined);

function count(args, max = MAX_PACES) {
  const digit = /\b(\d{1,3})\b/.exec(args);
  if (digit) return Math.max(1, Math.min(max, +digit[1]));
  for (const w of args.split(' ')) if (NUMBERS[w]) return Math.min(max, NUMBERS[w]);
  if (/\b(?:a )?couple\b/.test(args)) return 2;
  if (/\b(?:a )?few\b/.test(args)) return 3;
  if (/\b(?:a step|a bit|a little|a touch)\b/.test(args)) return 2;
  return undefined;
}

function direction(args) {
  const back = has(args, / (?:back|backwards?|backward|reverse) /);
  const fwd = has(args, / (?:forwards?|ahead|straight|on|upfield|up the pitch) /);
  const lr = side(args);
  if (lr && back) return `backward-${lr}`;
  if (lr && fwd) return `forward-${lr}`;
  if (lr) return lr;
  if (back) return 'backward';
  return fwd ? 'forward' : null;
}

/** The details of a shot: how hard, how high, how bent and where. */
function shotDetails(verb, args) {
  const t = ` ${verb} ${args} `;
  const out = {};
  if (/ (?:blast|smash|hammer|belt|rocket|thump|wallop|leather|rip|bury|rifle|power|hard|harder|laces|full power|thunder\w*|as hard as you can) /.test(t)) out.power = 'blast';
  else if (/ (?:tap|soft|softly|softer|gently|gentle|poke|nudge|pass it in|side ?foot|easy|roll) /.test(t)) out.power = 'tap';

  if (/ (?:chip|dink|scoop|lob|panenka) /.test(t)) out.loft = 'chip';
  else if (/ (?:loft|lofted|float|floated|in the air|high|higher) /.test(t)) out.loft = 'lofted';
  else if (/ (?:along the ground|on the ground|on the floor|grounded|driven|daisy ?cutter|low|lower) /.test(t)) out.loft = 'ground';

  const bend = / (?:curl|bend|swerve|whip|curve|curler|finesse|wrap) /.test(t);
  if (/ (?:knuckle\w*|no spin|dead ball) /.test(t)) out.style = 'knuckle';
  else if (/ (?:dipper|dip|dipping|top ?spin) /.test(t)) out.style = 'dipper';
  else if (bend) out.style = 'finesse';

  const lr = side(args);
  const top = / (?:top|upper|roof|high|bins|upstairs|crossbar|under the bar) /.test(t);
  const bottom = / (?:bottom|low|lower|along the ground|on the ground|on the floor|downstairs) /.test(t);
  if (/ (?:far post|back post|far corner|open corner|empty corner|away from (?:the )?keeper|other side) /.test(t)) out.target = 'far-post';
  else if (/ (?:near post|front post|near corner|short side) /.test(t)) out.target = 'near-post';
  else if (lr && (top || bottom || / (?:corner|post|side) /.test(t))) out.target = `${top ? 'top' : 'bottom'}-${lr}`;
  else if (lr) out.target = `bottom-${lr}`;
  else if (/ (?:top corner|top bins|bins|upstairs) /.test(t)) out.target = 'top-corner'; // no side given: ECHO picks
  else if (/ (?:roof of the net|roof|under the bar|crossbar|down the middle|straight down the middle) /.test(t)) out.target = 'top-center';
  else if (/ (?:bottom corner|low|lower|along the ground|on the ground|on the floor) /.test(t)) out.target = 'low';

  if (bend) out.curve = out.target?.endsWith('right') ? 'right' : lr || 'left';
  if (/ over (?:the |his |their )?(?:keeper|him|head) /.test(t) || / (?:chip|lob|dink) (?:the )?keeper /.test(t)) { out.over = 'keeper'; out.loft = 'chip'; }
  else if (/ over (?:the |a )?(?:defender|wall|man|marker) /.test(t)) { out.over = 'defender'; out.loft = out.loft || 'lofted'; }
  return out;
}

function shot(verb, args) {
  const d = shotDetails(verb, args);
  const step = { type: 'kick', power: d.power || 'drive', loft: d.loft || 'low', ...(d.style && { style: d.style }), ...(d.curve && { curve: d.curve }), ...(d.over && { over: d.over }) };
  if (d.target) step.target = d.target;
  else if (!step.over) step.smart = true;
  return step;
}

// --------------------------------------------------------------------------------------------- the verbs

const B = '(?:it|the ball|that ball|this|that)';
const re = (src) => new RegExp(`(?:${src})(?= |$)`, 'y');

const destination = (things, { not = [] } = {}) => things.find((t) => t.id && !not.includes(t.id));

function howFor(thing) {
  if (/^(round|around)$/.test(thing.prep)) return 'round';
  if (/^(past|beyond|behind|by)$/.test(thing.prep)) return 'past';
  if (/^(through|between)$/.test(thing.prep) || thing.id === 'cones') return 'through';
  return undefined;
}

// [what it looks like, the steps it makes from the words after it]. Order matters: first match wins.
const VERBS = [
  // Set pieces and phrases that would otherwise be read word by word
  [re('take (?:a|the) (?:penalty|pen|spot kick)|(?:penalty|pen)(?= kick|$)'), (c) => [{ type: 'put', to: 'spot' }, { type: 'move', dir: 'backward', steps: 2 }, shot('shoot', c.args)]],
  [re('take (?:him|them|the defender|your man|the man) on|beat (?:him|your man|the defender|the man|them)'), () => [{ type: 'dribble', to: 'defender', how: 'past' }]],
  [re('one two|give and go|wall pass|1 2'), () => [{ type: 'onetwo' }]],
  [re('nutmeg|megs?|panna|(?:put|play|knock|pass) (?:it|the ball) (?:through|between) (?:his|the|their|her) legs'), () => [{ type: 'nutmeg' }]],
  [re('(?:do |try |hit )?(?:a |an )?(?:bicycle|overhead|scissor|acrobatic)(?: kick)?'), () => [{ type: 'bicycle' }]],
  [re('(?:do |try )?(?:a |the )?(?:rainbow(?: flick)?|sombrero)|flick(?: it)?(?: up)?(?: over)?|lift it over (?:him|the defender)'), () => [{ type: 'flick' }]],
  [re('(?:do |try |throw )?(?:a |the )?(?:feint|shimmy|step ?over|dummy|body swerve)|fake|drop (?:the|your|a) shoulder|sell (?:him|them)'), (c) => [{ type: 'feint', dir: side(c.args) || 'left' }]],
  [re(`(?:do |play )?(?:some )?(?:juggle|keepie up\\w*|keepy up\\w*|kick ups?|keep ups?|keep ${B} up)`), (c) => [{ type: 'juggle', ...(count(c.args) && { count: count(c.args) }) }]],
  [re(`(?:knock|push|kick|play|tap) ${B} (?:past|beyond|by)(?: (?:him|them|the defender|your man))?`), (c) => [{ type: 'knock', ...(count(c.args) && { steps: count(c.args) }) }]],
  [re('(?:kick|knock|push|boot|tip) (?:over|down)|topple'), (c) => topple(c)],
  [re('(?:kick|knock|push|boot|tip) (?:it|that) (?:over|down)(?! the )'), (c) => (CONE_IDS.includes(c.focus.thing) ? [{ type: 'topple', to: c.focus.thing === 'cones' ? 'cone' : c.focus.thing }] : shooting(c))],

  // Nova, spoken to or about
  [re('(?:(?:tell|ask|get|send) )?nova(?: to)?(?: ,)? (?:to )?(?:go|run|get|move|come|head|sprint|make a run|overlap|push up)|(?:make|start) (?:a|the|your) run|run in behind|go long|overlap'), (c) => {
    const to = destination(c.things, { not: ['ball'] });
    return [{ type: 'squad', verb: /overlap/.test(c.verb) ? 'overlap' : 'run', ...(to && to.id !== 'nova' && { to: to.id }) }];
  }],

  // Getting and keeping the ball
  [re(`(?:go (?:and )?)?(?:win|get|take|steal) ${B} (?:back|off (?:him|them|the defender|nova))|(?:go (?:and )?)?(?:get|grab|fetch|collect|pick up|recover|win|steal|chase|hunt|retrieve|regain)(?: down)? ${B}(?: up)?|pick ${B} up|my ball|receive ${B}`), () => [{ type: 'collect' }]],
  [re(`(?:stop|trap|control|settle|kill|cushion|leave) ${B}(?: dead)?|take a touch|trap`), (c) => {
    const at = destination(c.things, { not: ['ball'] });
    return [at ? { type: 'put', to: at.id } : { type: 'trap' }];
  }],
  [re(`(?:shield|protect|hold)(?: up)? ${B}(?: up)?|shield|hold (?:him|them) off|keep possession|hold up(?: play)?`), (c) => [{ type: 'shield', ...(count(c.args) && { secs: count(c.args, 10) }) }]],

  // Passing
  [re(`(?:pass|give|feed|send|slide|slip|roll|square|play|lay|knock|kick|chip|lob|float|loft|curl|tap|hit|return|swing|whip) ${B}?(?: off| back| over| across| out| in)*(?= (?:(?:back )?to|for|into|towards|on to) (?!(?:the )?(?:goal|net|top|bottom|(?:near|far|back|front|left|right) (?:post|corner)|roof|keeper|(?:left|right) hand)))`), (c) => pass(c)],
  [re(`pass(?: ${B})?(?: back| off| on)?|give (?:it|the ball) (?=nova)|give nova (?:it|the ball)|find (?=nova|your|my|the other robot)|lay (?:it|the ball) off|square (?:it|the ball)|play (?:him|her|them|nova) in|feed (?=nova|him|her|them)|through ball`), (c) => pass(c)],
  [re(`cross(?: ${B})?(?: in)?|(?:swing|whip|float) ${B} in`), (c) => pass(c, 'lofted')],

  // Shooting
  [re(`(?:put|place|slot|stick|tuck|pass|stroke|roll|knock|send|guide) ${B}(?= (?:(?:in|into|in to|to|at|inside|past|over|under|beyond|away)\\b)?(?: )?(?:away|home|past the keeper|over the keeper|(?:the |his |their )?(?:goal|net|back of|roof|top|bottom|near|far|keeper|crossbar|(?:left|right)(?: hand)? (?:corner|post|side))))`), (c) => shooting(c)],
  [re('(?:take|have) (?:a|the|your) (?:shot|crack|go|pop)|have a go|go for goal|have a crack|hit the target'), (c) => shooting(c)],
  [re(`(?:shoot|strike|kick|finish|score|volley|fire|drill|rifle|launch|boot|thump|wallop|smash|blast|belt|hammer|rocket|bury|rip|leather|curl|bend|swerve|whip|chip|dink|lob|scoop|loft|knuckle ?ball|poke|slot|tap|hit|drive|dipper)(?: ${B}| one| a goal)?(?: (?:in|home|away))?`), (c) => shooting(c)],

  // Putting the ball somewhere, taking it somewhere
  [re(`(?:put|place|set|spot|leave|drop) ${B}(?: down)?`), (c) => {
    const at = destination(c.things, { not: ['ball'] });
    if (at) return [{ type: 'put', to: at.id }];
    return has(c.args, / (?:in|away|home) /) ? shooting(c) : null;
  }],
  [re(`(?:dribble|carry|bring|walk|run|move|push|drive|take|advance)(?: (?:with )?${B})(?: with (?:it|you))?|dribble|carry|advance|weave|slalom|zig ?zag|drive(?= (?:at|to|into|forward|on))|run at(?= (?:him|them|the defender|goal|the goal))|take on(?= the)`), (c) => dribble(c)],

  // Moving about
  [re('stay (?:close|near|next|with)'), (c) => going(c)],
  [re('look|face|watch|point|turn(?= (?:to|towards|to face|and face|back to) (?:the |a |your |my )?(?!left|right))'), (c) => {
    const at = destination(c.things);
    if (at) return [{ type: 'face', to: at.id }];
    return side(c.args) ? [{ type: 'turn', dir: side(c.args) }] : has(c.args, / (?:back|behind|around|round) /) ? [{ type: 'turn', dir: 'around' }] : null;
  }],
  [re('(?:do |give us )?(?:a |an )?(?:turn|rotate|spin|pivot|swivel|twirl|180|360)'), (c) => turn(c)],
  [re('(?:do |take )?(?:a |an )?(?:jump|hop|leap|skip over)(?: up)?'), (c) => {
    const over = c.things.find((t) => [...CONE_IDS, 'ball'].includes(t.id));
    return [{ type: 'jump', ...(over && { over: over.id }) }];
  }],
  [re('(?:give (?:a|us a|me a|him a|nova a|the keeper a) )?wave|say (?:hello|hi|hey)|greet|salute'), (c) => {
    const at = c.verb.includes('nova') ? { id: 'nova' } : c.verb.includes('keeper') ? { id: 'keeper' } : destination(c.things, { not: ['ball'] });
    return [{ type: 'wave', ...(at && { to: at.id }) }];
  }],
  [re('(?:do |have |bust )?(?:a |the |your )?(?:little |victory |goal )?(?:dance|boogie|groove|celebrate|celebration|move(?= to the music))'), () => [{ type: 'dance' }]],
  [re('wait|pause|hold on|hang on|hold it|stand still|stay(?: there| here| put)?|stand there|count to'), (c) => {
    const f = c.things.find((t) => [...PEOPLE, 'ball'].includes(t.id));
    const secs = count(c.args, 15);
    return [{ type: 'wait', ...(f && { for: f.id }), ...(secs && !f && { secs }) }];
  }],
  [re('go home|reset|start (?:again|over)|restart|recentre|kick off|back to (?:the )?(?:start|beginning|kick ?off)'), () => [{ type: 'reset' }]],
  [re('(?:go |run |move |be )?(?:faster|quicker)|speed (?:it )?up|hurry(?: up)?|step on it'), () => [{ type: 'speed', level: 'faster' }]],
  [re('(?:go |run |move )?slower|slow (?:it )?down|ease up|take it (?:easy|slow)'), () => [{ type: 'speed', level: 'slower' }]],
  [re('press(?: (?:him|them|up|high|the ball))?|close (?:him|them) down|tackle(?: (?:him|them|the defender))?|hunt (?:him|them) down'), () => [{ type: 'collect', order: 'press' }]],
  [re('screen|cover(?: back)?|get goal ?side|goal ?side|protect (?=the goal|our goal|goal)|defend'), () => [{ type: 'order', order: 'screen' }]],
  [re('support|show for it|give an option|come short|offer (?:an|yourself)'), () => [{ type: 'order', order: 'support' }]],
  [re('(?:walk|run|jog|sprint|go|move|head|step|stroll|march|dash|race|get|make your way|come|return|proceed|travel|approach|stand|circle|back (?:up|off)|reverse|retreat|charge|creep|sneak|make a dash)(?: (?:up|over|back|across|on|along|out|down|yourself|now))*'), (c) => going(c)],
];

function topple(c) {
  const at = destination(c.things, { not: ['ball'] });
  if (at && !CONE_IDS.includes(at.id)) return null;
  return [{ type: 'topple', to: at?.id === 'cones' ? 'cone' : at?.id || 'cone' }];
}

function pass(c, loft) {
  const to = destination(c.things, { not: ['ball', 'goal'] });
  if (!to && strangerIn(c.args) && !/\b(?:him|her|them)\b/.test(c.args)) return { stranger: strangerIn(c.args) };
  const high = loft || (/\b(?:chip|lob|float|loft|swing|whip|cross)\b/.test(c.verb) || /\b(?:high|in the air|over)\b/.test(c.args) ? 'lofted' : undefined);
  const id = to && to.id !== 'defender' && to.id !== 'keeper' ? to.id : 'nova';
  return [{ type: 'pass', to: id, ...(high && { loft: high }) }];
}

function shooting(c) {
  const cone = c.things.find((t) => CONE_IDS.includes(t.id));
  const things = c.things.filter((t) => !t.pronoun);
  if (cone) {
    const direct = !/ (?:it|the ball) /.test(` ${c.verb} `) && !cone.prep; // "kick the red cone", not "kick it at the red cone"
    if (cone.prep !== 'round' && cone.prep !== 'around' && cone.prep !== 'past') return direct && !/^(?:hit|shoot)/.test(c.verb) ? [{ type: 'topple', to: cone.id }] : [{ ...shot(c.verb, ''), smart: undefined, at: cone.id }];
  }
  // "kick it" straight after going up to a cone, with no ball in the plan so far, means the cone
  if (/^(?:kick|boot|smash|hit|blast) it$/.test(c.verb) && !c.args && CONE_IDS.includes(c.focus.thing) && !c.ballSoFar) return [{ type: 'topple', to: c.focus.thing }];
  if (things.some((t) => t.id === 'nova' && /^(to|for|at|towards?)$/.test(t.prep))) return pass(c);
  const place = things.find((t) => ['box', 'spot', 'edge', 'centre', 'halfway', 'left-wing', 'right-wing', 'own-goal', 'own-box'].includes(t.id) && /^(to|into|onto|towards?)$/.test(t.prep));
  if (place) return [{ type: 'pass', to: place.id }];
  if (things.some((t) => t.id === 'keeper' && /^(at|to|towards?)$/.test(t.prep))) return [{ ...shot(c.verb, ''), smart: undefined, at: 'keeper' }];
  return [shot(c.verb, c.args)];
}

function dribble(c) {
  const to = destination(c.things, { not: ['ball'] });
  if (to) return [{ type: 'dribble', to: to.id, ...(howFor(to) && { how: howFor(to) }), ...(pace(c.args) && { pace: pace(c.args) }) }];
  if (/^(?:weave|slalom|zig ?zag)/.test(c.verb)) return [{ type: 'dribble', to: 'cones', how: 'through' }];
  if (/ (?:past|round|around) (?:him|them|everyone|two|the lot) /.test(` ${c.args} `)) return [{ type: 'dribble', to: 'defender', how: 'past' }];
  const bare = / to (?:the |your )?(left|right) /.exec(` ${c.args} `);
  if (bare) return [{ type: 'dribble', to: ZONES_FOR_ONE_WORD[bare[1]] }];
  if (strangerIn(c.args)) return { stranger: strangerIn(c.args) };
  return [{ type: 'dribble', dir: direction(c.args) || (/back/.test(c.verb) ? 'backward' : 'forward'), ...(count(c.args) && { steps: count(c.args) }), ...(pace(c.args) && { pace: pace(c.args) }) }];
}

function turn(c) {
  const at = destination(c.things, { not: ['ball'] }) || c.things[0];
  if (at && /^(to|towards?|at)$/.test(at.prep)) return [{ type: 'face', to: at.id }];
  const deg = /\b(\d{2,3})\b/.exec(`${c.verb} ${c.args}`);
  const lr = side(c.args);
  if (/ (?:around|round|back|about|behind|180|half) /.test(` ${c.verb} ${c.args} `) && !lr) return [{ type: 'turn', dir: 'around' }];
  if (!lr && /spin|twirl|360/.test(c.verb)) return [{ type: 'turn', dir: 'left', degrees: 360 }];
  return [{ type: 'turn', dir: lr || 'around', ...(deg && { degrees: +deg[1] }) }];
}

function going(c) {
  const fast = /\b(?:run|sprint|dash|race|charge|jog)\b/.test(c.verb) ? 'run' : pace(c.args);
  const speed = fast ? { pace: fast } : {};
  const to = destination(c.things);
  const back = /\bback\b|reverse|retreat/.test(c.verb);
  if (/^come/.test(c.verb) && (!to || to.id === 'you')) return [{ type: 'go', to: 'you', ...speed }];
  if (to) {
    if (/^(over)$/.test(to.prep) && [...CONE_IDS, 'ball'].includes(to.id)) return [{ type: 'jump', over: to.id }];
    if (to.prep === 'away from' || to.prep === 'from' || /off$/.test(c.verb)) return [{ type: 'move', dir: 'backward', steps: count(c.args) || 3, ...speed }];
    const withBall = / with (?:it|the ball) /.test(` ${c.args} `);
    if (to.id === 'ball' && withBall) {
      const where = destination(c.things, { not: ['ball'] });
      return [{ type: 'dribble', ...(where ? { to: where.id } : { dir: direction(c.args) || 'forward' }), ...speed }];
    }
    const how = /^circle/.test(c.verb) ? 'round' : howFor(to);
    return [{ type: withBall ? 'dribble' : 'go', to: to.id, ...(how && { how }), ...speed }];
  }
  if (/ with (?:it|the ball) /.test(` ${c.args} `)) return [{ type: 'dribble', dir: direction(c.args) || 'forward', ...speed }];
  const bare = / to (?:the |your )?(left|right) /.exec(` ${c.args} `);
  if (bare && !count(c.args)) return [{ type: 'move', dir: bare[1], ...speed }];
  if (strangerIn(`${/ (?:up|over|back)$/.test(c.verb) ? '' : ''}${c.args}`)) return { stranger: strangerIn(c.args) };
  if (/^(?:get|stand|make your way|circle|return)/.test(c.verb) && !direction(c.args)) return null;
  const n = count(c.args);
  return [{ type: 'move', dir: direction(c.args) || (back ? 'backward' : 'forward'), ...(n && { steps: n }), ...speed }];
}

// ------------------------------------------------------------------------------------ reading a sentence

const JOIN = /(?:, )?(?:and then|then|after that|after which|afterwards?|followed by|next(?! to)|finally|lastly|before you|before|at the end|from there|once (?:youre|you are|you get|you have|youve got|hes|its) [a-z ]*?(?:there|it|ball|him|done|over)|when (?:youre|you are|you get|hes) [a-z ]*?(?:there|it|ball|him|done|over)|first(?! (?:cone|time|touch))|to (?:start|begin|finish)(?: with)?|,)(?= |$)/y;
const NOT = /(?:dont|do not|never|without|no need to|not)(?: (?:you|ever|even|actually|bother))*(?= )/y;
// A verb can't start straight after these: "the run", "a pass", "3 steps", "to the left turn"
const NOT_A_VERB_AFTER = /(?:^| )(?:the|a|an|my|your|his|her|that|this|one|good|great|nice|of|with|first|second|quick|little|for)$/;
const EMPTY = /^(?:(?:the|a|an|it|and|to|up|there|here|now|also|you|do|be|go|that|this|at|in|on|of|is|with|good|great|nice|well|quick|quickly|slowly|time|first|again|yeah|yes|no|not|move|over|out|down|back|really|very|some|all|then|like|,) ?)*$/;

function matchAt(s, pos, regex) {
  regex.lastIndex = pos;
  return regex.exec(s);
}

function verbAt(s, pos) {
  for (const [regex, make] of VERBS) {
    const m = matchAt(s, pos, regex);
    if (m && m[0]) return { words: m[0], make };
  }
  return null;
}

/** Splits a tidied sentence into clauses: { verb, make, args, not, after } or { loose }. */
function clauses(s) {
  const out = [];
  let cur = null;
  let joined = false;
  const close = () => { if (cur) out.push(cur); cur = null; };
  let pos = 0;
  while (pos < s.length) {
    if (s[pos] === ' ') { pos++; continue; }
    const join = matchAt(s, pos, JOIN);
    if (join) { close(); joined = true; pos += join[0].length; continue; }

    // "to the halfway line and back to the ball": the same verb, a second place
    const second = cur && !cur.loose && /and (?:then )?(?:back |over |on )?to (?:the |a )?/y;
    const again = second && matchAt(s, pos, second);
    if (again && nounAt(s, pos + again[0].length)) { close(); pos += 4; cur = { verb: '', args: '', joined: true, loose: true }; continue; }

    let at = pos;
    let not = false;
    if (s.startsWith('and ', pos)) at = pos + 4;
    for (const w of ['also ', 'then ', 'you ']) if (at > pos && s.startsWith(w, at)) at += w.length;
    const neg = matchAt(s, at, NOT);
    if (neg) { not = true; at += neg[0].length + 1; }
    // "go and shoot", "go shoot": the going is only a manner of speaking
    const lead = /(?:go|come|run|try|start|begin|keep|proceed)(?: and| to| on)? /y;
    const l = matchAt(s, at, lead);
    if (l) {
      const next = verbAt(s, at + l[0].length);
      const whole = verbAt(s, at);
      if (next && !/^(?:up|back|on|over|right|left|to)\b/.test(next.words) && !(whole && whole.words.length > l[0].length)) at += l[0].length;
    }
    // A known thing is taken whole, so "the centre circle" isn't an order to circle
    const noun = cur && at === pos ? nounAt(s, pos) : null;
    if (noun) {
      const words = s.slice(pos, pos + noun.len);
      cur.args = cur.args ? `${cur.args} ${words}` : words;
      pos += noun.len;
      continue;
    }
    const before = cur ? `${cur.verb} ${cur.args}`.trimEnd() : '';
    const v = NOT_A_VERB_AFTER.test(before) && at === pos ? null : verbAt(s, at);
    if (v && !(cur && at === pos && isDetail(cur, v.words, s, at))) {
      close();
      cur = { verb: v.words, make: v.make, args: '', not, joined };
      joined = false;
      pos = at + v.words.length;
      continue;
    }

    const end = s.indexOf(' ', pos) < 0 ? s.length : s.indexOf(' ', pos);
    const word = s.slice(pos, end);
    if (!cur) cur = { verb: '', args: '', joined, loose: true };
    joined = false;
    cur.args = cur.args ? `${cur.args} ${word}` : word;
    pos = end;
  }
  close();
  return out;
}

// Words that are verbs on their own but describe the verb before them: "shoot low and hard", "run back"
function isDetail(cur, words, s, at) {
  const tail = s.slice(0, at).trimEnd();
  if (/^(?:dipper|knuckle ?ball|drive|curl|tap|hit|cover|support|press|screen)$/.test(words) && / (?:it|a|with|in|as)$/.test(` ${cur.args || cur.verb}`)) return true;
  if (/^(?:run|step|turn|pass|jump|touch|spin)$/.test(words) && /\b(?:\d+|one|two|three|four|five|six|a|the)$/.test(tail)) return true;
  if (/^(?:back|reverse)/.test(words)) return true;
  return false;
}

const TIMES = /\b(?:(twice)|(?:(\d+|two|three|four|five|six|seven|eight|nine|ten) times))\b/;

/**
 * Reads a sentence.
 * @returns {{ steps: object[], unknown: string[], gaps: number[], left: string[], ok: boolean }}
 *   steps    the plan
 *   unknown  the parts it couldn't read, in the player's words
 *   gaps     where each of those would have come: before the step with that index
 *   left     what the player said not to do
 *   ok       every part was understood and there is something to do
 */
export function readPlan(text) {
  const s = tidy(text || '');
  const steps = [];
  const unknown = [];
  const gaps = [];
  const lost = (words) => { unknown.push(words); gaps.push(steps.length); };
  const left = [];
  const focus = { thing: null, place: null, person: null };
  let ballSoFar = false;

  const remember = (step) => {
    const id = step.to || step.over || step.at || step.for;
    if (['dribble', 'pass', 'kick', 'put', 'collect', 'juggle', 'trap'].includes(step.type)) ballSoFar = true;
    if (step.type === 'collect') focus.thing = 'ball';
    if (step.type === 'squad') focus.person = 'nova';
    if (!id) return;
    if (id === 'ball') ballSoFar = true;
    if (PEOPLE.includes(id)) focus.person = id;
    if (PEOPLE.includes(id) || CONE_IDS.includes(id) || id === 'ball') focus.thing = id;
    if (['go', 'dribble', 'put'].includes(step.type) && id !== 'ball') focus.place = id;
  };
  const add = (list, said) => {
    for (const raw of list) {
      const step = validStep({ ...raw, text: said });
      if (!step) continue;
      // Orders run on after the plan, so one in the middle becomes the step it amounts to (below)
      if (raw.order && raw.type === 'collect') step.press = true;
      steps.push(step);
      remember(step);
    }
  };

  for (const c of clauses(s)) {
    const said = `${c.verb} ${c.args}`.trim().replace(/ (?:and|,)$/, '');
    const args = c.args.replace(/ ?\band$/, '').trim();
    const things = thingsIn(args, focus);

    if (c.loose) {
      const prev = steps.at(-1);
      if (EMPTY.test(`${args} `)) continue;
      if (/^(?:do it|do that|same|once more|one more time)?(?: ?again)$/.test(args) && prev) { steps.push({ ...prev }); continue; }
      const where = things.find((t) => t.id);
      if (prev?.type === 'kick' && isShotDetail(args)) { Object.assign(prev, clean({ ...prev, ...shotDetails('', args) })); continue; }
      // "to the red cone, then the blue one": the same verb again, somewhere else
      const bare = where && EMPTY.test(`${withoutThings(args)} `);
      if (bare && prev && ['go', 'dribble', 'face', 'wave', 'pass', 'topple'].includes(prev.type) && prev.to) { add([{ ...prev, to: where.id, how: howFor(where) || (prev.how === 'round' ? 'round' : undefined) }], args); continue; }
      const far = /^(\w+) (?:steps?|paces?|yards?|metres?|meters?) (?:to the |to your )?(\w+)$/.exec(args);
      if (far && count(far[1]) && direction(far[2])) { add([{ type: 'move', dir: direction(far[2]), steps: count(far[1]) }], args); continue; }
      if (bare && !prev && /^(?:(?:over |up |on |back )?(?:to )?the |(?:over |up |on |back )?to )/.test(args)) { add([{ type: 'go', to: where.id }], args); continue; }
      if (isShotDetail(args)) { add([shot('shoot', args)], args); continue; }
      lost(args);
      continue;
    }

    if (c.not) { left.push(said); continue; }
    const made = c.make({ verb: c.verb, args, things, focus, ballSoFar });
    if (!made || made.stranger) { lost(said); continue; }
    const times = TIMES.exec(args);
    let n = times ? (times[1] ? 2 : +times[2] || NUMBERS[times[2]]) : 1;
    if (made[0]?.type === 'juggle') n = 1;
    for (let i = 0; i < Math.min(n, MAX_STEPS); i++) add(made, said);
  }

  const plan = settle(steps).slice(0, MAX_STEPS);
  return { steps: plan, unknown, gaps, left, ok: plan.length > 0 && unknown.length === 0 };
}

const DETAIL_WORDS = /^(?:(?:top|bottom|upper|lower|left|right|corner|near|far|post|low|high|hard|harder|soft|softly|softer|gently|side|hand|bins|roof|net|the|of|in|into|to|and|at|it|with|power|curl|chip|bend|chipped|curled|instead|make|that|aim|a|along|on|ground|over|keeper|middle|down|under|bar|go|going|goal|blast|spin|now|away|from) ?)+$/;
const isShotDetail = (args) => DETAIL_WORDS.test(`${args} `) && /\b(?:top|bottom|left|right|corner|post|low|high|hard|harder|soft\w*|curl|chip|bend|bins|roof|blast|over|middle|power)\b/.test(args);

function clean(kick) {
  if (kick.target || kick.over) delete kick.smart;
  if (kick.target === undefined) delete kick.target;
  return validStep(kick);
}

/** Standing orders only make sense at the end; in the middle they become a step that finishes. */
function settle(steps) {
  return steps.map((s, i) => {
    const last = i === steps.length - 1;
    if (s.type === 'collect' && s.press) { const { press, ...rest } = s; return last && steps.length === 1 ? { type: 'order', order: 'press', text: s.text } : rest; }
    if (steps.length === 1 && s.type === 'dribble' && !s.to && /^(?:carry|advance)/.test(s.text || '')) return { type: 'order', order: 'carry', target: s.dir === 'left' || s.dir === 'right' ? s.dir : 'goal', text: s.text };
    if (steps.length === 1 && s.type === 'shield' && /\b(?:up|possession)\b/.test(s.text || '')) return { type: 'order', order: 'hold', text: s.text };
    if (s.type === 'order' && !last) return { type: 'wait', secs: 2, text: s.text };
    return s;
  }).filter((s, i, all) => !(s.type === 'collect' && all[i - 1]?.type === 'collect'));
}

// ------------------------------------------------------------- words that are about the plan, not in it

const CONTROL = [
  ['stop', /^(?:no )?(?:stop|halt|freeze|whoa|woah|abort|cancel|enough|thats enough|never ?mind|cease|cut it out|dont move)(?: (?:it|that|there|now|everything|right there|moving|echo|please|stop))*$/],
  ['pause', /^(?:wait|pause|hold on|hang on|hold it|wait there|stay|stay there|stand still|one second|wait a (?:second|sec|minute|moment))$/],
  ['resume', /^(?:carry on|continue|keep going|go on|resume|unpause|as you were|crack on|go ahead|back to the plan)$/],
  ['skip', /^(?:skip|skip (?:it|that|this|this one|that one|that step)|next|next (?:one|step)|move on|leave it|forget (?:it|that)|miss (?:it|that) out)$/],
  ['again', /^(?:again|try (?:it |that )?again|retry|have another go|another go|one more time|once more|go again|same again|repeat|repeat (?:it|that)|do (?:it|that) again|yes|yeah|yep|sure|run it back)$/],
];

/**
 * Reads what the player said while a plan may be running.
 * @returns {object} one of
 *   { control: 'stop'|'pause'|'resume'|'skip'|'again' }
 *   { amend: {…shot fields} }                          "make it bottom left"
 *   { save: 'name' }                                   "call that blitz"
 *   { steps, unknown, left, ok, append?: true }        a plan, or an addition to one ("then …")
 */
export function read(text) {
  const save = /^\s*(?:call (?:that|it)|save (?:that|it) as|name (?:that|it))\s+(?:the\s+)?([a-z0-9][a-z0-9 _-]*?)[\s.!]*$/i.exec(text || '');
  if (save) return { save: save[1].trim().toLowerCase() };
  const s = tidy(text || '');
  const flat = s.replace(/ ?, ?/g, ' ').trim();
  for (const [control, regex] of CONTROL) if (regex.test(flat)) return { control };

  const change = /^(?:no |actually |wait |sorry )*(?:make (?:it|that) |change (?:it|that) to |go |aim |rather )?(.+?)( instead)?$/.exec(flat);
  const asked = /^(?:no|actually|make (?:it|that)|change|aim|rather)\b|instead$/.test(flat);
  if (change && isShotDetail(change[1]) && (asked || !verbAt(flat, 0))) {
    return { amend: Object.fromEntries(Object.entries(shotDetails('', change[1])).filter(([, v]) => v !== undefined)) };
  }

  if (/^(?:hi|hello|hey|hiya|good (?:morning|evening|afternoon))(?: (?:there|echo|robot))*$/.test(flat)) return { steps: [{ type: 'wave', text: flat }], unknown: [], left: [], ok: true };

  const more = /^(?:and |then |after that |next |also |afterwards )/.test(s) && !/^next to /.test(s);
  return { ...readPlan(s), ...(more && { append: true }) };
}

/** True when the words so far already mean "stop": checked while the player is still talking. */
export function isStop(text) {
  const flat = tidy(text || '').replace(/ ?, ?/g, ' ').trim();
  return CONTROL[0][1].test(flat) || / (?:stop|halt|freeze|whoa)(?: (?:it|now|there|echo))?$/.test(flat) && !/ (?:and|then|to|dont|not) stop$/.test(flat);
}

/** True when the sentence can't be finished yet: it ends on a joining word or a bare "to the". */
export function isUnfinished(text) {
  return /(?:^|[ ,])(?:and|then|to|the|a|an|at|over|into|in|on|with|past|round|around|through|up|my|your|for|of|red|blue|yellow|near|far|top|bottom|penalty|before|after|but|or|it to)[\s,]*$/i.test(text || '');
}

/** True when it ends in a shot or a pass that could still be told where to go. */
export function isOpenEnded(text) {
  const last = readPlan(text || '').steps.at(-1);
  return last?.type === 'kick' ? !last.target && !last.over && !last.at : last?.type === 'pass' && !/\b(?:nova|him|her|them|it)$/i.test(text.trim());
}
