/** Scope (écran patient) : affiche en direct les constantes réglées par le Pilote. */
import {
  ALARM_LIMIT_RANGES,
  DEFAULT_ALARM_LIMITS,
  DEFAULT_VITALS,
  applyPatch,
  evaluateAlarms,
  meanPressure,
  rhythmById,
  sanitizeAlarmLimits,
} from './shared/vitals.js';
import { openChannel } from './lib/channel.js';
import { playChime, startAlarm, stopAlarm, unlockAudio } from './lib/sounds.js';
import { storage } from './lib/storage.js';
import { SweepTrace, runMonitor } from './lib/trace.js';
import { Ramp } from './lib/ramp.js';
import { LiveSignal, staticSignal } from './lib/waveforms.js';
import {
  byId,
  clockText,
  cssVar,
  holdToRepeat,
  keepScreenAwake,
  prefersReducedMotion,
  setupFullscreen,
  showNotice,
} from './lib/ui.js';

const WINDOW_SEC = 6;
/** Rafraîchissement des valeurs affichées pendant une transition douce. */
const LIVE_REFRESH_MS = 200;
/** Mesure PNI : gonflage et dégonflage par paliers, puis courte analyse. */
const PNI_TICK_MS = 150;
const PNI_INFLATE_STEP = 8;
const PNI_DEFLATE_STEP = 4;
const PNI_ANALYSIS_MS = 700;
/** Après une coupure, combien de fois réessayer si le Pilote n'a pas encore rouvert la session. */
const MAX_WAITS_FOR_PILOT = 8;

const code = storage.getCode();
if (!code) {
  storage.setFlash('Saisissez le code à 4 chiffres affiché sur le Pilote.');
  location.replace('/');
  throw new Error('Code de synchronisation manquant');
}

const el = {
  code: byId('code'),
  linkState: byId('link-state'),
  alarm: byId('alarm'),
  alarmText: byId('alarm-text'),
  alarmMuted: byId('alarm-muted'),
  muteBtn: byId('mute-btn'),
  settingsBtn: byId('settings-btn'),
  drawer: byId('alarm-settings'),
  limitsReset: byId('limits-reset'),
  limitFcHigh: byId('limit-fc-high'),
  limitFcLow: byId('limit-fc-low'),
  limitSpLow: byId('limit-sp-low'),
  clock: byId('clock'),
  channelEcg: byId('channel-ecg'),
  channelSp: byId('channel-sp'),
  channelBp: byId('channel-bp'),
  rhythmLabel: byId('rhythm-label'),
  ecgCanvas: byId('ecg-trace'),
  ecgFlat: byId('ecg-flat'),
  plethCanvas: byId('pleth-trace'),
  plethFlat: byId('pleth-flat'),
  heart: byId('heart'),
  fcValue: byId('fc-value'),
  spValue: byId('sp-value'),
  ecgSwitch: byId('ecg-switch'),
  ecgState: byId('ecg-state'),
  spSwitch: byId('sp-switch'),
  spState: byId('sp-state'),
  pniValue: byId('pni-value'),
  pniMean: byId('pni-mean'),
  pniCuff: byId('pni-cuff'),
  pniCuffLabel: byId('pni-cuff-label'),
  pniTime: byId('pni-time'),
  pniBtn: byId('pni-btn'),
  cuffSound: byId('cuff-sound'),
  pniLabel: byId('pni-label'),
  pniIconStart: byId('pni-icon-start'),
  pniIconStop: byId('pni-icon-stop'),
};

let vitals = { ...DEFAULT_VITALS };
let ecgOn = true;
let spOn = true;
let muted = false;
let limits = storage.getAlarmLimits();
const pni = { running: false, cuff: 0, last: null, timer: 0, hold: 0 };
let link = 'connecting';
let pilotPresent = true;
let everJoined = false;
let vitalsReceived = false;
let waitsForPilot = 0;

el.code.textContent = code;

// ——— Courbes ———
const signal = new LiveSignal(vitals);
const ecgTrace = new SweepTrace(el.ecgCanvas, {
  color: cssVar('--teal'),
  windowSec: WINDOW_SEC,
  sample: (t) => signal.ecg(t),
});
const plethTrace = new SweepTrace(el.plethCanvas, {
  color: cssVar('--amber'),
  windowSec: WINDOW_SEC,
  sample: (t) => signal.pleth(t),
});

function pulseHeart(beat) {
  el.heart.animate(
    [
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'scale(1.28)', opacity: 1, offset: 0.12 },
      { transform: 'scale(1)', opacity: 0.55, offset: 0.4 },
      { transform: 'scale(1)', opacity: 0.55 },
    ],
    { duration: Math.min(800, beat.rr * 1000), easing: 'ease-out', fill: 'forwards' },
  );
}

if (!prefersReducedMotion) {
  runMonitor({
    signal,
    traces: [ecgTrace, plethTrace],
    onBeat: (beat) => {
      if (ecgOn) pulseHeart(beat);
    },
  });
}

function drawStillTraces() {
  const still = staticSignal(signal.displayRhythm, signal.displayFc, WINDOW_SEC);
  ecgTrace.drawStatic(still.ecg);
  plethTrace.drawStatic(still.pleth);
}

function updateTraces() {
  ecgTrace.enabled = ecgOn;
  plethTrace.enabled = spOn;
  if (!ecgOn) ecgTrace.clear();
  if (!spOn) plethTrace.clear();
  if (prefersReducedMotion) drawStillTraces();
}

/**
 * Saturation en transition douce : entre 0,5 et 3 % par seconde (désaturation ou
 * récupération réalistes), plus lente à l'approche de la cible.
 */
const spo2Ramp = new Ramp(vitals.spo2, { timeConstant: 4, minRate: 0.5, maxRate: 3 });

/** Constantes telles qu'affichées à cet instant (fréquence, rythme et SpO₂ en transition). */
function liveVitals() {
  return { ...vitals, fc: signal.displayFc, rhythm: signal.displayRhythm, spo2: spo2Ramp.display };
}

// ——— Affichage ———
function render() {
  const live = liveVitals();
  el.rhythmLabel.textContent = rhythmById(live.rhythm).scope;
  el.rhythmLabel.hidden = !ecgOn;
  el.ecgFlat.hidden = ecgOn;
  el.plethFlat.hidden = spOn;
  el.heart.style.visibility = ecgOn ? 'visible' : 'hidden';

  el.fcValue.textContent = ecgOn ? String(live.fc) : '– – –';
  el.fcValue.toggleAttribute('data-off', !ecgOn);
  el.spValue.textContent = spOn ? String(live.spo2) : '– – –';
  el.spValue.toggleAttribute('data-off', !spOn);

  el.ecgSwitch.setAttribute('aria-checked', String(ecgOn));
  el.ecgState.textContent = ecgOn ? 'On' : 'Off';
  el.spSwitch.setAttribute('aria-checked', String(spOn));
  el.spState.textContent = spOn ? 'On' : 'Off';

  renderPni();
  renderAlarms();
}

function renderPni() {
  el.pniValue.hidden = pni.running;
  el.pniMean.hidden = pni.running;
  el.pniCuff.hidden = !pni.running;
  el.pniCuffLabel.hidden = !pni.running;
  if (pni.last) {
    el.pniValue.textContent = `${pni.last.sys}/${pni.last.dia}`;
    el.pniMean.textContent = `(${meanPressure(pni.last.sys, pni.last.dia)})`;
    el.pniTime.textContent = pni.last.time;
  }
  el.pniCuff.textContent = String(pni.cuff);
  el.pniLabel.textContent = pni.running ? 'Stop' : 'Start';
  el.pniBtn.toggleAttribute('data-running', pni.running);
  el.pniBtn.setAttribute(
    'aria-label',
    pni.running ? 'Arrêter la mesure de pression' : 'Lancer une mesure de pression',
  );
  el.pniIconStart.toggleAttribute('hidden', pni.running);
  el.pniIconStop.toggleAttribute('hidden', !pni.running);
}

function renderAlarms() {
  const alarms = evaluateAlarms(liveVitals(), { ecgOn, spOn, pressure: pni.last, limits });
  setAlarm(el.channelEcg, alarms.fcAlarm ? (alarms.fcCritical ? 'critical' : 'warning') : null);
  setAlarm(el.channelSp, alarms.spAlarm ? 'warning' : null);
  setAlarm(el.channelBp, alarms.bpAlarm ? 'warning' : null);
  if (el.alarmText.textContent !== alarms.text) el.alarmText.textContent = alarms.text;
  el.alarm.hidden = alarms.text === '';
  el.alarm.dataset.level = alarms.critical ? 'critical' : 'warning';

  const active = alarms.text !== '';
  el.alarmMuted.hidden = !muted;
  el.muteBtn.toggleAttribute('data-ringing', active && !muted);
  updateAlarmSound(active, alarms.critical);
}

function setAlarm(node, level) {
  if (level) node.dataset.alarm = level;
  else delete node.dataset.alarm;
}

function renderLink() {
  let text = '';
  if (link === 'offline' || link === 'connecting') text = everJoined ? 'Reconnexion…' : 'Connexion…';
  else if (link === 'online' && !pilotPresent) text = 'Pilote absent';
  if (el.linkState.textContent !== text) el.linkState.textContent = text;
}

function setVitals(raw) {
  const next = applyPatch(DEFAULT_VITALS, raw);
  if (!next) return;
  vitals = next;
  // Première réception : on affiche l'état tel quel, sans transition depuis les valeurs par défaut.
  signal.set(vitals, { immediate: !vitalsReceived });
  spo2Ramp.set(vitals.spo2, { smooth: vitals.smooth, immediate: !vitalsReceived });
  vitalsReceived = true;
  updateTraces();
  render();
}

// Pendant une transition douce, fréquence, rythme et saturation affichés évoluent seuls.
let shownFc = null;
let shownRhythm = null;
let shownSpo2 = null;
setInterval(() => {
  const now = performance.now() / 1000;
  signal.update(now);
  spo2Ramp.update(now);
  if (
    signal.displayFc === shownFc &&
    signal.displayRhythm === shownRhythm &&
    spo2Ramp.display === shownSpo2
  ) {
    return;
  }
  shownFc = signal.displayFc;
  shownRhythm = signal.displayRhythm;
  shownSpo2 = spo2Ramp.display;
  if (prefersReducedMotion) drawStillTraces();
  render();
}, LIVE_REFRESH_MS);

// ——— Interrupteurs des capteurs ———
el.ecgSwitch.addEventListener('click', () => {
  ecgOn = !ecgOn;
  if (ecgOn) ecgTrace.restart();
  updateTraces();
  render();
});
el.spSwitch.addEventListener('click', () => {
  spOn = !spOn;
  if (spOn) plethTrace.restart();
  updateTraces();
  render();
});

// ——— Son des alarmes et bouton Silence ———
function updateAlarmSound(active, critical) {
  if (active && !muted) startAlarm(critical ? 'critical' : 'warning');
  else stopAlarm();
}

// Le navigateur n'autorise le son qu'après un premier geste : chaque toucher le déverrouille.
document.addEventListener('pointerdown', () => unlockAudio(), { capture: true });

el.muteBtn.addEventListener('click', () => {
  muted = !muted;
  el.muteBtn.setAttribute('aria-pressed', String(muted));
  el.muteBtn.title = muted ? 'Rétablir le son des alarmes' : 'Couper le son des alarmes';
  renderAlarms();
});

// ——— Volet de réglage des alarmes ———
const limitRows = [...el.drawer.querySelectorAll('[data-limit]')];
limitRows.forEach((row, index) => row.style.setProperty('--i', String(index)));
el.drawer.querySelectorAll('.limit-group').forEach((group, index) => {
  group.style.setProperty('--g', String(index));
});

function renderLimits(changedKey = null, direction = 0) {
  for (const row of limitRows) {
    const key = row.dataset.limit;
    const output = row.querySelector('.limit__value');
    const text = String(limits[key]);
    if (output.textContent === text) continue;
    output.textContent = text;
    if (key === changedKey && !prefersReducedMotion) {
      output.animate(
        [
          { transform: `translateY(${direction > 0 ? 45 : -45}%)`, opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
  }
  el.limitFcHigh.textContent = String(limits.fcHigh);
  el.limitFcLow.textContent = String(limits.fcLow);
  el.limitSpLow.textContent = String(limits.spo2Low);
}

function changeLimit(key, direction) {
  const next = sanitizeAlarmLimits({
    ...limits,
    [key]: limits[key] + direction * ALARM_LIMIT_RANGES[key].step,
  });
  if (next[key] === limits[key]) return;
  limits = next;
  storage.setAlarmLimits(limits);
  renderLimits(key, direction);
  renderAlarms();
}

for (const row of limitRows) {
  for (const button of row.querySelectorAll('[data-dir]')) {
    holdToRepeat(button, () => changeLimit(row.dataset.limit, Number(button.dataset.dir)));
  }
}

el.limitsReset.addEventListener('click', () => {
  limits = { ...DEFAULT_ALARM_LIMITS };
  storage.setAlarmLimits(limits);
  renderLimits();
  renderAlarms();
});

function openDrawer() {
  el.drawer.classList.remove('is-closing');
  if (!el.drawer.open) el.drawer.showModal();
}

function closeDrawer() {
  const drawer = el.drawer;
  if (!drawer.open || drawer.classList.contains('is-closing')) return;
  if (prefersReducedMotion) {
    drawer.close();
    return;
  }
  const panel = drawer.querySelector('.drawer__panel');
  const finish = () => {
    clearTimeout(fallback);
    panel.removeEventListener('animationend', onEnd);
    drawer.classList.remove('is-closing');
    drawer.close();
  };
  const onEnd = (event) => {
    if (event.target === panel) finish();
  };
  const fallback = setTimeout(finish, 600);
  panel.addEventListener('animationend', onEnd);
  drawer.classList.add('is-closing');
}

el.settingsBtn.addEventListener('click', openDrawer);
el.drawer.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeDrawer();
});
el.drawer.addEventListener('click', (event) => {
  // Un toucher à côté du panneau (sur le voile) ferme le volet.
  if (event.target === el.drawer) closeDrawer();
});
for (const button of el.drawer.querySelectorAll('[data-close]')) {
  button.addEventListener('click', closeDrawer);
}

// ——— Son du brassard (repris du moniteur Dinamap) ———
// Lancé au début du gonflage, il se termine seul ; « Stop » le coupe aussitôt.
function playCuffSound() {
  const sound = el.cuffSound;
  sound.currentTime = 0;
  sound.play().catch(() => {
    // Lecture refusée (son coupé, navigateur restrictif) : la mesure continue sans bruit.
  });
}

function stopCuffSound() {
  el.cuffSound.pause();
  el.cuffSound.currentTime = 0;
}

// ——— PNI façon Dinamap : gonflage au-dessus de la systolique, dégonflage par paliers ———
function pniStart() {
  unlockAudio(); // pendant le geste : le carillon de fin pourra sonner sur mobile
  playCuffSound();
  const target = Math.max(150, vitals.sys + 35);
  let cuff = 0;
  let inflating = true;
  clearInterval(pni.timer);
  clearTimeout(pni.hold);
  pni.running = true;
  pni.cuff = 0;
  pni.timer = setInterval(() => {
    if (inflating) {
      cuff = Math.min(target, cuff + PNI_INFLATE_STEP);
      if (cuff >= target) inflating = false;
    } else {
      cuff -= PNI_DEFLATE_STEP;
    }
    if (!inflating && cuff <= vitals.dia - 10) {
      clearInterval(pni.timer);
      // Courte analyse avant l'affichage, comme un vrai moniteur.
      pni.hold = setTimeout(pniDone, PNI_ANALYSIS_MS);
      return;
    }
    pni.cuff = Math.max(0, Math.round(cuff));
    el.pniCuff.textContent = String(pni.cuff);
  }, PNI_TICK_MS);
  renderPni();
}

function pniDone() {
  pni.running = false;
  pni.cuff = 0;
  pni.last = { sys: vitals.sys, dia: vitals.dia, time: clockText() };
  renderPni();
  renderAlarms();
  playChime();
}

function pniStop() {
  stopCuffSound();
  clearInterval(pni.timer);
  clearTimeout(pni.hold);
  pni.running = false;
  pni.cuff = 0;
  renderPni();
}

el.pniBtn.addEventListener('click', () => (pni.running ? pniStop() : pniStart()));

// ——— Horloge ———
function tickClock() {
  const text = clockText();
  if (el.clock.textContent !== text) el.clock.textContent = text;
}
tickClock();
setInterval(tickClock, 5000);

// ——— Connexion ———
const channel = openChannel({
  role: 'scope',
  join: () => ({ code }),
  onJoined(msg) {
    everJoined = true;
    waitsForPilot = 0;
    setVitals(msg.vitals);
  },
  onState: setVitals,
  onPresence(msg) {
    pilotPresent = Boolean(msg.pilot);
    renderLink();
  },
  onLink(state) {
    link = state;
    renderLink();
  },
  onError(error) {
    // Après un redémarrage du serveur, le Scope peut revenir avant le Pilote : on patiente.
    if (error === 'unknown-code' && everJoined && waitsForPilot < MAX_WAITS_FOR_PILOT) {
      waitsForPilot += 1;
      pilotPresent = false;
      return false;
    }
    showNotice(error, { code, onRetry: () => channel.retry() });
    return true;
  },
});

renderLimits();
updateTraces();
render();
renderLink();
keepScreenAwake();
setupFullscreen();
