# Chained plans

How "walk to the ball, dribble it to the box, then chip it over the keeper" becomes three steps that
ECHO carries out one after another. First the audit this started from (25 Dec 2026), then the design as built.

## Audit: how it was

Checked by reading the code, by running the parser on 25 chained sentences, and by stepping the
simulation directly in Chromium. Not checked: real speech, the real model, a real GPU.

**Hearing**

- A one-verb phrase was carried out while the sentence was still being said. "Feint left, then shoot"
  ran the feint, then threw the rest of the sentence away.
- "Wait" and "stay" anywhere in a sentence meant stop, so "wait for Nova, then pass" cancelled everything.
- Speech has no commas. Clauses were split only on commas and joining words, so an unpunctuated
  sentence lost steps.
- Tapping Space to jump also opened the microphone.
- Recognition errors (no network, no audio) were written to a status line that nothing displays.
- On Android the level meter and speech recognition both ask for the microphone, and Android gives it to
  one of them. (Known platform behaviour, not reproduced here.)

**Understanding**

- The parser looked for words, not sentences. Every target was dropped: "walk to the ball" was five steps
  forward, "dribble to the box" was four, "kick the cone" was a shot at goal.
- "Don't shoot" shot. "Take it to the left wing" was "turn left".
- If one clause was understood, the ones that weren't disappeared without a word.
- The model's answer was checked on the server only, and at a temperature that lets the same sentence
  give a different plan.

**Doing**

- After a one-two or a nutmeg the queue never moved again.
- A goal cleared the rest of the plan and put everyone back at the centre in one frame, even mid-dance.
- "Chip" with no corner had exactly the launch of a normal shot (6.7, 9.9, 16.7 either way).
- The feint moved ECHO 1.2 m in one frame. Juggling, flicking and trapping worked on a ball at the other
  end of the pitch. ECHO snapped to face the goal before a shot.
- The walk to the ball used the ball's position at the start, so a moving ball was missed.
- Knees bent backwards when walking. After a dance the legs stayed splayed.

**Showing**

- Progress was worked out from what had left the queue, so a trick that couldn't happen got a tick.
  There was no way to show "skipped", "failed" or why.
- ECHO's reply was picked at random and never said what it had understood.
- Screen readers got the speech bubble one letter at a time, and nothing about the plan.
- The spoken voice is the browser's own. The server's `tts` function is not called by the app.

## The plan

A sentence becomes a **plan**: an ordered list of steps. A step is one plain object, the same whether
it came from the local grammar or the model:

```js
{ type: 'dribble', to: 'box', text: 'dribble it to the box' }
{ type: 'kick', loft: 'chip', over: 'keeper', text: 'chip it over the keeper' }
```

Each kind of step declares, in one table (`src/plan/schema.js`):

| | Meaning | Example: dribble to the box |
| --- | --- | --- |
| **needs** | what must be true before it starts | ECHO has the ball |
| **target** | what it is about; followed while it moves | the box |
| **done when** | what finishes it | ECHO and the ball are inside the box |

The same sentence always gives the same plan. The local grammar has no randomness and no clock. Only a
sentence it can't read goes to the model, whose answer goes through the same table and is remembered.

Things: the ball, both goals, the keeper, Nova, the defender, three cones (red, yellow, blue), and the
parts of the pitch (box, penalty spot, centre, halfway, wings, corners, posts). "It" means the last thing
mentioned that fits.

## The rule when something goes wrong

**ECHO keeps the goal and changes the route.** In order:

1. **The target moved.** Follow it.
2. **Something needed is missing** (he lost the ball). Get it back, then carry on with the same step.
   Twice for each step.
3. **The step can't mean anything now** (a nutmeg with nobody near). Skip it, say why, carry on.
4. **Still stuck.** Stop and ask one question: try again, skip it, or stop.

And when you speak while he is working:

| You say | He does |
| --- | --- |
| a new sentence | drops the old plan and does the new one |
| "then…", "and then…" | adds it to the end |
| "make it bottom left", "chip it instead" | changes the shot still to come |
| "wait" / "carry on" | pauses / resumes |
| "skip it", "stop" | does that |

Driving with the keys pauses the plan; "carry on" picks it up. After a goal, the kick-off waits for the
plan to finish.

### Parts he can't read

Nothing is dropped in silence. "Walk to the ball, flabbergast the keeper, then shoot" goes to the model
whole. If the model can't be reached, ECHO does the first and last parts and says he is leaving the middle
one out, and it stays in the row with a dashed outline.

### Sentences still being said

A sentence that has stopped changing for two thirds of a second and could be complete is taken before the
browser calls it final. If more words come, it is the same sentence heard better: steps already under way are
kept and the rest is replaced. One that ends on "then" or "to the" waits. One that ends in a shot with no
corner waits longer, because a shot can't be taken back. "Stop" never waits.

## What you see and hear

| State | On screen | ECHO | Sound and touch |
| --- | --- | --- | --- |
| Listening | your words, and the steps forming above them | eyes widen, antenna follows your voice | two rising notes |
| Understood | the steps as a numbered row, a path drawn on the pitch | nods, says the plan back | one note per step |
| Step n of m | that step filled in, with its progress | looks at the next target just before he turns to it | that step's note |
| Recovering | "Getting the ball back" under the step | runs for it | low double tap |
| Asking | one question, three buttons | tilts his head | two notes, unresolved |
| Done | ticks, and how the shot ended | says how it went | the tune resolves |
| Couldn't | the step struck through, with the reason | shakes his head | a flat note |

Screen readers get one line per state. Reduced motion keeps the states and drops the movement of the
interface. Vibration follows the sound button.

## How well it does

Measured by stepping the real match in Chromium, defenders and keeper playing, not on a phone or with real
speech:

- 450 random plans of two to five steps: none hung, and over 99% of steps were completed.
- "Walk to the ball, dribble it to the box, then chip it over the keeper", from 24 different starts: carried
  out without losing the ball every time, in about six seconds.
- Placed shots go in between six and nine times in ten from inside the box, about half the time from 9 metres,
  and hardly ever from 20.

`tests/plans.spec.js` holds the behaviour above in place, and runs every example in the Commands drawer.
