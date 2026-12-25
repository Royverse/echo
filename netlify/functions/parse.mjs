// Serverless language model for ECHO: turns a sentence its local grammar couldn't read into the same
// kind of plan steps, plus one short reply in character, via Gemini. The client calls this (as
// /echo/api/parse) instead of Google, so the key stays server-side. What the model is told and how its
// answer is checked both come from _plan.mjs, which is copied from the ECHO repo's src/plan/schema.js.
import { NLU_MODELS, generate, json } from './_gemini.mjs';
import { PROMPT, validSteps } from './_plan.mjs';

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
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    });
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const parsed = JSON.parse(text);
    const commands = validSteps(parsed.commands);
    const responsePhrase = String(parsed.responsePhrase || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return json({ commands, responsePhrase });
  } catch (err) {
    console.error('parse function error:', err);
    return json({ commands: [], responsePhrase: '' }, 502);
  }
};
