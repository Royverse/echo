// The language model, for sentences the local grammar can't read. Two paths, one contract:
//   • Production: the serverless function at <base>/api/parse, so the key stays on the server
//   • Local dev:  Google directly when VITE_GEMINI_API_KEY is set in .env.development.local
// Either way the answer is cut down to steps ECHO knows (src/plan/schema.js) before it is used, and a
// good answer is remembered, so the same sentence gives the same plan.
import { PROMPT, validSteps } from '../plan/schema.js';

const DEV_KEY = import.meta.env.VITE_GEMINI_API_KEY;
const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent';
const API = `${import.meta.env.BASE_URL}api`; // roymootsana.art/echo/api
const TIMEOUT = 9000;
const REST = 60000;          // after a failure, don't make the player wait for another one for this long

const known = new Map();     // sentence → answer
let restUntil = 0;

export const modelReady = () => (Boolean(DEV_KEY) || import.meta.env.PROD) && Date.now() > restUntil;

/**
 * @returns {Promise<{ steps: object[], reply: string } | null>} null when the model can't be reached
 */
export async function askModel(text, state) {
  const key = text.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  if (known.has(key)) return structuredClone(known.get(key));
  try {
    const raw = DEV_KEY ? await direct(text, state) : await post(`${API}/parse`, { transcript: text, state });
    const answer = {
      steps: validSteps(raw.commands).map((s) => ({ ...s, text })),
      reply: typeof raw.responsePhrase === 'string' ? raw.responsePhrase.trim().slice(0, 120) : '',
    };
    if (answer.steps.length) known.set(key, structuredClone(answer));
    return answer;
  } catch (err) {
    console.warn('ECHO could not reach its model:', err.message || err);
    restUntil = Date.now() + REST;
    return null;
  }
}

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function direct(text, state) {
  const data = await post(`${GOOGLE}?key=${DEV_KEY}`, {
    systemInstruction: { parts: [{ text: PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: `Game state: ${JSON.stringify(state)}\nPlayer said: ${text}` }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0 },
  });
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}');
}
