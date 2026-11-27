import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CYCLE_INTERVALS,
  DEFAULT_DINAMAP_SETTINGS,
  DINAMAP_MENU,
  evaluateDinamapAlarms,
  sanitizeDinamapSettings,
  stepDinamapSetting,
} from '../src/shared/dinamap.js';
import { ALARM_LIMIT_RANGES, DEFAULT_ALARM_LIMITS } from '../src/shared/vitals.js';

describe('réglages Dinamap', () => {
  it('reprend les valeurs par défaut pour une saisie invalide', () => {
    assert.deepEqual(sanitizeDinamapSettings(null), DEFAULT_DINAMAP_SETTINGS);
    assert.deepEqual(sanitizeDinamapSettings({ cycle: 4, pulseTone: 'oui', limits: 'x' }), {
      limits: DEFAULT_ALARM_LIMITS,
      cycle: DEFAULT_DINAMAP_SETTINGS.cycle,
      pulseTone: true,
    });
  });

  it('garde des réglages valides', () => {
    const settings = sanitizeDinamapSettings({ cycle: 5, pulseTone: false, limits: { fcHigh: 140 } });
    assert.equal(settings.cycle, 5);
    assert.equal(settings.pulseTone, false);
    assert.equal(settings.limits.fcHigh, 140);
  });

  it('fait défiler le cycle dans la liste, sans dépasser les bornes', () => {
    let settings = { ...DEFAULT_DINAMAP_SETTINGS, cycle: CYCLE_INTERVALS[0] };
    settings = stepDinamapSetting(settings, 'cycle', -1);
    assert.equal(settings.cycle, CYCLE_INTERVALS[0]);
    settings = stepDinamapSetting(settings, 'cycle', 1);
    assert.equal(settings.cycle, CYCLE_INTERVALS[1]);
    settings = { ...settings, cycle: CYCLE_INTERVALS.at(-1) };
    assert.equal(stepDinamapSetting(settings, 'cycle', 1).cycle, CYCLE_INTERVALS.at(-1));
  });

  it('règle un seuil par pas et le bip de pouls par + / −', () => {
    const base = DEFAULT_DINAMAP_SETTINGS;
    const up = stepDinamapSetting(base, 'fcHigh', 1);
    assert.equal(up.limits.fcHigh, base.limits.fcHigh + ALARM_LIMIT_RANGES.fcHigh.step);
    assert.equal(stepDinamapSetting(base, 'pulseTone', -1).pulseTone, false);
    assert.equal(stepDinamapSetting(base, 'pulseTone', 1).pulseTone, true);
  });

  it('garde le seuil bas sous le seuil haut', () => {
    let settings = {
      ...DEFAULT_DINAMAP_SETTINGS,
      limits: { ...DEFAULT_ALARM_LIMITS, fcHigh: 60, fcLow: 50 },
    };
    settings = stepDinamapSetting(settings, 'fcLow', 1);
    assert.ok(settings.limits.fcLow <= settings.limits.fcHigh - 10);
  });

  it('propose une entrée de menu pour chaque seuil', () => {
    const limits = DINAMAP_MENU.filter((item) => item.limit).map((item) => item.id);
    assert.deepEqual(limits.sort(), Object.keys(DEFAULT_ALARM_LIMITS).sort());
  });
});

describe('evaluateDinamapAlarms', () => {
  const quiet = { pulse: 78, spo2: 97, pressure: { sys: 128, dia: 76 } };

  it('ne déclenche rien avec des constantes normales', () => {
    assert.equal(evaluateDinamapAlarms(quiet).text, '');
  });

  it('ignore ce qui n’est pas mesuré', () => {
    assert.equal(evaluateDinamapAlarms({ pulse: null, spo2: null, pressure: null }).text, '');
  });

  it('juge le pouls, la SpO₂ puis la pression, dans cet ordre', () => {
    const all = evaluateDinamapAlarms({ pulse: 150, spo2: 80, pressure: { sys: 80, dia: 50 } });
    assert.equal(all.text, 'Pouls haut');
    assert.equal(all.pulseAlarm && all.spAlarm && all.bpAlarm, true);
    assert.equal(evaluateDinamapAlarms({ ...quiet, pulse: 40 }).text, 'Pouls bas');
    assert.equal(evaluateDinamapAlarms({ ...quiet, spo2: 85 }).text, 'SpO₂ basse');
    assert.equal(evaluateDinamapAlarms({ ...quiet, pressure: { sys: 80, dia: 50 } }).text, 'PNI basse');
    assert.equal(evaluateDinamapAlarms({ ...quiet, pressure: { sys: 175, dia: 95 } }).text, 'PNI haute');
  });

  it('suit les seuils réglés', () => {
    const limits = { ...DEFAULT_ALARM_LIMITS, spo2Low: 98 };
    assert.equal(evaluateDinamapAlarms({ ...quiet, limits }).text, 'SpO₂ basse');
  });
});
