// Carries a plan out, one step after another, and holds the one rule for when things go wrong:
// ECHO keeps the goal and changes the route.
//
//   1. The target moved          the step follows it (the body looks it up on every tick)
//   2. ECHO lost what it needs   get it back and carry on with the same step, twice for each step
//   3. The step is pointless now skip it, say why, go on
//   4. Still stuck               stop and ask: try again, skip it, or stop
//
// It knows nothing about Three.js. The body it is given does the moving:
//   body.missing(step)            'ball' when the step can't start without fetching it, else null
//   body.pointless(step)          a reason to skip the step, else null
//   *body.fetch(step, back)       gets the ball; returns true, or a reason it couldn't
//   *body.perform(step, memo)     does the step; returns { status: 'done', result? }, { status: 'lost' },
//                                 { status: 'skipped', why } or { status: 'failed', why }
//   body.hold()                   stand still without forgetting the ball
//   body.glance(step)             look toward what comes next
// Both generators are resumed once per simulation tick with the time that has passed.
import { validStep, MAX_STEPS } from './schema.js';
import { labelOf } from './words.js';

const TRIES = 2;          // times ECHO wins the ball back for one step before asking
const HANDOVER = 0.24;    // seconds between steps: time to look at the next thing, and for the eye to follow

let ids = 0;
const same = (a, b) => {
  const bare = ({ text, ...s }) => JSON.stringify(Object.entries(s).sort());
  return bare(a) === bare(b);
};

export class PlanRunner {
  /** @param {(event: string, plan: object, step?: object) => void} onChange */
  constructor(body, onChange = () => {}) {
    this.body = body;
    this.onChange = onChange;
    this.plan = null;     // the plan being carried out, or null
    this.last = null;     // the last one, for "again"
    this.play = null;     // the running generator
    this.answer = null;
  }

  get busy() { return Boolean(this.plan); }
  get running() { return Boolean(this.plan) && this.plan.state === 'running'; }
  get step() { return this.plan?.steps[this.plan.at] || null; }

  // ---------------------------------------------------------------------------- what the player can do

  /** Start a plan. Anything already going is dropped. */
  run(steps, { said = '', unknown = [], gaps = [] } = {}) {
    if (!steps.length) return null;
    const replaced = this.busy;
    this._clear();
    this.plan = {
      id: ++ids, said, unknown: [...unknown], gaps: [...gaps], state: 'running', at: 0, question: null,
      steps: steps.slice(0, MAX_STEPS).map((s) => this._entry(s)),
    };
    this.last = { steps: steps.map((s) => ({ ...s })), said };
    this.play = this._playPlan(this.plan);
    this.play.next();
    this._tell(replaced ? 'replaced' : 'understood');
    return this.plan;
  }

  /** "then shoot": add to the end of the plan, or start one if ECHO is free. */
  append(steps, info) {
    if (!this.busy) return this.run(steps, info);
    const room = Math.max(0, MAX_STEPS - this.plan.steps.length);
    this.plan.steps.push(...steps.slice(0, room).map((s) => this._entry(s)));
    this.plan.said = `${this.plan.said}, ${info?.said || ''}`;
    this.plan.gaps.push(...(info?.gaps || []).map((g) => g + this.plan.steps.length - steps.length));
    this.plan.unknown.push(...(info?.unknown || []));
    this.last = { steps: this.plan.steps.map((e) => ({ ...e.step })), said: this.plan.said };
    this._tell('added');
    return this.plan;
  }

  /**
   * The same sentence, heard better: keep what is already under way if it hasn't changed, and take
   * the rest from the new version. Falls back to a fresh start when an earlier step is different.
   */
  revise(steps, info) {
    if (!this.busy) return this.run(steps, info);
    const old = this.plan.steps;
    for (let i = 0; i <= this.plan.at; i++) if (!steps[i] || !same(old[i].step, steps[i])) return this.run(steps, info);
    let keep = this.plan.at + 1;
    while (keep < old.length && steps[keep] && same(old[keep].step, steps[keep])) keep++;
    if (keep === old.length && keep === steps.length) return this.plan;
    this.plan.steps = [...old.slice(0, keep), ...steps.slice(keep, MAX_STEPS).map((s) => this._entry(s))];
    this.plan.said = info?.said || this.plan.said;
    this.plan.unknown = info?.unknown || [];
    this.plan.gaps = info?.gaps || [];
    this.last = { steps: steps.map((s) => ({ ...s })), said: this.plan.said };
    this._tell('added');
    return this.plan;
  }

  /** "make it bottom left": change the next shot that hasn't been struck. False when there isn't one. */
  amend(fields) {
    const entry = this.plan?.steps.find((e) => e.step.type === 'kick' && (e.status === 'waiting' || (e.status === 'running' && !e.memo.struck)));
    if (!entry) return false;
    const s = { ...entry.step, ...fields };
    if (fields.target) { delete s.smart; delete s.over; delete s.at; delete s.aim; }
    if (fields.over) { delete s.smart; delete s.target; delete s.at; }
    if (s.curve && fields.target) s.curve = /right/.test(fields.target) ? 'right' : 'left';
    const checked = validStep(s);
    for (const k of Object.keys(entry.step)) delete entry.step[k]; // the same object, so a step already running sees it
    Object.assign(entry.step, checked);
    entry.label = labelOf(checked);
    this._tell('changed', entry);
    return true;
  }

  pause(why = 'asked') {
    if (!this.running) return false;
    this.plan.state = 'paused';
    this.plan.why = why;
    this.play.return();
    this.body.hold();
    this._tell('paused', this.step);
    return true;
  }

  resume() {
    if (this.plan?.state !== 'paused') return false;
    this.plan.state = 'running';
    this.play = this._playPlan(this.plan); // picks up at the step it was on; its memo says how far it got
    this.play.next();
    this._tell('resumed', this.step);
    return true;
  }

  /** Answers a question, or skips the step under way. */
  skip() {
    if (this.plan?.state === 'asking') { this.answer = 'skip'; return true; }
    if (!this.plan) return false;
    const paused = this.plan.state === 'paused';
    this.play.return();
    this.body.hold();
    this._finish(this.step, { status: 'skipped', why: 'you skipped it' });
    this.plan.at++;
    this.plan.state = paused ? 'paused' : 'running';
    this.play = this._playPlan(this.plan);
    this.play.next();
    return true;
  }

  /** "try again" while asking; "again" when idle runs the last plan once more. */
  again() {
    if (this.plan?.state === 'asking') { this.answer = 'again'; return true; }
    if (!this.last) return false;
    this.run(this.last.steps.map((s) => ({ ...s })), { said: this.last.said });
    return true;
  }

  stop() {
    if (!this.plan) return false;
    const plan = this.plan;
    plan.state = 'stopped';
    for (const e of plan.steps) if (e.status === 'running' || e.status === 'waiting') { e.status = 'skipped'; e.why = 'stopped'; e.note = ''; }
    this._clear();
    this.onChange('stopped', plan, null);
    return true;
  }

  // -------------------------------------------------------------------------------------- the running

  update(dt) {
    if (!this.plan || this.plan.state === 'paused') return;
    const { done } = this.play.next(dt);
    if (done && this.plan && this.plan.at >= this.plan.steps.length) {
      const plan = this.plan;
      plan.state = 'done';
      this.plan = null;
      this.play = null;
      this.onChange('done', plan, null);
    }
  }

  *_playPlan(plan) {
    yield;
    while (plan.at < plan.steps.length) {
      const entry = plan.steps[plan.at];
      entry.status = 'running';
      this._tell('step', entry);
      const result = yield* this._carryOut(entry);
      this._finish(entry, result);
      const next = plan.steps[plan.at + 1];
      if (next) this.body.glance(next.step);
      yield* this._wait(HANDOVER);
      plan.at++;
    }
  }

  *_carryOut(entry) {
    const { step, memo } = entry;
    for (;;) {
      const why = this.body.pointless(step);
      if (why) return { status: 'skipped', why };

      if (this.body.missing(step)) {
        const back = (memo.lost || 0) > 0;
        this._note(entry, back ? 'Getting the ball back' : 'Getting the ball first', back ? 'recover' : 'fetch');
        const got = yield* this.body.fetch(step, back);
        if (got !== true) {
          if ((yield* this._ask(entry, got || 'I can\'t get to the ball.')) === 'skip') return { status: 'skipped', why: 'you skipped it' };
          continue;
        }
        this._note(entry, '', 'ready');
      }

      const result = yield* this.body.perform(step, memo);
      if (result.status === 'lost') {
        memo.lost = (memo.lost || 0) + 1;
        if (memo.lost <= TRIES) continue;
        if ((yield* this._ask(entry, 'They keep taking it off me.')) === 'skip') return { status: 'skipped', why: 'lost the ball' };
        memo.lost = 0;
      } else if (result.status === 'failed') {
        if ((yield* this._ask(entry, result.why)) === 'skip') return { status: 'skipped', why: result.why.replace(/\.$/, '') };
      } else return result;
    }
  }

  *_ask(entry, question) {
    this.answer = null;
    this.body.hold();
    this.plan.state = 'asking';
    this.plan.question = question;
    this._tell('asking', entry);
    while (!this.answer) yield;
    const said = this.answer;
    this.answer = null;
    this.plan.state = 'running';
    this.plan.question = null;
    this._tell('answered', entry);
    return said;
  }

  *_wait(t) { while (t > 0) t -= yield; }

  _entry(step) {
    return { id: ++ids, step: { ...step }, label: labelOf(step), status: 'waiting', note: '', why: '', result: '', memo: {} };
  }

  _note(entry, note, kind) {
    if (entry.note === note) return;
    entry.note = note;
    this._tell(kind, entry);
  }

  _finish(entry, { status, why = '', result = '' }) {
    Object.assign(entry, { status, why, result, note: '' });
    this._tell(status === 'done' ? 'stepDone' : 'stepSkipped', entry);
  }

  _tell(event, entry = null) { this.onChange(event, this.plan, entry); }

  _clear() {
    this.play?.return();
    this.play = null;
    this.plan = null;
    this.answer = null;
    this.body.hold();
  }
}
