/**
 * Moniteur Dinamap (PNI + SpO₂) : réglages et alarmes, partagés avec le navigateur
 * (/js/shared/dinamap.js). Comme `vitals.js`, aucune API propre à Node.js.
 *
 * Fonctionnement repris du moniteur d'Aerosgnu :
 * - pouls et SpO₂ surveillés en continu quand le capteur SpO₂ est branché ;
 * - sans capteur SpO₂, le pouls affiché vient de la dernière mesure PNI ;
 * - la pression n'est jugée qu'au moment de sa mesure : l'alarme dure jusqu'à la
 *   mesure suivante ou jusqu'à ce qu'on l'acquitte (touche Arrêt).
 */
import { ALARM_LIMIT_RANGES, DEFAULT_ALARM_LIMITS, sanitizeAlarmLimits } from './vitals.js';

/** Intervalles proposés pour le cycle automatique de PNI (minutes). */
export const CYCLE_INTERVALS = Object.freeze([1, 2, 3, 5, 10, 15, 30, 60]);

export const DEFAULT_DINAMAP_SETTINGS = Object.freeze({
  limits: DEFAULT_ALARM_LIMITS,
  cycle: 2,
  pulseTone: true,
});

/**
 * Entrées du menu de l'appareil (touche Menu, puis + / −), dans l'ordre de défilement.
 * `limit` : clé d'un seuil d'alarme (bornes et pas dans ALARM_LIMIT_RANGES).
 */
export const DINAMAP_MENU = Object.freeze([
  Object.freeze({ id: 'cycle', label: 'Cycle automatique', unit: 'min' }),
  Object.freeze({ id: 'fcHigh', limit: true, label: 'Alarme pouls haut', unit: 'bpm' }),
  Object.freeze({ id: 'fcLow', limit: true, label: 'Alarme pouls bas', unit: 'bpm' }),
  Object.freeze({ id: 'spo2Low', limit: true, label: 'Alarme SpO₂ basse', unit: '%' }),
  Object.freeze({ id: 'sysHigh', limit: true, label: 'Alarme systolique haute', unit: 'mmHg' }),
  Object.freeze({ id: 'sysLow', limit: true, label: 'Alarme systolique basse', unit: 'mmHg' }),
  Object.freeze({ id: 'pulseTone', label: 'Bip de pouls', unit: '' }),
]);

/** Réglages valides à partir d'une saisie quelconque (stockage local). */
export function sanitizeDinamapSettings(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    limits: sanitizeAlarmLimits(source.limits),
    cycle: CYCLE_INTERVALS.includes(source.cycle) ? source.cycle : DEFAULT_DINAMAP_SETTINGS.cycle,
    pulseTone: typeof source.pulseTone === 'boolean' ? source.pulseTone : DEFAULT_DINAMAP_SETTINGS.pulseTone,
  };
}

/**
 * Applique un appui sur + (direction 1) ou − (direction −1) à l'entrée `id` du menu.
 * Renvoie de nouveaux réglages (identiques si la valeur est déjà en butée).
 */
export function stepDinamapSetting(settings, id, direction) {
  if (id === 'cycle') {
    const index = CYCLE_INTERVALS.indexOf(settings.cycle);
    const next = Math.min(CYCLE_INTERVALS.length - 1, Math.max(0, index + direction));
    return { ...settings, cycle: CYCLE_INTERVALS[next] };
  }
  // + allume, − éteint (un appui long ne fait donc pas clignoter le réglage).
  if (id === 'pulseTone') return { ...settings, pulseTone: direction > 0 };
  if (!Object.hasOwn(ALARM_LIMIT_RANGES, id)) return settings;
  const limits = sanitizeAlarmLimits({
    ...settings.limits,
    [id]: settings.limits[id] + direction * ALARM_LIMIT_RANGES[id].step,
  });
  return { ...settings, limits };
}

/**
 * Alarmes de l'appareil, par ordre de priorité (même ordre que le Scope).
 * - `pulse` : pouls à juger (`null` s'il n'est pas mesuré) ;
 * - `spo2` : saturation affichée (`null` si le capteur n'est pas branché) ;
 * - `pressure` : dernière mesure PNI non acquittée (`null` sinon).
 */
export function evaluateDinamapAlarms({ pulse, spo2, pressure, limits = DEFAULT_ALARM_LIMITS }) {
  const pulseHigh = pulse !== null && pulse > limits.fcHigh;
  const pulseLow = pulse !== null && pulse < limits.fcLow;
  const spAlarm = spo2 !== null && spo2 < limits.spo2Low;
  const sysHigh = pressure !== null && pressure.sys > limits.sysHigh;
  const sysLow = pressure !== null && pressure.sys < limits.sysLow;

  let text = '';
  if (pulseHigh) text = 'Pouls haut';
  else if (pulseLow) text = 'Pouls bas';
  else if (spAlarm) text = 'SpO₂ basse';
  else if (sysLow) text = 'PNI basse';
  else if (sysHigh) text = 'PNI haute';

  return { text, pulseAlarm: pulseHigh || pulseLow, spAlarm, bpAlarm: sysHigh || sysLow };
}
