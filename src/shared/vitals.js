/**
 * Constantes et validation partagées entre le serveur et le navigateur.
 * Ce fichier est servi tel quel au client (/js/shared/vitals.js) :
 * il ne doit dépendre d'aucune API propre à Node.js.
 */

/** Rythmes proposés au formateur, avec leur fréquence par défaut. */
export const RHYTHMS = Object.freeze([
  Object.freeze({ id: 'Sinusal', label: 'Sinusal', scope: 'Rythme sinusal', fc: 78 }),
  Object.freeze({ id: 'Bradycardie', label: 'Bradycardie', scope: 'Bradycardie', fc: 42 }),
  Object.freeze({ id: 'Tachycardie', label: 'Tachycardie', scope: 'Tachycardie', fc: 135 }),
  Object.freeze({ id: 'FA', label: 'FA', scope: 'Fibrillation atriale', fc: 110 }),
  Object.freeze({ id: 'TV', label: 'TV', scope: 'Tachycardie ventriculaire', fc: 175 }),
]);

const RHYTHM_IDS = new Set(RHYTHMS.map((r) => r.id));

/** Bornes de chaque réglage. `step` est le pas des boutons +/−. */
export const LIMITS = Object.freeze({
  fc: Object.freeze({ min: 20, max: 250, step: 1 }),
  spo2: Object.freeze({ min: 50, max: 100, step: 1 }),
  sys: Object.freeze({ min: 50, max: 250, step: 5 }),
  dia: Object.freeze({ min: 20, max: 160, step: 5 }),
});

/** Écart minimal imposé entre systolique et diastolique (mmHg). */
export const MIN_PULSE_PRESSURE = 10;

export const DEFAULT_VITALS = Object.freeze({
  rhythm: 'Sinusal',
  fc: 78,
  spo2: 97,
  sys: 128,
  dia: 76,
  /** Transition douce : le Scope passe progressivement d'un rythme à l'autre. */
  smooth: false,
});

/** Un code de synchronisation : exactement 4 chiffres. */
export const CODE_PATTERN = /^\d{4}$/;

export function isValidCode(code) {
  return typeof code === 'string' && CODE_PATTERN.test(code);
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function rhythmById(id) {
  return RHYTHMS.find((r) => r.id === id) ?? RHYTHMS[0];
}

/** Pression artérielle moyenne : (PAS + 2 × PAD) / 3. */
export function meanPressure(sys, dia) {
  return Math.round((sys + 2 * dia) / 3);
}

/** Applique la contrainte PAD ≤ PAS − 10 après bornage. */
export function normalizePressure(sys, dia) {
  const s = clamp(sys, LIMITS.sys.min, LIMITS.sys.max);
  const d = clamp(Math.min(dia, s - MIN_PULSE_PRESSURE), LIMITS.dia.min, LIMITS.dia.max);
  return { sys: s, dia: d };
}

const PATCH_KEYS = new Set(['rhythm', 'fc', 'spo2', 'sys', 'dia', 'smooth']);

/**
 * Valide une modification envoyée par le Pilote et renvoie les nouvelles
 * constantes, ou `null` si la modification est invalide.
 * Les nombres hors bornes sont ramenés dans les bornes ; tout le reste
 * (clé inconnue, type inattendu, rythme inconnu) invalide la modification.
 */
export function applyPatch(current, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return null;
  const keys = Object.keys(patch);
  if (keys.length === 0 || keys.some((k) => !PATCH_KEYS.has(k))) return null;

  const next = { ...current };
  if (Object.hasOwn(patch, 'rhythm')) {
    if (typeof patch.rhythm !== 'string' || !RHYTHM_IDS.has(patch.rhythm)) return null;
    next.rhythm = patch.rhythm;
  }
  if (Object.hasOwn(patch, 'smooth')) {
    if (typeof patch.smooth !== 'boolean') return null;
    next.smooth = patch.smooth;
  }
  for (const key of ['fc', 'spo2', 'sys', 'dia']) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    if (!Number.isInteger(value)) return null;
    next[key] = clamp(value, LIMITS[key].min, LIMITS[key].max);
  }
  return { ...next, ...normalizePressure(next.sys, next.dia) };
}

/** Seuils d'alarme du Scope, réglables par l'apprenant. */
export const DEFAULT_ALARM_LIMITS = Object.freeze({
  fcHigh: 120,
  fcLow: 50,
  spo2Low: 90,
  sysHigh: 160,
  sysLow: 90,
});

export const ALARM_LIMIT_RANGES = Object.freeze({
  fcHigh: Object.freeze({ min: 60, max: 250, step: 5 }),
  fcLow: Object.freeze({ min: 20, max: 120, step: 5 }),
  spo2Low: Object.freeze({ min: 70, max: 99, step: 1 }),
  sysHigh: Object.freeze({ min: 100, max: 250, step: 5 }),
  sysLow: Object.freeze({ min: 50, max: 150, step: 5 }),
});

/** Écart minimal entre un seuil haut et un seuil bas. */
const MIN_LIMIT_GAP = 10;

/**
 * Seuils valides à partir d'une saisie quelconque (stockage local, réglages) :
 * chaque valeur est bornée, un seuil bas reste sous le seuil haut.
 * Une valeur absente ou invalide reprend la valeur par défaut.
 */
export function sanitizeAlarmLimits(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  const limits = {};
  for (const [key, range] of Object.entries(ALARM_LIMIT_RANGES)) {
    const value = Object.hasOwn(source, key) ? source[key] : undefined;
    limits[key] = Number.isInteger(value) ? clamp(value, range.min, range.max) : DEFAULT_ALARM_LIMITS[key];
  }
  limits.fcLow = Math.min(limits.fcLow, limits.fcHigh - MIN_LIMIT_GAP);
  limits.sysLow = Math.min(limits.sysLow, limits.sysHigh - MIN_LIMIT_GAP);
  return limits;
}

/**
 * Alarmes de l'écran patient, par ordre de priorité.
 * `pressure` est la dernière mesure PNI (ou `null` si aucune).
 */
export function evaluateAlarms(vitals, { ecgOn, spOn, pressure, limits = DEFAULT_ALARM_LIMITS }) {
  const { rhythm, fc, spo2 } = vitals;
  const fcHigh = fc > limits.fcHigh;
  const fcLow = fc < limits.fcLow;
  // Sans ECG, l'oxymètre fournit encore le pouls : seuils FC actifs, mais pas de détection de TV.
  const fcMeasured = ecgOn || spOn;
  const fcAlarm = (ecgOn && rhythm === 'TV') || (fcMeasured && (fcHigh || fcLow));
  const spAlarm = spOn && spo2 < limits.spo2Low;
  const sysLow = pressure !== null && pressure.sys < limits.sysLow;
  const sysHigh = pressure !== null && pressure.sys > limits.sysHigh;
  const bpAlarm = sysLow || sysHigh;

  let text = '';
  let critical = false;
  if (ecgOn && rhythm === 'TV') {
    text = 'TV';
    critical = true;
  } else if (fcMeasured && fcHigh) text = 'FC haute';
  else if (fcMeasured && fcLow) text = 'FC basse';
  else if (spAlarm) text = 'SpO₂ basse';
  else if (sysLow) text = 'PNI basse';
  else if (sysHigh) text = 'PNI haute';

  return {
    text,
    critical,
    fcAlarm,
    fcCritical: ecgOn && rhythm === 'TV',
    spAlarm,
    bpAlarm,
  };
}

const CLOCK_PATTERN = /^\d{1,2}:\d{2}$/;

function isIntIn(value, { min, max }) {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Ce qu'affiche un Scope, renvoyé au Pilote : SpO₂ du moment (`null` si capteur
 * débranché) et dernière mesure PNI (`null` si aucune). Renvoie `null` si invalide.
 */
export function sanitizeDisplay(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { spo2, pressure } = raw;
  if (spo2 !== null && !isIntIn(spo2, LIMITS.spo2)) return null;
  if (pressure === null) return { spo2, pressure: null };
  if (pressure === undefined || typeof pressure !== 'object' || Array.isArray(pressure)) return null;
  const { sys, dia, time } = pressure;
  if (!isIntIn(sys, LIMITS.sys) || !isIntIn(dia, LIMITS.dia)) return null;
  if (typeof time !== 'string' || !CLOCK_PATTERN.test(time)) return null;
  return { spo2, pressure: { sys, dia, time } };
}
