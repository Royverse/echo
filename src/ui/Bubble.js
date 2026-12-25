// ECHO's speech bubble: follows his head, types itself out, stays long enough to read, then goes.
export class Bubble {
  constructor(root, text, { still = false } = {}) {
    this.root = root;
    this.text = text;
    this.still = still;     // reduced motion: no typing out
    this.until = 0;
    this.started = -1e9;
    this.x = innerWidth / 2;
    this.y = innerHeight / 2;
  }

  /** Milliseconds since the last line began. */
  get age() { return performance.now() - this.started; }

  say(line, { hold = 0 } = {}) {
    clearInterval(this.timer);
    this.started = performance.now();
    this.root.classList.add('show');
    const linger = () => { this.until = performance.now() + 1500 + line.length * 42 + hold; };
    this.until = Infinity;
    if (this.still) { this.text.textContent = line; linger(); return; }
    // The whole line sets the bubble's size from the start; the letters appear in it
    const shown = document.createElement('span');
    const rest = document.createElement('span');
    rest.className = 'unsaid';
    this.text.replaceChildren(shown, rest);
    const step = () => {
      const n = Math.min(line.length, Math.ceil((performance.now() - this.started) / 15)); // by the clock, so a busy page doesn't slow it
      shown.textContent = line.slice(0, n);
      rest.textContent = line.slice(n);
      if (n >= line.length) { clearInterval(this.timer); linger(); }
    };
    step();
    this.timer = setInterval(step, 28);
  }

  place(engine, dt) {
    if (this.until && performance.now() > this.until) {
      this.until = 0;
      this.root.classList.remove('show');
    }
    const head = engine.headOnScreen();
    const w = this.root.offsetWidth;
    const h = this.root.offsetHeight;
    const pad = 12;
    const top = innerWidth < 720 ? 104 : 76;
    const tx = Math.max(pad + w / 2, Math.min(innerWidth - pad - w / 2, head.x));
    const ty = Math.max(top + h, Math.min(innerHeight * 0.6, head.visible ? head.y - 16 : top + h));
    const k = 1 - Math.exp(-14 * dt);
    this.x += (tx - this.x) * k;
    this.y += (ty - this.y) * k;
    this.root.style.transform = `translate(${Math.round(this.x - w / 2)}px, ${Math.round(this.y - h)}px)`;
    this.root.style.setProperty('--tail', `${Math.round(Math.max(18, Math.min(w - 18, head.x - (this.x - w / 2))))}px`);
  }
}
