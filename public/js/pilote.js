/** Pilote (formateur) : règle les constantes affichées sur les écrans patients (Scope, Dinamap). */
import {
  DEFAULT_VITALS,
  LIMITS,
  applyPatch,
  meanPressure,
  rhythmById,
  sanitizeDisplay,
} from './shared/vitals.js';
import { openChannel } from './lib/channel.js';
import { storage } from './lib/storage.js';
import { SweepTrace, runMonitor } from './lib/trace.js';
import { LiveSignal, ecgPath, staticSignal } from './lib/waveforms.js';
import {
  byId,
  cssVar,
  holdToRepeat,
  keepScreenAwake,
  prefersReducedMotion,
  setupFullscreen,
  showNotice,
} from './lib/ui.js';

const SEND_INTERVAL_MS = 50;
const PREVIEW_WINDOW_SEC = 4;

const el = {
  code: byId('code'),
  statusDot: byId('status-dot'),
  statusText: byId('status-text'),
  previewRhythm: byId('preview-rhythm'),
  previewFc: byId('preview-fc'),
  previewTarget: byId('preview-target'),
  smoothSwitch: byId('smooth-switch'),
  fcValue: byId('fc-value'),
  fcRange: byId('fc-range'),
  spValue: byId('sp-value'),
  spRange: byId('sp-range'),
  spTarget: byId('sp-target'),
  bpValue: byId('bp-value'),
  bpMean: byId('bp-mean'),
  sysValue: byId('sys-value'),
  diaValue: byId('dia-value'),
  chips: [...document.querySelectorAll('[data-rhythm]')],
};

let vitals = { ...DEFAULT_VITALS };
let code = storage.getCode();
let synced = false;
let link = 'connecting';
let scopes = 0;
/** Ce qu'affichent les écrans patients (SpO₂ du moment, dernière PNI), ou `null` sans écran. */
let scopeDisplay = null;

// ——— Aperçu de l'écran patient ———
const signal = new LiveSignal(vitals);
const preview = new SweepTrace(byId('preview-trace'), {
  color: cssVar('--teal'),
  lineWidth: 2.4,
  windowSec: PREVIEW_WINDOW_SEC,
  sample: (t) => signal.ecg(t),
});
if (!prefersReducedMotion) runMonitor({ signal, traces: [preview] });

function drawStillPreview() {
  const still = staticSignal(signal.displayRhythm, signal.displayFc, PREVIEW_WINDOW_SEC);
  preview.drawStatic(still.ecg);
}

/** L'aperçu montre ce que voit le Scope, transition douce comprise. */
function renderLivePreview() {
  el.previewRhythm.textContent = rhythmById(signal.displayRhythm).scope;
  el.previewFc.textContent = String(signal.displayFc);
  const ramping = signal.displayFc !== vitals.fc;
  el.previewTarget.hidden = !ramping;
  if (ramping) {
    const pending = signal.pendingRhythm;
    el.previewTarget.textContent = pending
      ? `→ ${vitals.fc} puis ${rhythmById(pending).label}`
      : `→ ${vitals.fc}`;
  }
}

function updatePreview({ immediate = false } = {}) {
  signal.set(vitals, { immediate });
  if (prefersReducedMotion) drawStillPreview();
  renderLivePreview();
}

let shownFc = null;
let shownRhythm = null;
setInterval(() => {
  signal.update(performance.now() / 1000);
  if (signal.displayFc === shownFc && signal.displayRhythm === shownRhythm) return;
  shownFc = signal.displayFc;
  shownRhythm = signal.displayRhythm;
  if (prefersReducedMotion) drawStillPreview();
  renderLivePreview();
}, 200);

// ——— Affichage ———
function render({ immediate = false } = {}) {
  for (const chip of el.chips) {
    chip.setAttribute('aria-pressed', String(chip.dataset.rhythm === vitals.rhythm));
  }
  el.smoothSwitch.setAttribute('aria-checked', String(vitals.smooth));

  el.fcValue.textContent = String(vitals.fc);
  if (el.fcRange.valueAsNumber !== vitals.fc) el.fcRange.value = String(vitals.fc);
  el.fcRange.setAttribute('aria-valuetext', `${vitals.fc} battements par minute`);

  if (el.spRange.valueAsNumber !== vitals.spo2) el.spRange.value = String(vitals.spo2);
  el.spRange.setAttribute('aria-valuetext', `${vitals.spo2} %`);
  el.sysValue.textContent = String(vitals.sys);
  el.diaValue.textContent = String(vitals.dia);
  renderShown();

  updatePreview({ immediate });
}

/**
 * Grands chiffres SpO₂ et tension : ce qu'affichent les écrans patients (saturation du
 * moment, dernière PNI prise, voir `mergeDisplays`). Sans écran, ils montrent les réglages.
 */
function renderShown() {
  let spo2 = vitals.spo2;
  let pressure = { sys: vitals.sys, dia: vitals.dia };
  let bpNote = `PAM ${meanPressure(vitals.sys, vitals.dia)}`;
  if (scopeDisplay) {
    spo2 = scopeDisplay.spo2;
    pressure = scopeDisplay.pressure;
    bpNote = pressure
      ? `PAM ${meanPressure(pressure.sys, pressure.dia)} · ${pressure.time}`
      : 'Aucune mesure';
  }

  el.spValue.textContent = spo2 === null ? '– – –' : String(spo2);
  el.spValue.toggleAttribute('data-off', spo2 === null);
  el.spTarget.hidden = spo2 === vitals.spo2;
  el.spTarget.textContent = `→ ${vitals.spo2}`;

  el.bpValue.textContent = pressure ? `${pressure.sys}/${pressure.dia}` : '– – –/– – –';
  el.bpValue.toggleAttribute('data-off', !pressure);
  el.bpMean.textContent = bpNote;
}

function renderStatus() {
  let state = 'idle';
  // Écrans patients : Scope et Dinamap.
  let text = 'Aucun écran connecté';
  if (link !== 'online') {
    state = 'wait';
    text = link === 'stopped' ? 'Déconnecté' : 'Reconnexion…';
  } else if (scopes === 1) {
    state = 'live';
    text = '1 écran connecté';
  } else if (scopes > 1) {
    state = 'live';
    text = `${scopes} écrans connectés`;
  }
  el.statusDot.dataset.state = state;
  el.statusText.textContent = text;
}

// ——— Envoi des réglages (regroupés, 20 envois/s au plus) ———
let pending = false;
let lastSent = 0;
let sendTimer = 0;

function flush() {
  sendTimer = 0;
  if (!pending) return;
  // Hors ligne, rien n'est perdu : l'état complet est renvoyé à la reconnexion.
  channel.send({ type: 'update', vitals });
  pending = false;
  lastSent = performance.now();
}

function queueSend() {
  if (!synced) return;
  pending = true;
  const wait = SEND_INTERVAL_MS - (performance.now() - lastSent);
  if (wait <= 0) flush();
  else if (!sendTimer) sendTimer = setTimeout(flush, wait);
}

function change(patch) {
  const next = applyPatch(vitals, patch);
  if (!next) return;
  vitals = next;
  render();
  queueSend();
}

// ——— Commandes ———
for (const chip of el.chips) {
  const rhythm = rhythmById(chip.dataset.rhythm);
  chip.querySelector('path').setAttribute('d', ecgPath(rhythm.id, rhythm.fc, 3));
  chip.addEventListener('click', () => change({ rhythm: rhythm.id, fc: rhythm.fc }));
}

for (const button of document.querySelectorAll('[data-step]')) {
  const key = button.dataset.step;
  const direction = Number(button.dataset.dir);
  holdToRepeat(button, () => change({ [key]: vitals[key] + direction * LIMITS[key].step }));
}

el.fcRange.addEventListener('input', () => change({ fc: el.fcRange.valueAsNumber }));
el.spRange.addEventListener('input', () => change({ spo2: el.spRange.valueAsNumber }));
el.smoothSwitch.addEventListener('click', () => change({ smooth: !vitals.smooth }));

// ——— Connexion ———
const channel = openChannel({
  role: 'pilot',
  join: () => ({ code, token: code ? storage.getPilotToken(code) : null }),
  onJoined(msg) {
    code = msg.code;
    storage.setCode(code);
    if (msg.token) storage.setPilotToken(code, msg.token);
    el.code.textContent = code;
    scopeDisplay = sanitizeDisplay(msg.display);
    renderShown();
    if (synced) {
      // Reconnexion : nos réglages font foi (le serveur a pu redémarrer).
      channel.send({ type: 'update', vitals });
    } else {
      synced = true;
      const next = applyPatch(DEFAULT_VITALS, msg.vitals);
      if (next) vitals = next;
      render({ immediate: true });
      requestAnimationFrame(() => document.querySelector('.pilot')?.setAttribute('data-synced', ''));
    }
  },
  onPresence(msg) {
    scopes = Number.isInteger(msg.scopes) ? msg.scopes : 0;
    renderStatus();
  },
  onDisplay(display) {
    scopeDisplay = sanitizeDisplay(display);
    renderShown();
  },
  onLink(state) {
    link = state;
    renderStatus();
  },
  onError(error) {
    // Code d'une autre séance ou inconnu : on l'oublie, pour que l'accueil propose
    // aussitôt de créer une nouvelle séance (code vide).
    if (error === 'pilot-taken' || error === 'unknown-code') storage.clearCode();
    showNotice(error, { code: code ?? '', role: 'pilot', onRetry: () => channel.retry() });
    return true;
  },
});

render();
renderStatus();
keepScreenAwake();
setupFullscreen();
