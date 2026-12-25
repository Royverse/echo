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

export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
