// Serverless TTS proxy: returns Gemini neural audio (base64 PCM) for the client
// to wrap into a WAV. Key stays server-side.
import { TTS_MODELS, generate, json } from './_gemini.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  if (!process.env.GEMINI_API_KEY) return json({ error: 'Server is missing its API key.' }, 500);

  let text = '';
  let voice = 'Puck';
  try { ({ text, voice = 'Puck' } = await req.json()); } catch { /* ignore */ }
  if (!text || !text.trim()) return json({ error: 'No text' }, 400);

  try {
    // The TTS models need to be told to read the line aloud; given a bare phrase like "Hello there"
    // they try to reply to it in text and refuse.
    const data = await generate(TTS_MODELS, {
      contents: [{ parts: [{ text: `Say this line in a quick, upbeat, playful robot voice: ${text.trim().slice(0, 400)}` }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    });

    const part = data.candidates?.[0]?.content?.parts?.[0];
    const audioBase64 = part?.inlineData?.data;
    if (!audioBase64) throw new Error('No audio returned');
    const mimeType = part.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000';
    return json({ audioBase64, mimeType });
  } catch (err) {
    console.error('tts function error:', err);
    return json({ error: String(err.message || err) }, 502);
  }
};
