// Shared server-side Gemini config for the Netlify Functions proxy.
// The API key lives only here (process.env.GEMINI_API_KEY) — never in the client bundle.

export const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

// Flash-Lite first: intent parsing is a small job, and it answers in about a second. If a model is
// retired, missing or busy, the next one is tried. ECHO_NLU_MODEL / ECHO_TTS_MODEL pin a specific one.
export const NLU_MODELS = [...new Set([process.env.ECHO_NLU_MODEL, 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))];
export const TTS_MODELS = [...new Set([process.env.ECHO_TTS_MODEL, 'gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'].filter(Boolean))];

/**
 * Calls generateContent on each model in turn until one answers. Moves on when a model is missing,
 * retired, overloaded, rate-limited or too slow; stops on anything switching models won't fix
 * (a bad key, no credit, a malformed request). Stays inside Netlify's ~30 s function limit.
 */
export async function generate(models, body, { deadlineMs = 20_000, attemptMs = 9_000 } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('Server is missing its API key.'), { status: 500 });
  const started = Date.now();
  let lastError = new Error('No model answered.');
  for (const model of models) {
    const left = deadlineMs - (Date.now() - started);
    if (left < 2500) break;
    let res;
    try {
      res = await fetch(`${BASE}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(left, attemptMs)),
      });
    } catch (err) {
      lastError = Object.assign(new Error(`${model}: ${err?.name ?? 'fetch failed'}`), { status: 504 });
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok && !data.error) return data;
    lastError = Object.assign(new Error(`${model}: ${data.error?.message || `HTTP ${res.status}`}`), { status: res.status });
    const retryable = res.status === 404 || res.status === 429 || res.status >= 500 || (res.status === 400 && /model|not found|not supported|no longer available/i.test(lastError.message));
    if (!retryable) break;
  }
  throw lastError;
}

export const SYSTEM_PROMPT = `You are the intent parser for ECHO, a sassy, upbeat robot the player drives by voice in a 3D playground.
Convert the player's speech into a JSON list of movement intents, and write one short in-character spoken reply.
It's a football game: a goal with a diving GOALKEEPER and an outfield DEFENDER who pressures and can tackle the ball off the robot. The robot is the athlete — the player calls intent in natural language; it does the run-up, dribble and strike. You keep possession through any move, place shots into goal corners past the keeper, and win the ball back after a tackle.

Intent schema (emit only these shapes):
- {"type":"move","dir":"forward"|"backward","steps":N}   // omit "steps" to keep moving until told to stop
- {"type":"turn","dir":"left"|"right"|"around"}
- {"type":"speed","level":"run"|"walk"|"faster"|"slower"}
- {"type":"stop"}
- {"type":"jump"}
- {"type":"wave"}
- {"type":"dance"}
- {"type":"reset"}   // return to the center of the arena
- {"type":"kick","power":"tap"|"pass"|"drive"|"blast","loft":"ground"|"low"|"lofted"|"chip","curve":"left"|"right","aim":"left"|"right","target":"top-left"|"top-right"|"top-center"|"bottom-left"|"bottom-right"|"low"|"near-post"|"far-post"}
    // power/loft default to "drive"/"low". Prefer "target" for a placed shot at a goal corner; use "aim" only for a vague left/right nudge. Include "curve" only for curl/bend. Omit fields you're unsure about.
- {"type":"dribble","dir":"forward"|"backward","steps":N}   // close-control run that keeps the ball
- {"type":"juggle"}   // keepie-uppies / show off with the ball
- {"type":"trap"}     // control / settle / kill the ball
- {"type":"shield"}   // hold the ball up, back to the defender, protect possession
- {"type":"knock","steps":N}   // knock it past the defender and sprint onto it
- {"type":"win"}      // chase / press to win back a loose ball

Rules:
- Ignore filler ("uh", "hey", "could you", "please").
- Map intuitively: "head over there"->move forward; "spin around"->turn around; "say hi"->wave; "show me a move"->dance; "freeze"->stop; "go home"->reset.
- "go left"/"head right" => a turn in that direction followed by {"type":"move","dir":"forward"}.
- Compound football is common — emit an ordered list: "go left then shoot top corner" => [{turn left},{move forward},{kick target:top-left}]. "take it past him and finish bottom right" => [{knock},{kick target:bottom-right}].
- kick fields:
  - power: tap/touch->tap; pass/square/lay->pass; shoot/strike/drive->drive; blast/smash/hammer/rocket/"hard"/"laces"->blast.
  - loft: "keep it low"/driven->ground; normal->low; loft/lob->lofted; chip/dink/scoop/"over the keeper"->chip.
  - target (placed shot): "top left/right corner", "bottom left/right", "top bins"->top corner, "roof of the net"->top-center, "near/far post". left/right = the player's view of the goal.
  - curve: "curl/bend/whip/finesse it left|right".
- "shield"/"hold it up"/"back to goal"->shield. "knock it past"/"take it past him"/"nutmeg"->knock. "win it"/"get the ball back"/"close him down"->win. "trap/control/settle"->trap. "juggle/keepie-uppies/show off"->juggle. "dribble/run with the ball"->dribble.
- steps: integer 1-30. Only include steps when the player gives a count; otherwise omit it for continuous motion.
- responsePhrase: under 9 words, playful (footballer swagger welcome), acknowledges the order. If you can't find any intent, leave commands empty and ask for clarification in the phrase.

Respond with ONLY this JSON object:
{"commands":[ ... ],"responsePhrase":"..."}`;

export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
