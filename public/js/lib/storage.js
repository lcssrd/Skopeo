/**
 * Stockage local tolérant aux erreurs (navigation privée, quota, stockage désactivé).
 * - le code courant vit dans sessionStorage (propre à l'onglet, survit au rechargement) ;
 * - le jeton du Pilote vit dans localStorage pour reprendre la main sur le même appareil.
 */
import { isValidCode, sanitizeAlarmLimits } from '../shared/vitals.js';
import { sanitizeDinamapSettings } from '../shared/dinamap.js';

const CODE_KEY = 'skopeo.code';
const PILOT_KEY = 'skopeo.pilot';
const FLASH_KEY = 'skopeo.flash';
const LIMITS_KEY = 'skopeo.alarmLimits';
const DINAMAP_KEY = 'skopeo.dinamap';
const MAX_TOKENS = 5;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function attempt(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function readTokens() {
  const raw = attempt(() => localStorage.getItem(PILOT_KEY));
  const list = attempt(() => JSON.parse(raw ?? '[]'), []);
  return Array.isArray(list)
    ? list.filter(
        (e) => e && isValidCode(e.code) && typeof e.token === 'string' && TOKEN_PATTERN.test(e.token),
      )
    : [];
}

export const storage = {
  getCode() {
    const code = attempt(() => sessionStorage.getItem(CODE_KEY));
    return isValidCode(code) ? code : null;
  },
  setCode(code) {
    attempt(() => sessionStorage.setItem(CODE_KEY, code));
  },
  clearCode() {
    attempt(() => sessionStorage.removeItem(CODE_KEY));
  },

  getPilotToken(code) {
    return readTokens().find((e) => e.code === code)?.token ?? null;
  },
  setPilotToken(code, token) {
    const list = [{ code, token }, ...readTokens().filter((e) => e.code !== code)].slice(0, MAX_TOKENS);
    attempt(() => localStorage.setItem(PILOT_KEY, JSON.stringify(list)));
  },

  /** Seuils d'alarme de cet écran Scope (propres à l'appareil). */
  getAlarmLimits() {
    const raw = attempt(() => localStorage.getItem(LIMITS_KEY));
    return sanitizeAlarmLimits(attempt(() => JSON.parse(raw ?? 'null')));
  },
  setAlarmLimits(limits) {
    attempt(() => localStorage.setItem(LIMITS_KEY, JSON.stringify(limits)));
  },

  /** Réglages du moniteur Dinamap de cet appareil (seuils, cycle PNI, bip de pouls). */
  getDinamapSettings() {
    const raw = attempt(() => localStorage.getItem(DINAMAP_KEY));
    return sanitizeDinamapSettings(attempt(() => JSON.parse(raw ?? 'null')));
  },
  setDinamapSettings(settings) {
    attempt(() => localStorage.setItem(DINAMAP_KEY, JSON.stringify(settings)));
  },

  /** Message à afficher une fois sur la page suivante. */
  setFlash(text) {
    attempt(() => sessionStorage.setItem(FLASH_KEY, text));
  },
  takeFlash() {
    const text = attempt(() => sessionStorage.getItem(FLASH_KEY));
    attempt(() => sessionStorage.removeItem(FLASH_KEY));
    return typeof text === 'string' ? text.slice(0, 200) : null;
  },
};
