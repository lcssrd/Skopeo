import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_ALARM_LIMITS,
  DEFAULT_VITALS,
  applyPatch,
  evaluateAlarms,
  isValidCode,
  meanPressure,
  sanitizeAlarmLimits,
  sanitizeDisplay,
} from '../src/shared/vitals.js';

describe('transition douce', () => {
  it('accepte un booléen et refuse le reste', () => {
    assert.equal(applyPatch(DEFAULT_VITALS, { smooth: true }).smooth, true);
    assert.equal(applyPatch(DEFAULT_VITALS, { smooth: 'oui' }), null);
    assert.equal(applyPatch(DEFAULT_VITALS, { smooth: 1 }), null);
  });
});

describe('seuils d’alarme', () => {
  it('reprend les valeurs par défaut pour une saisie invalide', () => {
    assert.deepEqual(sanitizeAlarmLimits(null), DEFAULT_ALARM_LIMITS);
    assert.deepEqual(sanitizeAlarmLimits({ fcHigh: '130', spo2Low: 1.5 }), DEFAULT_ALARM_LIMITS);
  });

  it('borne les valeurs et garde le seuil bas sous le seuil haut', () => {
    const limits = sanitizeAlarmLimits({ fcHigh: 900, fcLow: 115, sysHigh: 100, sysLow: 140 });
    assert.equal(limits.fcHigh, 250);
    assert.equal(limits.fcLow, 115);
    assert.equal(limits.sysHigh, 100);
    assert.equal(limits.sysLow, 90);
  });

  it('déclenche selon les seuils réglés', () => {
    const vitals = { ...DEFAULT_VITALS, fc: 110 };
    const base = { ecgOn: true, spOn: true, pressure: null };
    assert.equal(evaluateAlarms(vitals, base).text, '');
    const limits = sanitizeAlarmLimits({ ...DEFAULT_ALARM_LIMITS, fcHigh: 100 });
    assert.equal(evaluateAlarms(vitals, { ...base, limits }).text, 'FC haute');
  });
});

describe('sanitizeDisplay', () => {
  it('accepte une SpO₂ et une PNI valides, ou leur absence', () => {
    const display = { spo2: 93, pressure: { sys: 110, dia: 70, time: '9:05' } };
    assert.deepEqual(sanitizeDisplay(display), display);
    assert.deepEqual(sanitizeDisplay({ spo2: null, pressure: null }), { spo2: null, pressure: null });
  });

  it('refuse le reste', () => {
    for (const bad of [
      null,
      [],
      {},
      { spo2: 93.5, pressure: null },
      { spo2: 120, pressure: null },
      { spo2: 93 },
      { spo2: 93, pressure: { sys: 110, dia: 70 } },
      { spo2: 93, pressure: { sys: 110, dia: 70, time: '<b>' } },
    ]) {
      assert.equal(sanitizeDisplay(bad), null, JSON.stringify(bad));
    }
  });
});

describe('isValidCode', () => {
  it('accepte exactement 4 chiffres', () => {
    assert.equal(isValidCode('0042'), true);
    for (const bad of ['123', '12345', 'abcd', '12 4', '١٢٣٤', 1234, null, undefined]) {
      assert.equal(isValidCode(bad), false, String(bad));
    }
  });
});

describe('applyPatch', () => {
  it('applique une modification valide', () => {
    assert.deepEqual(applyPatch(DEFAULT_VITALS, { rhythm: 'FA', fc: 110 }), {
      ...DEFAULT_VITALS,
      rhythm: 'FA',
      fc: 110,
    });
  });

  it('ramène les nombres dans leurs bornes', () => {
    const next = applyPatch(DEFAULT_VITALS, { fc: 999, spo2: 10 });
    assert.equal(next.fc, 250);
    assert.equal(next.spo2, 50);
  });

  it('impose une diastolique inférieure à la systolique − 10', () => {
    assert.deepEqual(
      { sys: 100, dia: 90 },
      (({ sys, dia }) => ({ sys, dia }))(applyPatch(DEFAULT_VITALS, { sys: 100, dia: 120 })),
    );
  });

  it('rejette les modifications invalides', () => {
    const invalid = [
      null,
      [],
      'fc=80',
      {},
      { fc: '80' },
      { fc: 80.5 },
      { fc: Number.NaN },
      { rhythm: 'Inconnu' },
      { rhythm: 'toString' },
      { __proto__: { fc: 80 } },
      { fc: 80, admin: true },
    ];
    for (const patch of invalid) {
      assert.equal(applyPatch(DEFAULT_VITALS, patch), null, JSON.stringify(patch));
    }
  });

  it('ignore une clé __proto__ et ne pollue pas les prototypes', () => {
    const patch = JSON.parse('{"__proto__": {"polluted": true}, "fc": 80}');
    assert.equal(applyPatch(DEFAULT_VITALS, patch), null);
    assert.equal({}.polluted, undefined);
  });
});

describe('meanPressure', () => {
  it('calcule la PAM', () => {
    assert.equal(meanPressure(128, 76), 93);
  });
});

describe('evaluateAlarms', () => {
  const base = { ecgOn: true, spOn: true, pressure: null };

  it('ne déclenche rien avec des constantes normales', () => {
    assert.equal(evaluateAlarms(DEFAULT_VITALS, base).text, '');
  });

  it('signale la TV en priorité, en alarme critique', () => {
    const alarms = evaluateAlarms({ ...DEFAULT_VITALS, rhythm: 'TV', fc: 175, spo2: 80 }, base);
    assert.equal(alarms.text, 'TV');
    assert.equal(alarms.critical, true);
    assert.equal(alarms.spAlarm, true);
  });

  it('ignore un capteur débranché', () => {
    const alarms = evaluateAlarms(
      { ...DEFAULT_VITALS, fc: 150, spo2: 80 },
      { ...base, ecgOn: false, spOn: false },
    );
    assert.equal(alarms.text, '');
  });

  it("prend le pouls de l'oxymètre quand l'ECG est débranché", () => {
    const off = { ...base, ecgOn: false };
    assert.equal(evaluateAlarms({ ...DEFAULT_VITALS, fc: 150 }, off).text, 'FC haute');
    const tv = evaluateAlarms({ ...DEFAULT_VITALS, rhythm: 'TV', fc: 175 }, off);
    assert.equal(tv.text, 'FC haute');
    assert.equal(tv.critical, false);
  });

  it('utilise la dernière mesure PNI', () => {
    const alarms = evaluateAlarms(DEFAULT_VITALS, { ...base, pressure: { sys: 80, dia: 50 } });
    assert.equal(alarms.text, 'PNI basse');
    assert.equal(alarms.bpAlarm, true);
  });
});
