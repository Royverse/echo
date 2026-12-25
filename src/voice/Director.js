// The conversation: takes one sentence (typed or spoken, it can't tell which), decides what it is,
// and either gives ECHO a plan, changes the one he is on, or answers. This is the only place that
// decides what a sentence does, so typing and talking always behave alike.
import { read } from '../plan/grammar.js';
import { findPlay, savePlay } from '../plan/plays.js';
import { labelOf } from '../plan/words.js';
import { planLine, chatReply, isSmallTalk } from './replies.js';

export class Director {
  /**
   * @param {object} o
   *   engine       runPlan, halt, runner
   *   ask          (text, state) → Promise<{ steps, reply } | null>, the language model
   *   canAsk       () → boolean
   *   say          (line) → void
   *   thinking     (on: boolean) → void
   *   state        () → what the model is told about the match
   */
  constructor(o) {
    Object.assign(this, o);
    this.turn = 0; // so an answer that arrives after the player has moved on is dropped
  }

  /** What a sentence would do, for the preview. Changes nothing. */
  preview(text) {
    const play = findPlay(text);
    if (play) return { steps: play, unknown: [], left: [], ok: true };
    const r = read(text);
    if (!r.steps) return r;
    return { ...r, chat: !r.steps.length && isSmallTalk(text) };
  }

  /** @param {boolean} better  another version of the sentence taken a moment ago */
  async take(text, better = false) {
    const said = text.trim();
    if (!said) return;
    const turn = ++this.turn;
    this.thinking(false);
    const { runner } = this.engine;

    const play = findPlay(said);
    const r = play ? { steps: play, unknown: [], left: [], ok: true } : read(said);

    if (r.control) return this._control(r.control);
    if (r.save) {
      const steps = runner.last?.steps;
      if (!steps || steps.length < 2) return this.say('Give me a plan of two or more steps first, then name it.');
      savePlay(r.save, steps);
      return this.say(`Saved. Say "${r.save}" and I'll do it again.`);
    }
    if (r.amend) {
      if (runner.amend(r.amend)) return this.say(`Changed: ${labelOf(runner.plan.steps.find((e) => e.step.type === 'kick' && e.status !== 'done').step)}.`);
      return this._go([{ type: 'kick', smart: !r.amend.target && !r.amend.over, ...r.amend, text: said }], said, {}, better);
    }
    if (r.ok) return this._go(r.steps, said, r, better);
    if (r.left.length && !r.unknown.length && !r.steps.length) return this.say(`All right, I won't ${r.left[0]}.`);
    if (!r.steps.length && isSmallTalk(said)) return this.say(chatReply(said, this.state()));

    // Something in it is new. The model may know; it answers with the same kind of steps.
    if (this.canAsk()) {
      this.thinking(true);
      const answer = await this.ask(said, this.state());
      if (turn !== this.turn) return undefined;
      this.thinking(false);
      if (answer?.steps.length) return this._go(answer.steps, said, {}, better, answer.reply);
      if (answer?.reply && !r.steps.length) return this.say(answer.reply);
    }
    // No help there: do the parts that were clear and say which part wasn't
    if (r.steps.length) return this._go(r.steps, said, r, better);
    return this.say(chatReply(said, this.state()));
  }

  _go(steps, said, { unknown = [], gaps = [], left = [], append = false }, better, reply = '') {
    const { runner } = this.engine;
    const added = append && runner.busy;
    this.engine.runPlan(steps, { said, unknown, gaps }, better ? 'revise' : append ? 'append' : 'run');
    // A model's own line is only used on top of the plan, never in place of saying what was understood
    const line = planLine(steps, { unknown, left, added });
    this.say(reply && steps.length === 1 ? reply : line, { reply });
  }

  _control(control) {
    const { engine } = this;
    const { runner } = engine;
    switch (control) {
      case 'stop': {
        const busy = runner.busy || engine.orderManager.hasOrder();
        engine.halt();
        return this.say(busy ? 'Stopping.' : 'I\'m standing still.');
      }
      case 'pause': return this.say(runner.pause() ? 'Waiting. Say "carry on" when you\'re ready.' : 'I\'m ready when you are.');
      case 'resume': return this.say(runner.resume() ? 'Carrying on.' : 'There\'s nothing to carry on with. What next?');
      case 'skip': return runner.skip() ? undefined : this.say('There\'s nothing to skip.');
      default: {
        const asked = runner.plan?.state === 'asking';
        if (runner.plan?.state === 'paused') { runner.resume(); return this.say('Carrying on.'); }
        if (!runner.again()) return this.say('I haven\'t done anything yet.');
        return this.say(asked ? 'Trying again.' : planLine(runner.last.steps));
      }
    }
  }
}
