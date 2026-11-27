/**
 * Dinamap : moniteur de signes vitaux (PNI + SpO₂) relié au Pilote, qui se manipule
 * comme un appareil réel. Fonctionnement repris du moniteur d'Aerosgnu :
 * - SpO₂ : brancher le capteur (touche SpO₂ ou prise), recherche du pouls 3 s, puis
 *   saturation, pouls (variation physiologique de ±1 bpm), bargraphe et bip de pouls ;
 * - PNI : mesure unique (touche PNI ou prise du brassard) ou cycle automatique,
 *   pression du brassard affichée pendant la mesure, temps écoulé depuis la dernière ;
 * - alarmes : sons d'alarme de Skopéo, touche Silence, seuils réglables (touche Menu).
 */
import { DEFAULT_VITALS, applyPatch, meanPressure } from './shared/vitals.js';
import { DINAMAP_MENU, evaluateDinamapAlarms, stepDinamapSetting } from './shared/dinamap.js';
import { openChannel } from './lib/channel.js';
import { Ramp } from './lib/ramp.js';
import { SegmentDisplay } from './lib/segments.js';
import { playChime, playPulseBeep, startAlarm, stopAlarm, unlockAudio } from './lib/sounds.js';
import { storage } from './lib/storage.js';
import { runMonitor } from './lib/trace.js';
import { LiveSignal } from './lib/waveforms.js';
import {
  byId,
  clockText,
  holdToRepeat,
  keepScreenAwake,
  prefersReducedMotion,
  setupFullscreen,
  showNotice,
} from './lib/ui.js';

const LIVE_REFRESH_MS = 200;
/** Recherche du pouls après le branchement du capteur SpO₂. */
const SPO2_SEARCH_MS = 3000;
/** Variation physiologique du pouls affiché (±1 bpm). */
const PULSE_JITTER_MS = 5000;
const SELF_TEST_MS = 1300;
const MENU_TIMEOUT_MS = 12_000;
/** Le bip et le témoin de pouls suivent l'onde de pouls, ~0,3 s après le QRS. */
const PULSE_DELAY_S = 0.3;
const BEAT_FLASH_MS = 140;
const BAR_SEGMENTS = 10;
/** Mesure PNI (comme sur le Scope) : gonflage, dégonflage par paliers, courte analyse. */
const PNI_TICK_MS = 150;
const PNI_INFLATE_STEP = 8;
const PNI_DEFLATE_STEP = 4;
const PNI_ANALYSIS_MS = 700;
/** Après une coupure, combien de fois réessayer si le Pilote n'a pas encore rouvert la session. */
const MAX_WAITS_FOR_PILOT = 8;
const NO_ALARM = Object.freeze({ text: '', pulseAlarm: false, spAlarm: false, bpAlarm: false });

const code = storage.getCode();
if (!code) {
  storage.setFlash('Saisissez le code à 4 chiffres affiché sur le Pilote.');
  location.replace('/');
  throw new Error('Code de synchronisation manquant');
}

const el = {
  code: byId('code'),
  linkState: byId('link-state'),
  device: byId('device'),
  lightbar: byId('lightbar'),
  glass: byId('glass'),
  modeText: byId('mode-text'),
  alarm: byId('alarm'),
  alarmText: byId('alarm-text'),
  alarmMuted: byId('alarm-muted'),
  clock: byId('clock'),
  fieldSys: byId('field-sys'),
  fieldDia: byId('field-dia'),
  fieldMap: byId('field-map'),
  fieldPulse: byId('field-pulse'),
  fieldSpo2: byId('field-spo2'),
  histName: byId('hist-name'),
  histFoot: byId('hist-foot'),
  pulseFoot: byId('pulse-foot'),
  beat: byId('beat'),
  bar: byId('bar'),
  menu: byId('menu'),
  menuStep: byId('menu-step'),
  menuLabel: byId('menu-label'),
  menuUnit: byId('menu-unit'),
  keySilence: byId('key-silence'),
  keyStop: byId('key-stop'),
  keyMenu: byId('key-menu'),
  keyPlus: byId('key-plus'),
  keyMinus: byId('key-minus'),
  keyPni: byId('key-pni'),
  keyCycle: byId('key-cycle'),
  keySpo2: byId('key-spo2'),
  keyPower: byId('key-power'),
  ledSilence: byId('led-silence'),
  ledMenu: byId('led-menu'),
  ledPni: byId('led-pni'),
  ledCycle: byId('led-cycle'),
  ledSpo2: byId('led-spo2'),
  ledPower: byId('led-power'),
  portSpo2: byId('port-spo2'),
  portPni: byId('port-pni'),
  cuffSound: byId('cuff-sound'),
};

const screens = {
  sys: new SegmentDisplay(byId('seg-sys'), { label: 'Systolique' }),
  dia: new SegmentDisplay(byId('seg-dia'), { label: 'Diastolique' }),
  map: new SegmentDisplay(byId('seg-map'), { label: 'PAM ou pression du brassard' }),
  hist: new SegmentDisplay(byId('seg-hist'), { label: 'Minutes' }),
  pulse: new SegmentDisplay(byId('seg-pulse'), { label: 'Pouls' }),
  spo2: new SegmentDisplay(byId('seg-spo2'), { label: 'SpO₂' }),
  menu: new SegmentDisplay(byId('seg-menu'), { label: 'Valeur réglée' }),
};

const barSegments = Array.from({ length: BAR_SEGMENTS }, () => {
  const segment = document.createElement('span');
  segment.className = 'bar__seg';
  el.bar.append(segment);
  return segment;
});

let vitals = { ...DEFAULT_VITALS };
let vitalsReceived = false;
let settings = storage.getDinamapSettings();
let powered = true;
let testing = false;
let testTimer = 0;
let muted = false;
/** Capteur SpO₂ : 'off' (débranché), 'search' (recherche du pouls) ou 'on'. */
const spo2 = { state: 'off', timer: 0, jitter: 0 };
/**
 * PNI : `last` = dernière mesure { sys, dia, pulse, at, time } ; `acknowledged` = ses
 * alarmes ont été acquittées (touche Arrêt) ; `auto` = cycle automatique en cours.
 */
const pni = {
  running: false,
  cuff: 0,
  timer: 0,
  hold: 0,
  last: null,
  acknowledged: false,
  auto: false,
  cycleFrom: 0,
  nextAt: 0,
};
const menu = { open: false, index: 0, timer: 0 };
let link = 'connecting';
let pilotPresent = true;
let everJoined = false;
let waitsForPilot = 0;
/** Canal temps réel, ouvert en fin de module (`render()` tourne déjà avant). */
let channel = null;

el.code.textContent = code;

// ——— Signal : mêmes battements que le Scope (rythme, transitions douces) ———
const signal = new LiveSignal(vitals);
const spo2Ramp = new Ramp(vitals.spo2, { timeConstant: 4, minRate: 0.5, maxRate: 3 });

let barLevel = -1;
function setBar(level) {
  if (level === barLevel) return;
  barLevel = level;
  barSegments.forEach((segment, index) => segment.classList.toggle('on', index < level));
}

/** Bargraphe : suit l'amplitude de l'onde de pouls (pléthysmographie) à chaque image. */
function updateBar(t) {
  if (!powered || spo2.state !== 'on') return setBar(testing ? BAR_SEGMENTS : 0);
  if (testing) return setBar(BAR_SEGMENTS);
  if (prefersReducedMotion) return setBar(Math.round(BAR_SEGMENTS * 0.6));
  const amplitude = (90 - signal.pleth(t) * 100) / 62; // 0 au repos, ~1 au sommet de l'onde
  return setBar(Math.max(0, Math.min(BAR_SEGMENTS, Math.round((amplitude / 1.05) * BAR_SEGMENTS))));
}

function onBeat() {
  if (!powered || testing || spo2.state !== 'on') return;
  // Silence coupe aussi le bip de pouls (comme sur le moniteur d'Aerosgnu).
  if (settings.pulseTone && !muted) playPulseBeep(spo2Ramp.display, PULSE_DELAY_S);
  setTimeout(() => {
    el.beat.setAttribute('data-on', '');
    setTimeout(() => el.beat.removeAttribute('data-on'), BEAT_FLASH_MS);
  }, PULSE_DELAY_S * 1000);
}

runMonitor({ signal, traces: [{ advance: updateBar, restart() {} }], onBeat });

// ——— Affichage ———
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function setFlag(node, name, on) {
  if (node.hasAttribute(name) !== on) node.toggleAttribute(name, on);
}

function setPressed(node, on) {
  const value = String(on);
  if (node.getAttribute('aria-pressed') !== value) node.setAttribute('aria-pressed', value);
}

/** Pouls affiché et sa source : l'oxymètre s'il est branché, sinon la dernière PNI. */
function shownPulse() {
  if (spo2.state === 'on') return { value: Math.max(0, signal.displayFc + spo2.jitter), source: 'SpO₂' };
  if (spo2.state === 'search') return { value: '---', source: '' };
  if (pni.last) return { value: pni.last.pulse, source: 'PNI' };
  return { value: '', source: '' };
}

function minutesLeft() {
  return Math.max(0, Math.ceil((pni.nextAt - Date.now()) / 60_000));
}

function renderValues() {
  const all = Object.values(screens);
  if (!powered) {
    for (const screen of all) screen.set('');
    return;
  }
  if (testing) {
    for (const screen of all) screen.set('888', 'test');
    return;
  }
  const last = pni.last;
  screens.sys.set(last ? last.sys : '');
  screens.dia.set(last ? last.dia : '');
  screens.map.set(pni.running ? pni.cuff : last ? meanPressure(last.sys, last.dia) : '');
  setFlag(el.fieldSys, 'data-stale', pni.running && last !== null);
  setFlag(el.fieldDia, 'data-stale', pni.running && last !== null);
  setFlag(el.fieldMap, 'data-cuff', pni.running);

  if (pni.auto && !pni.running) {
    setText(el.histName, 'Prochaine mesure');
    screens.hist.set(minutesLeft());
    setText(el.histFoot, `Cycle ${settings.cycle} min`);
  } else {
    setText(el.histName, 'Dernière mesure');
    screens.hist.set(last ? Math.min(999, Math.floor((Date.now() - last.at) / 60_000)) : '');
    setText(el.histFoot, last ? `à ${last.time}` : '');
  }

  const pulse = shownPulse();
  screens.pulse.set(pulse.value);
  setText(el.pulseFoot, pulse.source ? `Source ${pulse.source}` : '');
  screens.spo2.set(spo2.state === 'on' ? spo2Ramp.display : spo2.state === 'search' ? '---' : '');
}

function renderStatus() {
  let mode = 'PNI manuel';
  if (pni.running) mode = pni.cuff > 0 ? 'Mesure PNI…' : 'Gonflage…';
  else if (pni.auto) mode = `PNI auto · ${settings.cycle} min`;
  setText(el.modeText, testing ? 'Test des afficheurs' : mode);
  setText(el.clock, clockText());
}

function renderAlarms() {
  const active = powered && !testing;
  const sp = spo2.state === 'on' ? spo2Ramp.display : null;
  const fromPni = pni.last !== null && !pni.acknowledged;
  // Seuils jugés sur le pouls réel (sans la variation de ±1) pour éviter le va-et-vient.
  const pulse = spo2.state === 'on' ? signal.displayFc : fromPni ? pni.last.pulse : null;
  const alarms = active
    ? evaluateDinamapAlarms({
        pulse,
        spo2: sp,
        pressure: fromPni ? pni.last : null,
        limits: settings.limits,
      })
    : NO_ALARM;

  setFlag(el.fieldPulse, 'data-alarm', alarms.pulseAlarm);
  setFlag(el.fieldSpo2, 'data-alarm', alarms.spAlarm);
  setFlag(el.fieldSys, 'data-alarm', alarms.bpAlarm);
  setText(el.alarmText, alarms.text);
  el.alarm.hidden = alarms.text === '';
  el.alarmMuted.hidden = !muted;

  const level = testing && powered ? 'test' : alarms.text ? 'warning' : '';
  if ((el.lightbar.dataset.level ?? '') !== level) {
    if (level) el.lightbar.dataset.level = level;
    else delete el.lightbar.dataset.level;
  }

  if (alarms.text && !muted) startAlarm('warning');
  else stopAlarm();
}

function renderKeys() {
  const lit = (on) => (testing && powered) || (powered && on);
  setFlag(el.ledPower, 'data-on', powered);
  setFlag(el.ledSilence, 'data-on', lit(muted));
  setFlag(el.ledMenu, 'data-on', lit(menu.open));
  setFlag(el.ledPni, 'data-on', lit(pni.running));
  setFlag(el.ledCycle, 'data-on', lit(pni.auto));
  setFlag(el.ledSpo2, 'data-on', lit(spo2.state !== 'off'));

  setPressed(el.keyPower, powered);
  setPressed(el.keySilence, muted);
  setPressed(el.keyMenu, menu.open);
  setPressed(el.keyCycle, pni.auto);
  setPressed(el.keySpo2, spo2.state !== 'off');
  setPressed(el.portSpo2, spo2.state !== 'off');
  setFlag(el.portPni, 'data-pumping', pni.running);
  const pniLabel = pni.running ? 'Arrêter la mesure de pression' : 'Lancer une mesure de pression';
  if (el.keyPni.getAttribute('aria-label') !== pniLabel) el.keyPni.setAttribute('aria-label', pniLabel);
  el.device.dataset.power = powered ? 'on' : 'off';
}

function menuValue(item) {
  if (item.id === 'cycle') return settings.cycle;
  if (item.id === 'pulseTone') return settings.pulseTone ? 'On' : 'OFF';
  return settings.limits[item.id];
}

function renderMenu() {
  const open = menu.open && powered;
  el.menu.hidden = !open;
  if (!open) return;
  const item = DINAMAP_MENU[menu.index];
  setText(el.menuStep, `${menu.index + 1} / ${DINAMAP_MENU.length}`);
  setText(el.menuLabel, item.label);
  setText(el.menuUnit, item.unit);
  const value = menuValue(item);
  screens.menu.set(
    value,
    `${item.label} : ${item.id === 'pulseTone' ? (settings.pulseTone ? 'activé' : 'désactivé') : value} ${item.unit}`,
  );
}

function render() {
  renderValues();
  renderStatus();
  renderAlarms();
  renderKeys();
  renderMenu();
  reportDisplay();
}

// Le Pilote voit ce qu'affiche l'appareil : SpO₂ du moment et dernière PNI.
let reported = null;
function reportDisplay() {
  if (testing) return; // « 888 » du test des afficheurs : rien à signaler
  const last = powered ? pni.last : null;
  const display = {
    spo2: powered && spo2.state === 'on' ? spo2Ramp.display : null,
    pressure: last ? { sys: last.sys, dia: last.dia, time: last.time } : null,
  };
  const text = JSON.stringify(display);
  if (text === reported) return;
  if (channel?.send({ type: 'display', display })) reported = text;
}

function renderLink() {
  let text = '';
  if (link === 'offline' || link === 'connecting') text = everJoined ? 'Reconnexion…' : 'Connexion…';
  else if (link === 'online' && !pilotPresent) text = 'Pilote absent';
  setText(el.linkState, text);
}

function setVitals(raw) {
  const next = applyPatch(DEFAULT_VITALS, raw);
  if (!next) return;
  vitals = next;
  // Première réception : on affiche l'état tel quel, sans transition depuis les valeurs par défaut.
  signal.set(vitals, { immediate: !vitalsReceived });
  spo2Ramp.set(vitals.spo2, { smooth: vitals.smooth, immediate: !vitalsReceived });
  vitalsReceived = true;
  render();
}

// Transitions douces, pression du brassard, compte à rebours : l'écran se rafraîchit seul.
setInterval(() => {
  const now = performance.now() / 1000;
  signal.update(now);
  spo2Ramp.update(now);
  render();
}, LIVE_REFRESH_MS);

setInterval(() => {
  spo2.jitter = Math.floor(Math.random() * 3) - 1;
}, PULSE_JITTER_MS);

// Cycle automatique : une nouvelle mesure à chaque échéance.
setInterval(() => {
  if (powered && pni.auto && !pni.running && Date.now() >= pni.nextAt) startCycleMeasurement();
}, 1000);

// ——— Marche / arrêt et test des afficheurs ———
function selfTest() {
  testing = true;
  clearTimeout(testTimer);
  render();
  testTimer = setTimeout(() => {
    testing = false;
    render();
  }, SELF_TEST_MS);
}

function powerOff() {
  pniAbort();
  pni.auto = false;
  disconnectSpo2();
  closeMenu();
  clearTimeout(testTimer);
  testing = false;
  muted = false;
  powered = false;
  setBar(0);
  render();
}

function powerOn() {
  powered = true;
  selfTest();
}

// ——— Capteur SpO₂ ———
function connectSpo2() {
  spo2.state = 'search';
  clearTimeout(spo2.timer);
  spo2.timer = setTimeout(() => {
    spo2.state = 'on';
    render();
  }, SPO2_SEARCH_MS);
}

function disconnectSpo2() {
  clearTimeout(spo2.timer);
  spo2.state = 'off';
  setBar(0);
}

function toggleSpo2() {
  if (spo2.state === 'off') connectSpo2();
  else disconnectSpo2();
  render();
}

// ——— Son du brassard (fichier du moniteur Dinamap d'Aerosgnu) ———
function playCuffSound() {
  const sound = el.cuffSound;
  sound.currentTime = 0;
  sound.play().catch(() => {
    // Lecture refusée (navigateur restrictif) : la mesure continue sans bruit.
  });
}

function stopCuffSound() {
  el.cuffSound.pause();
  el.cuffSound.currentTime = 0;
}

// ——— PNI : gonflage au-dessus de la systolique, dégonflage par paliers ———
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
    renderValues();
  }, PNI_TICK_MS);
  render();
}

function pniDone() {
  pni.running = false;
  pni.cuff = 0;
  pni.last = {
    sys: vitals.sys,
    dia: vitals.dia,
    pulse: signal.displayFc,
    at: Date.now(),
    time: clockText(),
  };
  pni.acknowledged = false;
  render();
  playChime();
}

function pniAbort() {
  if (pni.running) stopCuffSound();
  clearInterval(pni.timer);
  clearTimeout(pni.hold);
  pni.running = false;
  pni.cuff = 0;
}

function startCycleMeasurement() {
  pni.cycleFrom = Date.now();
  pni.nextAt = pni.cycleFrom + settings.cycle * 60_000;
  pniStart();
}

/** Touche PNI (ou prise du brassard) : mesure unique, ou arrêt de la mesure en cours. */
function toggleMeasurement() {
  const wasRunning = pni.running;
  pniAbort();
  pni.auto = false;
  if (!wasRunning) pniStart();
  render();
}

function toggleCycle() {
  pniAbort();
  if (pni.auto) {
    pni.auto = false;
    render();
    return;
  }
  pni.auto = true;
  startCycleMeasurement();
}

// ——— Menu des réglages (Menu : entrée suivante, + / − : régler) ———
function armMenuTimeout() {
  clearTimeout(menu.timer);
  menu.timer = setTimeout(closeMenu, MENU_TIMEOUT_MS);
}

function closeMenu() {
  clearTimeout(menu.timer);
  if (!menu.open) return;
  menu.open = false;
  render();
}

function nextMenu() {
  if (!menu.open) {
    menu.open = true;
    menu.index = 0;
  } else if (menu.index < DINAMAP_MENU.length - 1) {
    menu.index += 1;
  } else {
    closeMenu();
    return;
  }
  armMenuTimeout();
  render();
}

function adjust(direction) {
  if (!powered || !menu.open) return;
  armMenuTimeout();
  const item = DINAMAP_MENU[menu.index];
  const next = stepDinamapSetting(settings, item.id, direction);
  if (JSON.stringify(next) === JSON.stringify(settings)) return;
  settings = next;
  storage.setDinamapSettings(settings);
  // Nouvel intervalle de cycle : l'échéance se recalcule depuis la dernière mesure du cycle.
  if (item.id === 'cycle' && pni.auto) pni.nextAt = pni.cycleFrom + settings.cycle * 60_000;
  render();
}

// ——— Touches ———
/** Une touche n'agit que si l'appareil est allumé et a fini son test. */
function onKey(button, action) {
  button.addEventListener('click', () => {
    if (powered && !testing) action();
  });
}

onKey(el.keySilence, () => {
  muted = !muted;
  render();
});
onKey(el.keyStop, () => {
  // Arrêt : stoppe la mesure et le cycle, acquitte les alarmes de la dernière PNI.
  pniAbort();
  pni.auto = false;
  pni.acknowledged = true;
  closeMenu();
  render();
});
onKey(el.keyMenu, nextMenu);
onKey(el.keyPni, toggleMeasurement);
onKey(el.portPni, toggleMeasurement);
onKey(el.keyCycle, toggleCycle);
onKey(el.keySpo2, toggleSpo2);
onKey(el.portSpo2, toggleSpo2);
holdToRepeat(el.keyPlus, () => adjust(1));
holdToRepeat(el.keyMinus, () => adjust(-1));
el.keyPower.addEventListener('click', () => (powered ? powerOff() : powerOn()));

// Le navigateur n'autorise le son qu'après un premier geste : chaque toucher le déverrouille.
document.addEventListener('pointerdown', () => unlockAudio(), { capture: true });

// ——— Connexion ———
channel = openChannel({
  role: 'scope',
  join: () => ({ code }),
  onJoined(msg) {
    everJoined = true;
    waitsForPilot = 0;
    reported = null; // nouvelle connexion : le serveur doit tout réapprendre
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
    // Après un redémarrage du serveur, l'appareil peut revenir avant le Pilote : on patiente.
    if (error === 'unknown-code' && everJoined && waitsForPilot < MAX_WAITS_FOR_PILOT) {
      waitsForPilot += 1;
      pilotPresent = false;
      return false;
    }
    showNotice(error, { code, onRetry: () => channel.retry() });
    return true;
  },
});

selfTest();
renderLink();
keepScreenAwake();
setupFullscreen();
