import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SessionError, SessionStore, mergeDisplays } from '../src/realtime/sessions.js';

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms) => (now += ms) };
}

const client = (name) => ({ name });
/** Jeton bien formé d'un Pilote qui recrée sa séance (code connu, session disparue). */
const SEED = 'a'.repeat(43);

function expectError(fn, code) {
  assert.throws(fn, (err) => err instanceof SessionError && err.code === code);
}

describe('SessionStore', () => {
  it('crée une session avec un code libre et un jeton', () => {
    const store = new SessionStore();
    const { session, token } = store.joinPilot(client('p'));
    assert.match(session.code, /^\d{4}$/);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(store.size, 1);
  });

  it('refuse de créer une séance sur un code saisi au hasard', () => {
    const store = new SessionStore();
    expectError(() => store.joinPilot(client('p'), { code: '4827' }), 'unknown-code');
    assert.equal(store.size, 0);
  });

  it('recrée la séance de son Pilote après un redémarrage (code + jeton)', () => {
    const store = new SessionStore();
    const { session, token } = store.joinPilot(client('p'), { code: '4827', token: SEED });
    assert.equal(session.code, '4827');
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  });

  it('refuse un code mal formé', () => {
    const store = new SessionStore();
    expectError(() => store.joinPilot(client('p'), { code: '48a7' }), 'invalid-code');
    expectError(() => store.joinScope(client('s'), '12345'), 'invalid-code');
  });

  it('reprend la session avec le bon jeton et remplace l’ancienne connexion', () => {
    const store = new SessionStore();
    const first = client('p1');
    const { token } = store.joinPilot(first, { code: '1111', token: SEED });
    const second = client('p2');
    const resumed = store.joinPilot(second, { code: '1111', token });
    assert.equal(resumed.replaced, first);
    assert.equal(resumed.token, token);
    assert.equal(store.roleOf(first), null);
    assert.equal(store.leave(first), null, "l'ancienne connexion ne doit plus rien libérer");
    assert.equal(store.presence(resumed.session).pilot, true);
  });

  it('refuse un second Pilote sans le bon jeton', () => {
    const store = new SessionStore();
    store.joinPilot(client('p1'), { code: '2222', token: SEED });
    expectError(() => store.joinPilot(client('p2'), { code: '2222' }), 'pilot-taken');
    expectError(() => store.joinPilot(client('p3'), { code: '2222', token: 'x'.repeat(43) }), 'pilot-taken');
  });

  it('garde la séance à son Pilote, même déconnecté', () => {
    const time = clock();
    const store = new SessionStore({ now: time.now });
    const p1 = client('p1');
    const { token } = store.joinPilot(p1, { code: '3333', token: SEED });
    store.leave(p1);
    // Un autre appareil qui saisit le même code est refusé, même longtemps après.
    expectError(() => store.joinPilot(client('p2'), { code: '3333' }), 'pilot-taken');
    time.advance(60 * 60_000);
    expectError(() => store.joinPilot(client('p3'), { code: '3333' }), 'pilot-taken');
    expectError(() => store.joinPilot(client('p4'), { code: '3333', token: SEED }), 'pilot-taken');
    // Le Pilote d'origine, lui, reprend la main avec son jeton.
    const back = client('p1-retour');
    assert.equal(store.joinPilot(back, { code: '3333', token }).token, token);
    assert.equal(store.roleOf(back), 'pilot');
  });

  it('réserve les modifications au Pilote et valide le contenu', () => {
    const store = new SessionStore();
    const pilot = client('p');
    const scope = client('s');
    store.joinPilot(pilot, { code: '4444', token: SEED });
    store.joinScope(scope, '4444');
    expectError(() => store.update(scope, { fc: 120 }), 'not-pilot');
    assert.equal(store.update(pilot, { fc: 'beaucoup' }), null);
    assert.equal(store.update(pilot, { fc: 120 }).vitals.fc, 120);
  });

  it('refuse un Scope sur un code inconnu ou une session pleine', () => {
    const store = new SessionStore({ maxScopesPerSession: 1 });
    expectError(() => store.joinScope(client('s'), '5555'), 'unknown-code');
    store.joinPilot(client('p'), { code: '5555', token: SEED });
    store.joinScope(client('s1'), '5555');
    expectError(() => store.joinScope(client('s2'), '5555'), 'session-full');
  });

  it('interdit de rejoindre deux fois', () => {
    const store = new SessionStore();
    const c = client('c');
    store.joinPilot(c, { code: '6666', token: SEED });
    expectError(() => store.joinScope(c, '6666'), 'already-joined');
  });

  it('plafonne le nombre de sessions', () => {
    const store = new SessionStore({ maxSessions: 2 });
    store.joinPilot(client('a'));
    store.joinPilot(client('b'));
    expectError(() => store.joinPilot(client('c')), 'server-full');
  });

  it('supprime les sessions vides et expirées seulement', () => {
    const time = clock();
    const store = new SessionStore({ ttlMs: 60_000, now: time.now });
    const idle = client('idle');
    store.joinPilot(idle, { code: '7777', token: SEED });
    store.leave(idle);
    store.joinPilot(client('busy'), { code: '8888', token: SEED });
    time.advance(60_001);
    assert.equal(store.sweep(), 1);
    assert.equal(store.has('7777'), false);
    assert.equal(store.has('8888'), true);
  });

  it('montre au Pilote la synthèse des écrans patients (Scope et Dinamap)', () => {
    const store = new SessionStore();
    store.joinPilot(client('p'), { code: '5555', token: SEED });
    const scope = client('scope');
    const dinamap = client('dinamap');
    store.joinScope(scope, '5555');
    const session = store.joinScope(dinamap, '5555');
    const bp = (sys, dia, time) => ({ sys, dia, time });

    store.report(scope, { spo2: 97, pressure: bp(120, 80, '10:00') });
    store.report(dinamap, { spo2: null, pressure: null });
    assert.deepEqual(session.display, { spo2: 97, pressure: bp(120, 80, '10:00') });

    // Nouvelle mesure sur la Dinamap : c'est elle qui s'affiche…
    store.report(dinamap, { spo2: 95, pressure: bp(90, 60, '10:05') });
    assert.deepEqual(session.display, { spo2: 95, pressure: bp(90, 60, '10:05') });
    // … même si le Scope continue d'envoyer son ancienne mesure avec sa SpO₂.
    store.report(scope, { spo2: 94, pressure: bp(120, 80, '10:00') });
    assert.deepEqual(session.display, { spo2: 94, pressure: bp(90, 60, '10:05') });

    // La Dinamap se déconnecte : on revient à ce qu'affiche le Scope.
    assert.equal(store.leave(dinamap).displayChanged, true);
    assert.deepEqual(session.display, { spo2: 94, pressure: bp(120, 80, '10:00') });
    assert.equal(store.leave(scope).displayChanged, true);
    assert.equal(session.display, null);
  });

  it('ne signale pas de changement quand un écran muet se déconnecte', () => {
    const store = new SessionStore();
    store.joinPilot(client('p'), { code: '6666', token: SEED });
    const quiet = client('quiet');
    store.joinScope(quiet, '6666');
    assert.equal(store.leave(quiet).displayChanged, false);
  });
});

describe('mergeDisplays', () => {
  it('renvoie null sans rapport et des valeurs nulles si rien ne s’affiche', () => {
    assert.equal(mergeDisplays([]), null);
    const report = { spo2: null, pressure: null, seq: 1, pressureSeq: 1 };
    assert.deepEqual(mergeDisplays([report]), { spo2: null, pressure: null });
  });
});
