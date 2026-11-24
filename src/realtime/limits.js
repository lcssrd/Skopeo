/** Limiteurs en mémoire pour le canal temps réel. */

/** Seau à jetons : `rate` messages par seconde en continu, rafales jusqu'à `burst`. */
export class TokenBucket {
  #tokens;
  #last;

  constructor({ rate, burst, now = Date.now }) {
    this.rate = rate;
    this.burst = burst;
    this.now = now;
    this.#tokens = burst;
    this.#last = now();
  }

  take() {
    const t = this.now();
    this.#tokens = Math.min(this.burst, this.#tokens + ((t - this.#last) / 1000) * this.rate);
    this.#last = t;
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }
}

/**
 * Compte les échecs par clé (adresse IP) sur une fenêtre fixe, pour freiner
 * la recherche de codes au hasard. La table est bornée en taille.
 */
export class FailureTracker {
  #entries = new Map();

  constructor({ limit, windowMs, maxKeys = 50_000, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.now = now;
  }

  isBlocked(key) {
    const entry = this.#current(key);
    return entry !== null && entry.count >= this.limit;
  }

  record(key) {
    const entry = this.#current(key);
    if (entry) {
      entry.count += 1;
      return;
    }
    if (this.#entries.size >= this.maxKeys) this.prune();
    if (this.#entries.size >= this.maxKeys) {
      // Toujours plein : on évince la plus ancienne entrée (ordre d'insertion).
      this.#entries.delete(this.#entries.keys().next().value);
    }
    this.#entries.set(key, { count: 1, resetAt: this.now() + this.windowMs });
  }

  prune() {
    const t = this.now();
    for (const [key, entry] of this.#entries) {
      if (entry.resetAt <= t) this.#entries.delete(key);
    }
  }

  #current(key) {
    const entry = this.#entries.get(key);
    if (!entry) return null;
    if (entry.resetAt <= this.now()) {
      this.#entries.delete(key);
      return null;
    }
    return entry;
  }
}
