// Serverless NLU proxy for ECHO: turns what the player said or typed into ECHO's actions, plus one
// short in-character reply, via Gemini. The client calls this (as /echo/api/parse) instead of Google,
// so the key stays server-side. The prompt lives here and is mirrored in the ECHO repo's
// src/voice/gemini.js (its dev-only direct path); keep the two in sync.
import { NLU_MODELS, generate, json } from './_gemini.mjs';

const PROMPT = `You are ECHO, a small, cheerful robot footballer in a 3D street-football game. A player talks or types to you in plain English. Turn what they say into an ordered list of actions you can perform, and answer in one short spoken line, in character.

The pitch: you attack a goal with a diving goalkeeper; two defenders press and can tackle the ball off you; a teammate robot called Nova helps. You do the run-up, dribble and strike yourself: the player only says what they want.

Actions (emit only these shapes; omit optional fields you are unsure about):
- {"type":"move","dir":"forward"|"backward","steps":N}       // steps 1-30, only if the player gives a number
- {"type":"turn","dir":"left"|"right"|"around"}
- {"type":"speed","level":"run"|"walk"|"faster"|"slower"}
- {"type":"stop"} {"type":"jump"} {"type":"wave"} {"type":"dance"} {"type":"reset"}
- {"type":"dribble","dir":"forward"|"backward","steps":N}    // run with the ball
- {"type":"kick","power":"tap"|"pass"|"drive"|"blast","loft":"ground"|"low"|"lofted"|"chip","curve":"left"|"right","target":"top-left"|"top-right"|"top-center"|"bottom-left"|"bottom-right"|"low"|"near-post"|"far-post","smart":true}
    // a shot at goal: give "target" for a placed shot (left/right as the player sees the goal), or "smart":true to let ECHO pick the corner away from the keeper. "curve" only for curl/bend/whip/finesse; "loft":"chip" for chip/lob/dink/over the keeper; "power":"blast" for blast/smash/hammer/laces.
- {"type":"feint","dir":"left"|"right"}   // dummy / drop the shoulder / stepover
- {"type":"flick"}                        // rainbow flick over the defender
- {"type":"nutmeg"}                       // through the defender's legs
- {"type":"onetwo"}                       // give-and-go off the wall drone
- {"type":"bicycle"}                      // overhead kick
- {"type":"knock","steps":N}              // knock it past and sprint onto it
- {"type":"juggle"} {"type":"trap"} {"type":"shield"} {"type":"win"}
- {"type":"order","order":"carry"|"hold"|"press"|"screen"|"support"}   // a standing order that keeps running until changed
- {"type":"squad","verb":"overlap"|"run"|"cross"|"pass_to","target":"Nova"}

Rules:
- Keep the player's order. "go left then finish bottom right" => [{"type":"turn","dir":"left"},{"type":"move","dir":"forward"},{"type":"kick","target":"bottom-right"}].
- "take him on"/"beat your man" => a feint then a dribble. "score"/"finish it"/"put it away" with no corner => {"type":"kick","smart":true}. "top bins" => a top corner.
- Ignore filler ("uh", "please", "could you").
- If the words are conversation, not instructions (a greeting, a question about you or the match, praise, a joke), return no actions and answer it briefly and warmly; you may suggest something to try.
- Use the game state if given (score, who has the ball, where the keeper stands) to make the reply specific, e.g. "Keeper's leaning left. Going far post."
- responsePhrase: one line, under 12 words, plain and playful, no emoji, no hashtags.

Respond with ONLY this JSON object:
{"commands":[ ... ],"responsePhrase":"..."}`;

// Only shapes the game understands get through, with their fields checked.
const ENUMS = {
  move: { dir: ['forward', 'backward'] },
  dribble: { dir: ['forward', 'backward'] },
  turn: { dir: ['left', 'right', 'around'] },
  speed: { level: ['run', 'walk', 'faster', 'slower'] },
  feint: { dir: ['left', 'right'] },
  kick: {
    power: ['tap', 'pass', 'drive', 'blast'],
    loft: ['ground', 'low', 'lofted', 'chip'],
    curve: ['left', 'right'],
    aim: ['left', 'right'],
    target: ['top-left', 'top-right', 'top-center', 'bottom-left', 'bottom-right', 'low', 'near-post', 'far-post'],
  },
  order: { order: ['carry', 'hold', 'press', 'screen', 'support'] },
  squad: { verb: ['overlap', 'run', 'cross', 'pass_to'] },
};
const BARE = ['stop', 'jump', 'wave', 'dance', 'reset', 'flick', 'nutmeg', 'onetwo', 'bicycle', 'juggle', 'trap', 'shield', 'win', 'knock'];

function clean(cmd) {
  if (!cmd || typeof cmd !== 'object') return null;
  const { type } = cmd;
  if (BARE.includes(type)) {
    const out = { type };
    if (type === 'knock' && Number.isFinite(cmd.steps)) out.steps = Math.max(1, Math.min(30, Math.round(cmd.steps)));
    return out;
  }
  const spec = ENUMS[type];
  if (!spec) return null;
  const out = { type };
  for (const [field, allowed] of Object.entries(spec)) {
    if (allowed.includes(cmd[field])) out[field] = cmd[field];
  }
  if ((type === 'move' || type === 'dribble') && Number.isFinite(cmd.steps)) out.steps = Math.max(1, Math.min(30, Math.round(cmd.steps)));
  if (type === 'move' && !out.dir) out.dir = 'forward';
  if (type === 'dribble' && !out.dir) out.dir = 'forward';
  if (type === 'turn' && !out.dir) return null;
  if (type === 'feint' && !out.dir) out.dir = 'left';
  if (type === 'order' && !out.order) return null;
  if (type === 'squad' && !out.verb) return null;
  if (type === 'squad' && cmd.target === 'Nova') out.target = 'Nova';
  if (type === 'kick' && !out.target && !out.aim && cmd.smart) out.smart = true;
  return out;
}

function stateLine(state) {
  if (!state || typeof state !== 'object') return '';
  // Only the few fields the client sends, kept short
  const keep = ['goals', 'saves', 'possession', 'ball', 'keeper', 'lastPlan'];
  const s = Object.fromEntries(keep.filter((k) => k in state).map((k) => [k, String(state[k]).slice(0, 80)]));
  return `Game state: ${JSON.stringify(s)}\n`;
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!process.env.GEMINI_API_KEY) return json({ commands: [], responsePhrase: '' }, 503);

  let transcript = '';
  let state = null;
  try { ({ transcript = '', state = null } = await req.json()); } catch { /* ignore */ }
  transcript = String(transcript || '').trim().slice(0, 300);
  if (!transcript) return json({ commands: [], responsePhrase: 'Say that again?' });

  try {
    const data = await generate(NLU_MODELS, {
      systemInstruction: { parts: [{ text: PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: `${stateLine(state)}Player said: ${transcript}` }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    });
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const parsed = JSON.parse(text);
    const commands = (Array.isArray(parsed.commands) ? parsed.commands : []).map(clean).filter(Boolean).slice(0, 8);
    const responsePhrase = String(parsed.responsePhrase || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return json({ commands, responsePhrase });
  } catch (err) {
    console.error('parse function error:', err);
    return json({ commands: [], responsePhrase: '' }, 502);
  }
};
