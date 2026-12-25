// Plays the player has named ("call that blitz"), kept in this browser.
import { validSteps } from './schema.js';

const KEY = 'echo_plays';
const load = () => {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
};
const tidyName = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/^(?:run|do|play)(?: the)? /, '').trim();

export function savePlay(name, steps) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...load(), [tidyName(name)]: steps })); } catch { /* private window: it lasts until reload at best */ }
}

export function findPlay(text) {
  const name = tidyName(text);
  const plays = load();
  const steps = Object.hasOwn(plays, name) ? validSteps(plays[name]) : [];
  return steps.length ? steps : null;
}
