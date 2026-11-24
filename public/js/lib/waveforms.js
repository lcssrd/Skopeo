/**
 * Générateur de courbes, repris du design.
 * ECG (D II) : somme de gaussiennes P-Q-R-S-T, PR et QT adaptés à la fréquence ;
 * FA : RR irrégulièrement irréguliers + ondes f, sans onde P ; TV : QRS larges monomorphes.
 * Pléthysmographie : montée systolique rapide, onde dicrote, décroissance diastolique,
 * retard pouls/ECG ~210 ms, amplitude variable en FA et effondrée en TV.
 *
 * Un « battement » : { t: instant du pic R (s), rr: intervalle suivant, prev: intervalle
 * précédent, mean: intervalle moyen, rhythm }.
 */

const TAU = 2 * Math.PI;
const PLETH_DELAY = 0.21;

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function g(t, c, s) {
  const d = (t - c) / s;
  return Math.exp(-0.5 * d * d);
}

function ag(t, c, sl, sr) {
  const d = (t - c) / (t < c ? sl : sr);
  return Math.exp(-0.5 * d * d);
}

function ecgBeat(d, beat) {
  const q = Math.sqrt(Math.min(1.5, Math.max(0.3, beat.rr)));
  if (beat.rhythm === 'TV') {
    return 1.3 * ag(d, 0, 0.05, 0.03) - 0.62 * ag(d, 0.09, 0.03, 0.06) - 0.22 * ag(d, 0.2, 0.05, 0.045);
  }
  let v = 0;
  if (beat.rhythm !== 'FA') {
    const pr = 0.12 + 0.05 * Math.min(1, beat.rr);
    v += 0.13 * g(d, -pr, 0.021);
  }
  v += -0.1 * g(d, -0.028, 0.008) + 1.15 * g(d, 0, 0.0095) - 0.28 * g(d, 0.025, 0.009);
  v += (beat.rhythm === 'FA' ? 0.22 : 0.3) * ag(d, 0.3 * q, 0.055 * q, 0.04 * q);
  return v;
}

function plethBeat(d, beat) {
  const k = Math.min(1.1, Math.max(0.5, Math.sqrt(beat.rr / 0.8)));
  let amp = 1;
  if (beat.rhythm === 'FA') amp = Math.max(0.35, Math.min(1.2, 0.35 + 0.65 * (beat.prev / beat.mean)));
  if (beat.rhythm === 'TV') amp = 0.3;
  const main = ag(d, 0.13 * k, 0.045 * k, 0.12 * k);
  const refl = 0.3 * g(d, 0.37 * k, 0.065 * k);
  const tail = d > 0 ? 0.22 * Math.exp(-d / (0.55 * k)) * (1 - Math.exp(-d / 0.05)) : 0;
  return amp * (main + refl + tail);
}

function fibrillationWaves(t) {
  return (
    0.045 * Math.sin(TAU * 5.3 * t + 1) +
    0.035 * Math.sin(TAU * 6.9 * t + 2.1) +
    0.022 * Math.sin(TAU * 8.7 * t + 0.4)
  );
}

function baselineWander(t) {
  return 0.03 * Math.sin(TAU * 0.22 * t);
}

/** `fibrillation` : poids des ondes f (0 = aucune, 1 = FA franche). */
function ecgAt(t, beats, fibrillation) {
  let v = 0;
  for (const beat of beats) {
    const d = t - beat.t;
    if (d > -0.3 && d < 0.7) v += ecgBeat(d, beat);
  }
  if (fibrillation > 0) v += fibrillation * fibrillationWaves(t);
  return v;
}

function plethAt(t, beats) {
  let v = 0;
  for (const beat of beats) {
    const d = t - (beat.t + PLETH_DELAY);
    if (d > -0.1 && d < 1.8) v += plethBeat(d, beat);
  }
  return v;
}

/** Position verticale en fraction de la hauteur (0 = haut). */
const ecgY = (v) => (62 - v * 42) / 100;
const plethY = (v) => (90 - v * 62) / 100;

/** Battements déterministes sur `dur` secondes (aperçus figés). */
export function staticBeats(rhythm, fc, dur) {
  const rr = 60 / Math.max(20, fc);
  const out = [];
  if (rhythm === 'FA') {
    const r = rng(11);
    let t = -0.6;
    let prev = rr;
    while (t < dur + 1) {
      const i = rr * (0.6 + r() * 0.8);
      out.push({ t, rr: i, prev, mean: rr, rhythm });
      prev = i;
      t += i;
    }
  } else {
    let t = -rr + rr * 0.55;
    while (t < dur + 1) {
      out.push({ t, rr, prev: rr, mean: rr, rhythm });
      t += rr;
    }
  }
  return out;
}

/** Tracé SVG d'un ECG figé (viewBox `0 0 dur*100 100`), pour les pastilles du Pilote. */
export function ecgPath(rhythm, fc, dur, { noisy = false } = {}) {
  const beats = staticBeats(rhythm, fc, dur);
  const noise = rng(3);
  const n = Math.round(dur * 160);
  let d = '';
  for (let i = 0; i <= n; i += 1) {
    const t = (dur * i) / n;
    let v = ecgAt(t, beats, rhythm === 'FA' ? 1 : 0);
    if (noisy) v += baselineWander(t) + (noise() - 0.5) * 0.014;
    d += `${i ? 'L' : 'M'}${(t * 100).toFixed(1)} ${(62 - v * 42).toFixed(1)}`;
  }
  return d;
}

/** Signal figé sur `dur` secondes, pour l'affichage sans animation. */
export function staticSignal(rhythm, fc, dur) {
  const beats = staticBeats(rhythm, fc, dur);
  const noise = rng(3);
  return {
    ecg: (t) => ecgY(ecgAt(t, beats, rhythm === 'FA' ? 1 : 0) + baselineWander(t) + (noise() - 0.5) * 0.014),
    pleth: (t) => plethY(plethAt(t, beats)),
  };
}

/*
 * Transition douce (option du Pilote) :
 * - la fréquence rejoint sa cible progressivement, vite quand l'écart est grand,
 *   plus lentement à l'approche (constante de temps ~4 s, entre 1,5 et 8 bpm/s),
 *   comme l'accélération ou le ralentissement d'un cœur réel ;
 * - lors d'un changement de rythme, les battements de l'ancien et du nouveau rythme
 *   s'entremêlent pendant quelques secondes, de plus en plus souvent en faveur du
 *   nouveau : ondes f qui apparaissent et RR qui deviennent irréguliers à l'entrée
 *   en FA, retour progressif au sinusal, etc. ;
 * - vers la TV, la fréquence monte d'abord dans le rythme de départ ; la TV ne se
 *   déclenche qu'une fois la fréquence cible atteinte, en une seconde environ.
 */
const RAMP_TIME_CONSTANT = 4;
const RAMP_MIN_RATE = 1.5;
const RAMP_MAX_RATE = 8;
const MIX_SECONDS = 5;
const MIX_SECONDS_FROM_TV = 2.5;
const TV_ONSET_SECONDS = 1;
/** Mélange en attente : la TV attend que la fréquence cible soit atteinte. */
const PENDING = Infinity;

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * Signal continu : les battements sont planifiés au fil de l'eau, ce qui permet
 * de changer de rythme ou de fréquence sans rupture du tracé.
 */
export class LiveSignal {
  #beats = [];
  #now = 0;
  #nextT = 0;
  #lastUpdate = null;
  #prevRR;

  constructor({ rhythm, fc }) {
    this.rhythm = rhythm;
    this.fromRhythm = rhythm;
    this.fc = fc; // fréquence courante (peut être en cours de transition)
    this.targetFc = fc;
    this.smooth = false;
    this.mixStart = -Infinity;
    this.mixDuration = MIX_SECONDS;
    this.#prevRR = 60 / fc;
  }

  /** Fréquence affichée, arrondie. */
  get displayFc() {
    return Math.round(this.fc);
  }

  /** Rythme affiché : bascule à mi-transition. */
  get displayRhythm() {
    return this.#progress(this.#now) < 0.5 ? this.fromRhythm : this.rhythm;
  }

  /** Vrai tant que la fréquence ou le rythme n'ont pas atteint leur cible. */
  get transitioning() {
    return this.displayFc !== this.targetFc || this.#progress(this.#now) < 1;
  }

  /** Rythme qui se déclenchera quand la fréquence cible sera atteinte (sinon null). */
  get pendingRhythm() {
    return this.mixStart === PENDING ? this.rhythm : null;
  }

  /**
   * Nouveaux réglages. Avec `smooth`, la transition est progressive ;
   * `immediate` force un changement net (première synchronisation).
   */
  set({ rhythm, fc, smooth = false }, { immediate = false } = {}) {
    this.smooth = Boolean(smooth) && !immediate;
    const rhythmChanged = rhythm !== this.rhythm;
    this.targetFc = fc;

    if (!this.smooth) {
      const changed = rhythmChanged || fc !== this.fc;
      this.rhythm = rhythm;
      this.fromRhythm = rhythm;
      this.mixStart = -Infinity;
      this.fc = fc;
      if (changed) this.#replan();
      return;
    }
    if (rhythmChanged) {
      this.fromRhythm = this.displayRhythm;
      this.rhythm = rhythm;
      if (rhythm === 'TV' && this.fromRhythm !== 'TV') {
        this.mixStart = PENDING;
        this.mixDuration = TV_ONSET_SECONDS;
      } else {
        this.mixStart = this.#now;
        this.mixDuration = this.fromRhythm === 'TV' ? MIX_SECONDS_FROM_TV : MIX_SECONDS;
      }
      this.#replan();
    }
    this.#triggerPending();
  }

  reset(t) {
    this.update(t);
    this.#beats = [];
    this.#nextT = t + 0.3;
    this.#prevRR = 60 / this.fc;
  }

  /** Fait évoluer la fréquence vers sa cible (appelé à chaque image ou par minuterie). */
  update(t) {
    // Appelé par l'animation et par une minuterie : on ignore les instants déjà traités.
    if (this.#lastUpdate !== null && t <= this.#lastUpdate) return;
    const dt = this.#lastUpdate === null ? 0 : t - this.#lastUpdate;
    this.#lastUpdate = t;
    this.#now = t;
    if (this.fc !== this.targetFc) {
      if (this.smooth) {
        const gap = this.targetFc - this.fc;
        const rate = Math.min(RAMP_MAX_RATE, Math.max(RAMP_MIN_RATE, Math.abs(gap) / RAMP_TIME_CONSTANT));
        const step = Math.min(Math.abs(gap), rate * dt);
        this.fc += Math.sign(gap) * step;
      } else {
        this.fc = this.targetFc;
      }
    }
    this.#triggerPending();
  }

  /** Fréquence cible atteinte : le rythme en attente (TV) se déclenche. */
  #triggerPending() {
    if (this.mixStart !== PENDING || Math.abs(this.targetFc - this.fc) >= 0.5) return;
    this.mixStart = this.#now;
    this.#replan();
  }

  advance(t) {
    this.update(t);
    const mean = 60 / this.fc;
    while (this.#nextT < t + 1) {
      const rhythm = this.#beatRhythm(this.#nextT);
      const rr = this.#interval(rhythm);
      this.#beats.push({ t: this.#nextT, rr, prev: this.#prevRR, mean, rhythm });
      this.#prevRR = rr;
      this.#nextT += rr;
    }
    while (this.#beats.length && this.#beats[0].t < t - 2.5) this.#beats.shift();
  }

  /** Battements dont le pic R tombe dans ]t0, t1]. */
  beatsIn(t0, t1) {
    return this.#beats.filter((b) => b.t > t0 && b.t <= t1);
  }

  ecg(t) {
    const p = this.#progress(t);
    const from = this.fromRhythm === 'FA' ? 1 : 0;
    const to = this.rhythm === 'FA' ? 1 : 0;
    const fibrillation = from + (to - from) * p;
    return ecgY(ecgAt(t, this.#beats, fibrillation) + baselineWander(t) + (Math.random() - 0.5) * 0.014);
  }

  pleth(t) {
    return plethY(plethAt(t, this.#beats));
  }

  /** Avancement du mélange de rythmes, de 0 (ancien) à 1 (nouveau). */
  #progress(t) {
    return clamp01((t - this.mixStart) / this.mixDuration);
  }

  #beatRhythm(t) {
    const p = this.#progress(t);
    if (p >= 1) return this.rhythm;
    if (p <= 0) return this.fromRhythm;
    return Math.random() < p ? this.rhythm : this.fromRhythm;
  }

  #interval(rhythm) {
    const mean = 60 / this.fc;
    return rhythm === 'FA' ? mean * (0.6 + Math.random() * 0.8) : mean;
  }

  /** Les battements pas encore visibles sont replanifiés avec les nouveaux réglages. */
  #replan() {
    const horizon = this.#now + 0.3;
    this.#beats = this.#beats.filter((b) => b.t <= horizon);
    const last = this.#beats.at(-1);
    const next = last ? last.t + this.#interval(this.#beatRhythm(last.t)) : this.#now + 0.3;
    this.#nextT = Math.max(next, this.#now + 0.25);
  }
}
