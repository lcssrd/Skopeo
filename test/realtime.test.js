import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { connect, startTestServer } from './helpers.js';

describe('Temps réel', () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  async function pilot(code = null, token = null) {
    const client = await connect(server);
    client.send({ type: 'join', role: 'pilot', code, token });
    const joined = await client.nextOfType('joined');
    return { client, joined };
  }

  it('transmet les réglages du Pilote aux Scopes', async () => {
    const { client: p, joined } = await pilot();
    assert.match(joined.code, /^\d{4}$/);
    assert.equal(joined.vitals.fc, 78);

    const s = await connect(server);
    s.send({ type: 'join', role: 'scope', code: joined.code });
    const scopeJoined = await s.nextOfType('joined');
    assert.equal(scopeJoined.token, undefined, 'un Scope ne reçoit jamais de jeton');

    assert.deepEqual(await p.nextOfType('presence'), { type: 'presence', pilot: true, scopes: 0 });
    assert.deepEqual(await p.nextOfType('presence'), { type: 'presence', pilot: true, scopes: 1 });

    p.send({ type: 'update', vitals: { rhythm: 'TV', fc: 175, sys: 70, dia: 90 } });
    const state = await s.nextOfType('state');
    assert.deepEqual(state.vitals, { rhythm: 'TV', fc: 175, spo2: 97, sys: 70, dia: 60, smooth: false });

    p.send({ type: 'update', vitals: { smooth: true, rhythm: 'FA' } });
    const smooth = await s.nextOfType('state');
    assert.equal(smooth.vitals.smooth, true);
    assert.equal(smooth.vitals.rhythm, 'FA');

    s.close();
    assert.deepEqual(await p.nextOfType('presence'), { type: 'presence', pilot: true, scopes: 0 });
    p.close();
  });

  it('renvoie au Pilote ce qu’affiche le Scope', async () => {
    const { client: p, joined } = await pilot();
    assert.equal(joined.display, null);
    const s = await connect(server);
    s.send({ type: 'join', role: 'scope', code: joined.code });
    await s.nextOfType('joined');

    const display = { spo2: 91, pressure: { sys: 120, dia: 80, time: '14:32' } };
    s.send({ type: 'display', display });
    assert.deepEqual(await p.nextOfType('display'), { type: 'display', display });

    // Le Pilote qui se reconnecte retrouve l'affichage en cours.
    const again = await pilot(joined.code, joined.token);
    assert.deepEqual(again.joined.display, display);

    s.close();
    assert.deepEqual(await again.client.nextOfType('display'), { type: 'display', display: null });
    again.client.close();
    p.close();
  });

  it('refuse un affichage invalide ou venant du Pilote', async () => {
    const { client: p, joined } = await pilot();
    const s = await connect(server);
    s.send({ type: 'join', role: 'scope', code: joined.code });
    await s.nextOfType('joined');
    s.send({ type: 'display', display: { spo2: 'beaucoup', pressure: null } });
    assert.deepEqual(await s.closed, { code: 4000, reason: 'bad-request' });
    p.send({ type: 'display', display: { spo2: 90, pressure: null } });
    assert.deepEqual(await p.closed, { code: 4000, reason: 'bad-request' });
  });

  it("refuse qu'un Scope modifie les constantes", async () => {
    const { client: p, joined } = await pilot();
    const s = await connect(server);
    s.send({ type: 'join', role: 'scope', code: joined.code });
    await s.nextOfType('joined');
    s.send({ type: 'update', vitals: { fc: 30 } });
    assert.deepEqual(await s.closed, { code: 4000, reason: 'bad-request' });
    p.close();
  });

  it('refuse un code inconnu', async () => {
    const s = await connect(server);
    s.send({ type: 'join', role: 'scope', code: '0000' });
    assert.equal((await s.nextOfType('error')).error, 'unknown-code');
    assert.deepEqual(await s.closed, { code: 4000, reason: 'unknown-code' });
  });

  it('permet au Pilote de reprendre la main avec son jeton', async () => {
    const { client: p1, joined } = await pilot();
    const { client: p2, joined: again } = await pilot(joined.code, joined.token);
    assert.equal(again.code, joined.code);
    assert.deepEqual(await p1.closed, { code: 4000, reason: 'replaced' });

    const intruder = await connect(server);
    intruder.send({ type: 'join', role: 'pilot', code: joined.code });
    assert.deepEqual(await intruder.closed, { code: 4000, reason: 'pilot-taken' });
    p2.close();
  });

  it('garde le code à son Pilote, même déconnecté', async () => {
    const { client: p, joined } = await pilot();
    p.close();
    await p.closed;
    const intruder = await connect(server);
    intruder.send({ type: 'join', role: 'pilot', code: joined.code });
    assert.deepEqual(await intruder.closed, { code: 4000, reason: 'pilot-taken' });

    const back = await pilot(joined.code, joined.token);
    assert.equal(back.joined.code, joined.code);
    back.client.close();
  });

  it('refuse un Pilote qui saisit un code inconnu', async () => {
    const intruder = await connect(server);
    intruder.send({ type: 'join', role: 'pilot', code: '0000' });
    assert.deepEqual(await intruder.closed, { code: 4000, reason: 'unknown-code' });
  });

  it('ferme la connexion sur un message invalide', async () => {
    for (const payload of [
      'pas du json',
      '[]',
      JSON.stringify({ type: 'join', role: 'admin' }),
      JSON.stringify({ type: 'join', role: 'pilot', code: 1234 }),
      JSON.stringify({ type: 'update', vitals: { fc: 80 } }),
    ]) {
      const c = await connect(server);
      c.send(payload);
      assert.deepEqual(await c.closed, { code: 4000, reason: 'bad-request' }, payload);
    }
  });

  it('rejette un modification mal formée du Pilote', async () => {
    const { client: p } = await pilot();
    p.send({ type: 'update', vitals: { fc: 80, isAdmin: true } });
    assert.deepEqual(await p.closed, { code: 4000, reason: 'bad-request' });
  });

  it('limite la taille des messages', async () => {
    const c = await connect(server);
    c.send(JSON.stringify({ type: 'join', role: 'scope', code: '1'.repeat(5000) }));
    assert.equal((await c.closed).code, 1009);
  });

  it('limite le débit des messages', async () => {
    const { client: p } = await pilot();
    for (let i = 0; i < 100; i += 1) p.send({ type: 'update', vitals: { fc: 60 + (i % 50) } });
    assert.deepEqual(await p.closed, { code: 4000, reason: 'rate-limited' });
  });

  it('refuse les connexions d’une autre origine (CSWSH)', async () => {
    for (const origin of ['https://evil.example', 'null']) {
      const ws = new WebSocket(server.wsUrl, { origin });
      const [err] = await once(ws, 'error');
      assert.match(err.message, /403/, origin);
    }
    const noOrigin = new WebSocket(server.wsUrl);
    const [err] = await once(noOrigin, 'error');
    assert.match(err.message, /403/);
  });

  it('refuse les chemins autres que /ws', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/autre`, { origin: server.origin });
    const [err] = await once(ws, 'error');
    assert.match(err.message, /404/);
  });
});

describe('Temps réel : freinage des recherches de code', () => {
  it('bloque une adresse après trop de codes inconnus', async () => {
    const server = await startTestServer();
    try {
      let last;
      for (let i = 0; i < 61; i += 1) {
        const c = await connect(server);
        c.send({ type: 'join', role: 'scope', code: String(1000 + i) });
        last = await c.closed;
      }
      assert.deepEqual(last, { code: 4000, reason: 'rate-limited' });
    } finally {
      await server.close();
    }
  });
});
