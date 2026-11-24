/**
 * Tracé « balayé » façon moniteur sur un <canvas> : la courbe s'écrit de gauche
 * à droite, une bande vide la précède et efface le passage précédent.
 */

export class SweepTrace {
  #ctx;
  #w = 0;
  #h = 0;
  #last = null;
  #staticSample = null;

  constructor(canvas, { color, lineWidth = 2.6, windowSec, sample, gapPx = 18 }) {
    this.canvas = canvas;
    this.color = color;
    this.lineWidth = lineWidth;
    this.windowSec = windowSec;
    this.sample = sample;
    this.gapPx = gapPx;
    this.enabled = true;
    this.#ctx = canvas.getContext('2d');
    this.#resize();
    new ResizeObserver(() => this.#resize()).observe(canvas);
  }

  /** Efface la courbe ; le prochain `advance` repart de la position courante. */
  clear() {
    this.#ctx.clearRect(0, 0, this.#w, this.#h);
    this.#last = null;
  }

  /** Reprend le tracé sans relier au dernier point (après une pause). */
  restart() {
    this.#last = null;
  }

  advance(t) {
    if (!this.enabled || this.#w < 2 || this.#h < 2) return;
    if (!this.#last) {
      this.#last = { t, x: this.#x(t), y: this.#y(this.sample(t)) };
      return;
    }
    const from = this.#last;
    if (t <= from.t) return;

    const ctx = this.#ctx;
    this.#clearAhead(from.x, this.#x(t));
    const dt = this.windowSec / this.#w / 2;
    let x = from.x;
    let y = from.y;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let ts = from.t + dt; ; ts += dt) {
      const tt = Math.min(ts, t);
      const nx = this.#x(tt);
      y = this.#y(this.sample(tt));
      if (nx < x) {
        // Retour au bord gauche.
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(nx, y);
      } else {
        ctx.lineTo(nx, y);
      }
      x = nx;
      if (tt >= t) break;
    }
    ctx.stroke();
    this.#last = { t, x, y };
  }

  /** Dessine une fenêtre complète et figée (mode « animations réduites »). */
  drawStatic(sample) {
    this.#staticSample = sample;
    const ctx = this.#ctx;
    ctx.clearRect(0, 0, this.#w, this.#h);
    if (!this.enabled || this.#w < 2) return;
    const n = Math.ceil(this.#w * 2);
    ctx.beginPath();
    for (let i = 0; i <= n; i += 1) {
      const x = (i / n) * this.#w;
      const y = this.#y(sample((i / n) * this.windowSec));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  #x(t) {
    const w = this.windowSec;
    return ((((t % w) + w) % w) / w) * this.#w;
  }

  #y(fraction) {
    const m = this.lineWidth;
    return Math.min(this.#h - m, Math.max(m, fraction * this.#h));
  }

  #clearAhead(fromX, toX) {
    const ctx = this.#ctx;
    const w = this.#w;
    const end = toX + this.gapPx;
    const clear = (a, b) => {
      if (b > a) ctx.clearRect(a, 0, b - a, this.#h);
    };
    if (toX >= fromX) {
      clear(fromX, Math.min(w, end));
      if (end > w) clear(0, end - w);
    } else {
      clear(fromX, w);
      clear(0, Math.min(w, end));
    }
  }

  #resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.#w = rect.width;
    this.#h = rect.height;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = this.#ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = this.color;
    ctx.lineWidth = this.lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    this.#last = null;
    if (this.#staticSample) this.drawStatic(this.#staticSample);
  }
}

/**
 * Boucle d'animation commune : fait avancer le signal puis les tracés.
 * Après une pause (onglet masqué), le signal repart proprement.
 */
export function runMonitor({ signal, traces, onBeat }) {
  let last = null;
  let frameId = 0;
  const frame = (ms) => {
    const t = ms / 1000;
    if (last === null || t - last > 1) {
      signal.reset(t);
      signal.advance(t);
      for (const trace of traces) trace.restart();
    } else {
      signal.advance(t);
      if (onBeat) for (const beat of signal.beatsIn(last, t)) onBeat(beat);
      for (const trace of traces) trace.advance(t);
    }
    last = t;
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(frameId);
}
