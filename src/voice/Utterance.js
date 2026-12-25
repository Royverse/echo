// Turns the browser's stream of guesses into sentences at the right moment.
//
// Speech recognition sends a guess that keeps changing, then a final version up to a second after
// the player stops. Waiting for that makes ECHO feel slow; acting on every guess makes him jump the
// gun. So: a sentence that has stopped changing and could be complete is taken early, and if more
// words arrive it is handed over again as a better version of the same sentence. "Stop" never waits.
//
// No timers and no browser APIs: it is told the time, so it can be tested.
import { isStop, isUnfinished, isOpenEnded } from '../plan/grammar.js';

const SETTLE = 650;     // ms without a change before a complete-looking sentence is taken
const SETTLE_SHOT = 1400; // … and longer when it ends in a shot with no corner yet, which can't be taken back
const HANG_ON = 1800;   // ms to wait for the rest of a sentence that ended on "then" or "to the"

export class Utterance {
  /**
   * @param {{ onHear: (text: string) => void, onTake: (text: string, better: boolean) => void, onStop: () => void }} on
   *   better: this is another version of the sentence taken a moment ago
   */
  constructor(on) {
    this.on = on;
    this.reset();
  }

  reset() {
    this.carried = '';    // the first part of a sentence that was cut in two
    this.text = '';
    this.taken = '';      // what has already been handed over from this utterance
    this.stopped = false; // "stop" was in it: ignore the rest
    this.changed = 0;
    this.last = { text: '', at: -1e9 };
  }

  hear(raw, final, now) {
    const said = raw.trim();
    if (!said) return;
    // Some phones deliver the same final twice
    if (final && said === this.last.text && now - this.last.at < 1200) return;
    const text = this.carried ? `${this.carried} ${said}` : said;

    if (!this.stopped && isStop(text)) {
      this.stopped = true;
      this.on.onStop();
    }
    if (text !== this.text) { this.text = text; this.changed = now; }
    if (!this.stopped) this.on.onHear(text);

    if (final) {
      this.last = { text: said, at: now };
      if (this.stopped) return this._end();
      if (isUnfinished(text) && !this.carried) { this.carried = text; this.changed = now; return; }
      this._take();
      this._end();
    }
  }

  /** Call often. */
  tick(now) {
    if (!this.text || this.stopped) return;
    const quiet = now - this.changed;
    if (this.carried === this.text) { // the sentence broke off: give the rest a chance to arrive
      if (quiet > HANG_ON) { this._take(); this._end(); }
    } else if (quiet > SETTLE && !isUnfinished(this.text) && (quiet > SETTLE_SHOT || !isOpenEnded(this.text))) this._take();
  }

  /** The player let go of the button: whatever is there is the sentence. */
  finish() {
    if (this.text && !this.stopped) this._take();
    this._end();
  }

  _take() {
    if (this.text === this.taken) return;
    const better = Boolean(this.taken);
    this.taken = this.text;
    this.on.onTake(this.text, better);
  }

  _end() {
    this.carried = '';
    this.text = '';
    this.taken = '';
    this.stopped = false;
  }
}
