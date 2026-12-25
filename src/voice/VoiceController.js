// Ears and voice: speech recognition and the microphone level, and ECHO's replies out loud. It turns
// sound into sentences and sentences into sound; what they mean is the Director's business. The
// microphone is only opened when the player asks, and let go when they stop or go quiet.
import { Utterance } from './Utterance.js';
import { isStop, read } from '../plan/grammar.js';

const GO_QUIET = 30000;  // close the microphone after this long with nothing said
const WHY = {
  'not-allowed': ['blocked', 'I can\'t hear you: the microphone is blocked. Typing works just as well.'],
  'service-not-allowed': ['blocked', 'I can\'t hear you: the microphone is blocked. Typing works just as well.'],
  'audio-capture': ['off', 'I can\'t find a microphone. Type to me instead.'],
  network: ['off', 'Speech needs a connection and I can\'t reach it. Type to me instead.'],
  'language-not-supported': ['off', 'This browser can\'t listen in English. Type to me instead.'],
};
const words = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean);

export class VoiceController {
  /** @param cb { onHear(text), onTake(text, better), onStop(), onState(state, message), onLevel(0-1), onSpeaking(bool) } */
  constructor(cb = {}) {
    this.cb = cb;
    this.state = 'off';          // off | listening | blocked
    this.wanted = false;         // the player wants it on; sessions end by themselves and are restarted
    this.spoken = false;         // replies out loud
    this.talking = null;         // the line being spoken
    this.talkedAt = -1e9;
    this.utterance = new Utterance({ onHear: cb.onHear, onTake: cb.onTake, onStop: cb.onStop });
    // Android lets one thing at a time use the microphone, so there the level meter stays off and
    // recognition works sentence by sentence (its continuous mode repeats itself)
    this.android = /android/i.test(navigator.userAgent);

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.isSupported = Boolean(SR);
    if (SR) this._listenWith(new SR());
    this.synth = window.speechSynthesis;
  }

  _listenWith(rec) {
    this.rec = rec;
    rec.continuous = !this.android;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.lang = 'en-GB';
    rec.onstart = () => { this.began = performance.now(); this._to('listening'); };
    rec.onresult = (e) => this._result(e);
    rec.onerror = (e) => {
      const why = WHY[e.error];
      if (!why) return; // 'no-speech' and 'aborted' are nothing to report
      this.wanted = false;
      this._release();
      this._to(...why);
    };
    rec.onend = () => {
      this.active = false;
      if (!this.wanted) { this.utterance.finish(); if (this.state === 'listening') this._to('off'); return; }
      // A session that ends at once, again and again, isn't going to work
      this.quick = performance.now() - this.began < 400 ? (this.quick || 0) + 1 : 0;
      if (this.quick > 4) { this.wanted = false; this._release(); this._to('off', 'Listening keeps cutting out. Type to me instead.'); return; }
      setTimeout(() => this.wanted && this._begin(), this.quick * 150);
    };
  }

  _begin() {
    if (this.active) return;
    try { this.rec.start(); this.active = true; } catch { /* it was already starting */ }
  }

  _to(state, message = '') {
    if (state === this.state && !message) return;
    this.state = state;
    this.cb.onState?.(state, message);
  }

  start() {
    if (!this.isSupported) return;
    this.wanted = true;
    this.quick = 0;
    this.heardAt = performance.now();
    this._begin();
    if (!this.android) this._meter();
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const now = performance.now();
      this.utterance.tick(now);
      if (now - this.heardAt > GO_QUIET) this.stop();
    }, 80);
  }

  stop() {
    this.wanted = false;
    if (this.active) { try { this.rec.stop(); } catch { /* already stopped */ } } // its last result still arrives
    this._release();
    this._to('off');
  }

  _result(e) {
    const now = performance.now();
    this.heardAt = now;
    let guess = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      // Android marks running guesses as final with no confidence
      if (r.isFinal && !(this.android && r[0].confidence === 0)) {
        const text = this._best(r);
        if (!this._isEcho(text)) this.utterance.hear(text, true, now);
        guess = '';
      } else guess += r[0].transcript;
    }
    if (guess && !this._isEcho(guess)) this.utterance.hear(guess, false, now);
  }

  /** Of the versions the browser offers, the first one that makes a complete plan; else its favourite. */
  _best(r) {
    for (let i = 0; i < r.length; i++) {
      const p = read(r[i].transcript);
      if (p.ok || p.control || p.amend) return r[i].transcript;
    }
    return r[0].transcript;
  }

  /** ECHO hearing himself. Anything else said over him cuts him off. */
  _isEcho(text) {
    const recent = this.talking || (performance.now() - this.talkedAt < 1200 && this.line);
    if (!recent || isStop(text)) { this.hush(); return false; }
    const mine = new Set(words(recent));
    const heard = words(text);
    if (heard.filter((w) => mine.has(w)).length / Math.max(1, heard.length) > 0.6) return true;
    this.hush();
    return false;
  }

  // ------------------------------------------------------------------------------------------- level

  async _meter() {
    if (this.stream || this.opening) return;
    this.opening = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!this.wanted) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const an = this.ctx.createAnalyser();
      an.fftSize = 256;
      this.ctx.createMediaStreamSource(stream).connect(an);
      const data = new Uint8Array(an.frequencyBinCount);
      let level = 0;
      const poll = () => {
        if (!this.stream) return;
        an.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        const now = Math.min(1, Math.sqrt(sum / data.length) * 5);
        level += (now - level) * (now > level ? 0.5 : 0.12); // quick up, slow down
        this.cb.onLevel?.(level);
        requestAnimationFrame(poll);
      };
      poll();
    } catch { /* recognition reports a blocked microphone itself */ } finally { this.opening = false; }
  }

  _release() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = this.ctx = null;
    this.cb.onLevel?.(0);
  }

  // ------------------------------------------------------------------------------------------- voice

  setSpoken(on) {
    this.spoken = on;
    if (!on) this.hush();
  }

  /** Say a line out loud. `soft` lines give way to one already being said. */
  speak(line, { soft = false } = {}) {
    if (!this.spoken || !this.synth || (soft && this.talking)) return;
    this.hush();
    const u = new SpeechSynthesisUtterance(line);
    u.voice = this._voice();
    u.rate = 1.08;
    u.pitch = 1.25; // small robot
    u.onend = u.onerror = () => { if (this.talking === line) this._quiet(); };
    this.talking = this.line = line;
    this.cb.onSpeaking?.(true);
    this.synth.speak(u);
  }

  hush() {
    if (!this.talking) return;
    this.synth.cancel();
    this._quiet();
  }

  _quiet() {
    this.talking = null;
    this.talkedAt = performance.now();
    this.cb.onSpeaking?.(false);
  }

  /** One voice, the same one each time: a natural English one if the device has it. */
  _voice() {
    if (this.chosen) return this.chosen;
    const all = this.synth.getVoices().filter((v) => /^en/i.test(v.lang));
    const score = (v) => (/natural|neural|premium|enhanced/i.test(v.name) ? 4 : 0) + (/google|siri|samantha|daniel/i.test(v.name) ? 2 : 0) + (/GB/i.test(v.lang) ? 1 : 0);
    this.chosen = all.sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))[0] || null;
    return this.chosen;
  }
}
