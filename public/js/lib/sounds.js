/**
 * Sons synthétisés (Web Audio) : rien à télécharger.
 * Le contexte audio doit être « déverrouillé » pendant un geste de l'utilisateur
 * (exigence des navigateurs mobiles) : appeler `unlockAudio()` dans un gestionnaire de clic.
 */

let context = null;

export function unlockAudio() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  context ??= new AudioCtx();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}

/*
 * Alarmes douces, inspirées des moniteurs récents (norme IEC 60601-1-8) :
 * de courtes salves de notes au timbre rond plutôt qu'un bip strident continu.
 * - alarme orange (priorité moyenne) : 3 notes do-mi-sol, toutes les 5 s ;
 * - alarme critique (TV) : 5 notes do-mi-sol-mi-sol plus serrées, toutes les 2,5 s.
 */
const ALARM_PATTERNS = {
  warning: { notes: [523.25, 659.25, 783.99], spacing: 0.24, length: 0.22, period: 5000 },
  critical: {
    notes: [523.25, 659.25, 783.99, 659.25, 783.99],
    spacing: 0.17,
    length: 0.16,
    period: 2500,
  },
};
const ALARM_VOLUME = 0.22;

let alarmTimer = 0;
let alarmLevel = null;

/** Une note : sinus + légère harmonique, attaque et extinction progressives (pas de clic). */
function softNote(ctx, destination, frequency, at, length) {
  for (const [multiple, level] of [
    [1, 1],
    [2, 0.12],
  ]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency * multiple;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + 0.03);
    gain.gain.setValueAtTime(level, at + length * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(destination);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }
}

function playAlarmBurst(level) {
  // Contexte encore suspendu (aucun geste sur la page) : la salve suivante sonnera.
  if (!context || context.state !== 'running') return;
  const pattern = ALARM_PATTERNS[level];
  const master = context.createGain();
  master.gain.value = ALARM_VOLUME;
  master.connect(context.destination);
  const start = context.currentTime + 0.02;
  pattern.notes.forEach((frequency, index) => {
    softNote(context, master, frequency, start + index * pattern.spacing, pattern.length);
  });
}

/** Lance (ou change) l'alarme sonore ; sans effet si ce niveau sonne déjà. */
export function startAlarm(level) {
  if (alarmLevel === level) return;
  stopAlarm();
  alarmLevel = level;
  unlockAudio();
  playAlarmBurst(level);
  alarmTimer = setInterval(() => playAlarmBurst(level), ALARM_PATTERNS[level].period);
}

export function stopAlarm() {
  clearInterval(alarmTimer);
  alarmTimer = 0;
  alarmLevel = null;
}

/**
 * Bip de pouls de l'oxymètre (moniteur Dinamap) : note brève et ronde, jouée `delay`
 * secondes plus tard. Sa hauteur suit la SpO₂, comme sur les oxymètres réels :
 * un demi-ton plus grave par point perdu sous 100 % (borné à 80 %).
 */
export function playPulseBeep(spo2, delay = 0) {
  if (!context || context.state !== 'running') return;
  const semitones = Math.max(-20, Math.min(0, spo2 - 100));
  const master = context.createGain();
  master.gain.value = 0.13;
  master.connect(context.destination);
  softNote(context, master, 880 * 2 ** (semitones / 12), context.currentTime + 0.01 + delay, 0.1);
}

/**
 * Carillon doux de fin de mesure PNI : deux notes (mi puis la, quarte montante),
 * attaque rapide et extinction progressive pour éviter tout claquement.
 */
export function playChime() {
  const ctx = unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime + 0.02;
  const master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);

  for (const [frequency, offset] of [
    [659.25, 0],
    [880, 0.17],
  ]) {
    const at = start + offset;
    for (const [multiple, level] of [
      [1, 0.32],
      [2, 0.05],
    ]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency * multiple;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(level, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
      osc.connect(gain).connect(master);
      osc.start(at);
      osc.stop(at + 0.75);
    }
  }
}
