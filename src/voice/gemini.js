// Gemini integration with two paths:
//   • Local dev  — if VITE_GEMINI_API_KEY is set (.env.local), call Google directly.
//   • Production — no client key; call the serverless proxy at <base>/api/* (Netlify Functions)
//                  so the key stays server-side.
// The local parser (parser.js) still handles the common cases instantly; this is
// the "smart" fallback for fuzzy, conversational phrasing.

const DEV_KEY = import.meta.env.VITE_GEMINI_API_KEY;
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const NLU_MODEL = 'gemini-2.5-flash';
const TTS_MODEL = 'gemini-2.5-flash-preview-tts';

// We can reach Gemini if we have a dev key (direct) or we're a prod build (proxy).
export const hasApiKey = Boolean(DEV_KEY) || import.meta.env.PROD;

// Dev-direct only; production uses the same prompt in the portfolio's netlify/functions/parse.mjs.
// Keep the two in sync when the intent schema changes.
const SYSTEM_PROMPT = `You are ECHO, a small, cheerful robot footballer in a 3D street-football game. A player talks or types to you in plain English. Turn what they say into an ordered list of actions you can perform, and answer in one short spoken line, in character.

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

// The production endpoint sits under the app's own path (roymootsana.art/echo/api/parse).
const API = `${import.meta.env.BASE_URL}api`;

/** One line describing the match right now, so replies can refer to it. */
function describeState(state) {
  if (!state) return '';
  return `Game state: ${JSON.stringify(state)}`;
}

/**
 * Natural-language fallback parser.
 * @returns {Promise<{commands: object[], responsePhrase: string}>}
 */
export async function parseIntentWithGemini(transcript, state = null) {
  try {
    if (DEV_KEY) {
      const res = await fetch(`${BASE}/${NLU_MODEL}:generateContent?key=${DEV_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: `${describeState(state)}\nPlayer said: ${transcript}` }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error.message);
      const jsonText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
      const parsed = JSON.parse(jsonText);
      return {
        commands: Array.isArray(parsed.commands) ? parsed.commands : [],
        responsePhrase: parsed.responsePhrase || '',
        ok: true,
      };
    }

    // Production: serverless proxy keeps the key server-side.
    const res = await fetch(`${API}/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript, state }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`parse ${res.status}`);
    const data = await res.json();
    return {
      commands: Array.isArray(data.commands) ? data.commands : [],
      responsePhrase: data.responsePhrase || '',
      ok: true,
    };
  } catch (err) {
    console.warn('ECHO could not reach its model:', err.message || err);
    return { commands: [], responsePhrase: '', ok: false };
  }
}

// ---------------------------------------------------------------------------
// Neural TTS
// ---------------------------------------------------------------------------

function pcmToWav(pcmBytes, sampleRate = 24000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const buffer = new ArrayBuffer(44 + pcmBytes.length);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.length, true);
  new Uint8Array(buffer, 44).set(pcmBytes);
  return new Blob([buffer], { type: 'audio/wav' });
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Synthesize speech (dev-direct or via the proxy).
 * @returns {Promise<string|null>} an object URL for a WAV blob, or null on failure.
 */
export async function synthesizeSpeech(text, voiceName = 'Puck') {
  if (!text) return null;

  let audioBase64;
  let mimeType;
  if (DEV_KEY) {
    const res = await fetch(`${BASE}/${TTS_MODEL}:generateContent?key=${DEV_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
        },
      }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    const part = data.candidates?.[0]?.content?.parts?.[0];
    audioBase64 = part?.inlineData?.data;
    mimeType = part?.inlineData?.mimeType;
  } else {
    const res = await fetch(`${API}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice: voiceName }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    audioBase64 = data.audioBase64;
    mimeType = data.mimeType;
  }

  if (!audioBase64) throw new Error('No audio returned');
  const rate = parseInt(mimeType?.match(/rate=(\d+)/)?.[1] ?? '24000', 10);
  const wav = pcmToWav(base64ToBytes(audioBase64), rate);
  return URL.createObjectURL(wav);
}
