/**
 * Valeur qui rejoint progressivement sa cible (transition douce) :
 * vite quand l'écart est grand, plus lentement à l'approche, comme une
 * constante physiologique réelle. Vitesse = écart / constante de temps,
 * bornée entre `minRate` et `maxRate` (unités par seconde).
 */
export class Ramp {
  #last = null;

  constructor(value, { timeConstant, minRate, maxRate }) {
    this.value = value;
    this.target = value;
    this.smooth = false;
    this.timeConstant = timeConstant;
    this.minRate = minRate;
    this.maxRate = maxRate;
  }

  /** Valeur affichée, arrondie. */
  get display() {
    return Math.round(this.value);
  }

  get ramping() {
    return this.display !== this.target;
  }

  /** Nouvelle cible. Sans `smooth` (ou avec `immediate`), la valeur change aussitôt. */
  set(target, { smooth = false, immediate = false } = {}) {
    this.target = target;
    this.smooth = smooth && !immediate;
    if (!this.smooth) this.value = target;
  }

  /** Fait avancer la valeur jusqu'à l'instant `t` (en secondes). */
  update(t) {
    if (this.#last !== null && t <= this.#last) return;
    const dt = this.#last === null ? 0 : t - this.#last;
    this.#last = t;
    if (this.value === this.target) return;
    if (!this.smooth) {
      this.value = this.target;
      return;
    }
    const gap = this.target - this.value;
    const rate = Math.min(this.maxRate, Math.max(this.minRate, Math.abs(gap) / this.timeConstant));
    this.value += Math.sign(gap) * Math.min(Math.abs(gap), rate * dt);
  }
}
