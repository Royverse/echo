// The plan on screen: the steps in a row, numbered, with the one under way filling up as it goes,
// one line above them saying where things stand, and the question when ECHO needs an answer. The same
// row shows the plan forming while the player is still typing or talking. Everything it shows is also
// said, once and in words, in a live region for screen readers.
import { labelOf, resultWord } from '../plan/words.js';

const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.6 11.5 12.5 4.8"/></svg>';
const CROSS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 8h7"/></svg>';
const STATE_WORD = { waiting: 'to come', running: 'doing now', done: 'done', skipped: 'skipped' };

const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};

/** Puts the parts that weren't understood back where they came in the sentence. */
function weave(steps, odd, gaps = []) {
  const out = [];
  for (let i = 0; i <= steps.length; i++) {
    odd.forEach((o, k) => { if ((gaps[k] ?? steps.length) === i) out.push(o); });
    if (i < steps.length) out.push(steps[i]);
  }
  return out;
}

export class PlanView {
  /** @param on { again(), skip(), stop() }  the answers to a question */
  constructor(root, live, on) {
    this.root = root;
    this.live = live;
    this.plan = null;
    this.draft = null;
    this.nodes = new Map();
    this.state = make('p', 'plan-state');
    this.where = make('b');
    this.note = make('span');
    this.state.append(this.where, this.note);
    this.row = make('ol', 'steps');
    this.ask = make('div', 'ask');
    for (const [label, act, cls] of [['Try again', 'again', 'first'], ['Skip it', 'skip'], ['Stop', 'stop']]) {
      const b = make('button', cls, label);
      b.type = 'button';
      b.addEventListener('click', () => on[act]());
      this.ask.append(b);
    }
    root.append(this.state, this.row, this.ask);
  }

  // -------------------------------------------------------------------------- while typing or talking

  /** @param r what the Director says the words would do, or null to clear */
  showDraft(r, { busy = false } = {}) {
    const steps = r?.steps || [];
    const unknown = r?.unknown || [];
    let lead = '';
    if (r?.control) lead = { stop: 'Stops ECHO', pause: 'ECHO will wait', resume: 'ECHO will carry on', skip: 'Skips this step', again: 'ECHO will do it again' }[r.control];
    else if (r?.save) lead = `Saves the last plan as "${r.save}"`;
    else if (r?.amend) lead = 'Changes the shot';
    else if (steps.length) lead = r.append && busy ? 'After that' : 'ECHO will';
    else if (r?.chat) lead = 'Just talking';
    else if (unknown.length && unknown.join(' ').includes(' ')) lead = 'New to ECHO. He\'ll try to work it out.';
    const was = this.draft;
    this.draft = lead ? { lead, chips: steps.length ? weave(steps.map((s) => ({ label: labelOf(s) })), unknown.map((u) => ({ label: u, odd: true })), r.gaps) : [] } : null;
    if (!this.draft && !was) return;
    this._draw();
  }

  // ------------------------------------------------------------------------------- while ECHO is at it

  update(event, plan, step) {
    if (event === 'stopped' && this.plan && plan.id !== this.plan.id) return;
    clearTimeout(this.fade);
    this.plan = plan;
    if (['understood', 'replaced'].includes(event)) this.nodes.clear();
    if (!this.draft) this._draw();
    this._announce(event, plan, step);
    if (event === 'done' || event === 'stopped') this.fade = setTimeout(() => { this.plan = null; if (!this.draft) this._draw(); }, event === 'done' ? 3200 : 1800);
  }

  /** Called every frame: fills the step under way without rebuilding anything. */
  tick(dt) {
    const e = this.plan?.state === 'running' && !this.draft && this.plan.steps[this.plan.at];
    const n = e && this.nodes.get(e.id);
    if (!n || e.status !== 'running') return;
    // Steps with no distance to measure fill at a steady, slowing rate instead of sitting empty
    n.fill = e.memo.progress === undefined ? n.fill + (0.92 - n.fill) * (1 - Math.exp(-0.9 * dt)) : Math.max(n.fill, Math.min(1, e.memo.progress));
    n.li.style.setProperty('--fill', n.fill.toFixed(3));
  }

  _draw() {
    const d = this.draft;
    const p = d ? null : this.plan;
    this.root.classList.toggle('show', Boolean(d || p));
    this.root.dataset.mode = d ? 'draft' : p?.state || '';
    if (d) {
      this.where.textContent = d.lead;
      this.note.textContent = '';
      this.nodes.clear();
      this.row.replaceChildren(...d.chips.map(({ label, odd }) => {
        const li = make('li', `step ${odd ? 'odd' : 'draft'}`);
        li.append(make('span', 'label', odd ? `${label}?` : label));
        return li;
      }));
      this.row.scrollLeft = this.row.scrollWidth;
      return;
    }
    if (!p) return;

    const now = p.steps[Math.min(p.at, p.steps.length - 1)];
    const last = p.steps.findLast((s) => s.status === 'done' || s.status === 'skipped');
    const skipped = last?.status === 'skipped' && last.why !== 'stopped' ? `Skipped "${last.label}": ${last.why}` : '';
    const result = resultWord(p.steps.findLast((s) => s.result)?.result);
    const n = p.steps.length;
    this.where.textContent = {
      running: n > 1 ? `Step ${Math.min(p.at + 1, n)} of ${n}` : 'Doing it',
      paused: 'Paused', asking: p.question || '', done: 'Done', stopped: 'Stopped',
    }[p.state];
    this.note.textContent = p.state === 'paused' ? (p.why === 'hand' ? 'You\'re driving. Say "carry on" to pick it up.' : 'Say "carry on" when you\'re ready.')
      : p.state === 'done' ? result || skipped : p.state === 'running' ? now.note || skipped : '';

    // Keep the same elements from one state to the next, so they change rather than blink
    const seen = new Set();
    p.steps.forEach((s, i) => {
      seen.add(s.id);
      let node = this.nodes.get(s.id);
      if (!node) {
        const li = make('li');
        const mark = make('span', 'num');
        const label = make('span', 'label');
        const sr = make('span', 'sr-only');
        li.append(mark, label, sr);
        node = { li, mark, label, sr, fill: 0 };
        this.nodes.set(s.id, node);
      }
      node.li.className = `step ${s.status}${s.note ? ' trouble' : ''}`;
      node.li.toggleAttribute('aria-current', s.status === 'running');
      if (s.status === 'running') node.li.setAttribute('aria-current', 'step');
      if (s.status === 'done') node.li.style.setProperty('--fill', 1);
      const mark = s.status === 'done' ? TICK : s.status === 'skipped' ? CROSS : String(i + 1);
      if (node.shown !== mark) { node.mark.innerHTML = mark; node.shown = mark; }
      node.label.textContent = s.label;
      node.sr.textContent = `, ${STATE_WORD[s.status]}${s.why ? `: ${s.why}` : ''}`;
    });
    const list = weave(p.steps.map((s) => this.nodes.get(s.id).li), p.unknown.map((u) => {
      const li = make('li', 'step odd');
      li.append(make('span', 'label', `${u}?`), make('span', 'sr-only', ', not understood, left out'));
      return li;
    }), p.gaps);
    const same = list.length === this.row.children.length && list.every((li, i) => this.row.children[i] === li || (li.matches('.odd') && this.row.children[i].isEqualNode(li)));
    if (!same) this.row.replaceChildren(...list);
    for (const id of this.nodes.keys()) if (!seen.has(id)) this.nodes.delete(id);
    this._centre(this.nodes.get(now.id).li);
  }

  /**
   * When the row is too long for the screen, what's done shrinks to its tick; if it is still too long
   * it scrolls, with the step under way in the middle.
   */
  _centre(li) {
    const { row } = this;
    row.classList.remove('tight');
    row.classList.toggle('tight', row.scrollWidth > row.clientWidth + 1);
    if (row.scrollWidth <= row.clientWidth + 1) return;
    row.scrollTo({ left: li.offsetLeft - (row.clientWidth - li.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  _announce(event, plan, step) {
    const n = plan.steps.length;
    const at = step ? plan.steps.indexOf(step) + 1 : 0;
    const list = () => plan.steps.map((s, i) => `${i + 1}, ${s.label}`).join('. ');
    const text = {
      understood: () => (n > 1 ? `Plan with ${n} steps. ${list()}.` : `${plan.steps[0].label}.`),
      replaced: () => `New plan. ${list()}.`,
      added: () => `Plan is now ${n} steps. ${list()}.`,
      changed: () => `Step ${at} is now ${step.label}.`,
      step: () => (n > 1 && at > 1 ? `Step ${at} of ${n}: ${step.label}.` : ''),
      recover: () => 'Lost the ball. Getting it back.',
      stepSkipped: () => (step.why === 'stopped' ? '' : `Skipped ${step.label}: ${step.why}.`),
      asking: () => `${plan.question} Try again, skip it, or stop?`,
      paused: () => 'Paused.',
      resumed: () => `Carrying on with step ${at}.`,
      done: () => `Done. ${resultWord(plan.steps.findLast((s) => s.result)?.result)}`,
      stopped: () => 'Stopped.',
    }[event]?.();
    if (text) this.live.textContent = text.trim();
  }
}
