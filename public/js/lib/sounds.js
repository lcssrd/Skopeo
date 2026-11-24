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
