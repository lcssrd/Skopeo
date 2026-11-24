import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LiveSignal } from '../public/js/lib/waveforms.js';

/** Fait avancer le signal par pas de 100 ms et renvoie l'état à chaque pas. */
function run(signal, from, seconds) {
  const states = [];
  for (let t = from; t <= from + seconds; t += 0.1) {
    signal.advance(t);
    states.push({ t, fc: signal.displayFc, rhythm: signal.displayRhythm, pending: signal.pendingRhythm });
  }
  return states;
}

describe('LiveSignal : transition douce', () => {
  it('change net sans transition douce', () => {
    const signal = new LiveSignal({ rhythm: 'Sinusal', fc: 78 });
    signal.advance(10);
    signal.set({ rhythm: 'TV', fc: 175, smooth: false });
    signal.advance(10.1);
    assert.equal(signal.displayFc, 175);
    assert.equal(signal.displayRhythm, 'TV');
  });

  it('vers la TV : la fréquence monte d’abord, la TV se déclenche à la fréquence cible', () => {
    const signal = new LiveSignal({ rhythm: 'Sinusal', fc: 78 });
    signal.advance(10);
    signal.set({ rhythm: 'TV', fc: 175, smooth: true });
    const states = run(signal, 10.1, 40);

    const firstTv = states.findIndex((s) => s.rhythm === 'TV');
    assert.ok(firstTv > 0, 'la TV finit par se déclencher');
    const before = states.slice(0, firstTv);
    assert.ok(
      before.every((s) => s.rhythm === 'Sinusal'),
      'le rythme reste sinusal pendant la montée',
    );
    assert.ok(
      before.every((s, i) => i === 0 || s.fc >= before[i - 1].fc),
      'la fréquence ne fait que monter',
    );
    assert.ok(
      before.some((s) => s.fc > 78 && s.fc < 175),
      'la fréquence passe par des valeurs intermédiaires',
    );
    assert.equal(states[firstTv].fc, 175, 'la TV démarre à la fréquence cible');
    assert.equal(states.at(-1).pending, null);
  });

  it('annonce la TV en attente pendant la montée', () => {
    const signal = new LiveSignal({ rhythm: 'Sinusal', fc: 78 });
    signal.advance(10);
    signal.set({ rhythm: 'TV', fc: 175, smooth: true });
    signal.advance(11);
    assert.equal(signal.pendingRhythm, 'TV');
  });

  it('déclenche la TV tout de suite si la fréquence est déjà la bonne', () => {
    const signal = new LiveSignal({ rhythm: 'Sinusal', fc: 175 });
    signal.advance(10);
    signal.set({ rhythm: 'TV', fc: 175, smooth: true });
    assert.equal(signal.pendingRhythm, null);
    const states = run(signal, 10.1, 2);
    assert.equal(states.at(-1).rhythm, 'TV');
  });

  it('annule la TV en attente si un autre rythme est choisi', () => {
    const signal = new LiveSignal({ rhythm: 'Sinusal', fc: 78 });
    signal.advance(10);
    signal.set({ rhythm: 'TV', fc: 175, smooth: true });
    signal.advance(12);
    signal.set({ rhythm: 'FA', fc: 110, smooth: true });
    assert.equal(signal.pendingRhythm, null);
    const states = run(signal, 12.1, 30);
    assert.ok(states.every((s) => s.rhythm !== 'TV'));
    assert.equal(states.at(-1).rhythm, 'FA');
    assert.equal(states.at(-1).fc, 110);
  });
});
