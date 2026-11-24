import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Ramp } from '../public/js/lib/ramp.js';

const options = { timeConstant: 4, minRate: 0.5, maxRate: 3 };

describe('Ramp : transition douce de la saturation', () => {
  it('change net sans transition douce', () => {
    const ramp = new Ramp(97, options);
    ramp.set(84, { smooth: false });
    assert.equal(ramp.display, 84);
  });

  it('descend progressivement, sans dépasser 3 %/s, jusqu’à la cible', () => {
    const ramp = new Ramp(97, options);
    ramp.update(0);
    ramp.set(84, { smooth: true });
    const values = [];
    for (let t = 1; t <= 20; t += 1) {
      ramp.update(t);
      values.push(ramp.display);
    }
    assert.ok(values[0] < 97 && values[0] >= 94, `première seconde : ${values[0]}`);
    assert.ok(values.every((v, i) => i === 0 || values[i - 1] - v <= 3));
    assert.ok(
      values.some((v) => v > 84 && v < 97),
      'valeurs intermédiaires',
    );
    assert.equal(values.at(-1), 84);
    assert.equal(ramp.ramping, false);
  });

  it('remonte aussi progressivement', () => {
    const ramp = new Ramp(84, options);
    ramp.update(0);
    ramp.set(97, { smooth: true });
    ramp.update(2);
    assert.ok(ramp.display > 84 && ramp.display < 97);
  });

  it('immediate force un changement net (première synchronisation)', () => {
    const ramp = new Ramp(97, options);
    ramp.set(80, { smooth: true, immediate: true });
    assert.equal(ramp.display, 80);
  });
});
