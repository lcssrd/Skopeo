/**
 * Canal temps réel Pilote → Scopes, sur WebSocket (/ws).
 *
 * Protocole (JSON, un objet par message) :
 *   client → serveur
 *     { type: 'join', role: 'pilot', code?: '1234', token?: '…' }
 *     { type: 'join', role: 'scope', code: '1234' }
 *     { type: 'update', vitals: { rhythm?, fc?, spo2?, sys?, dia? } }   (Pilote seulement)
 *     { type: 'display', display: { spo2, pressure } }       (écrans patients : Scope, Dinamap)
 *   serveur → client
 *     { type: 'joined', role, code, vitals, token?, display? }         (display : Pilote)
 *     { type: 'state', vitals }                                        (vers les Scopes)
 *     { type: 'display', display | null }   (vers le Pilote : synthèse des écrans patients)
 *     { type: 'presence', pilot: boolean, scopes: number }
 *     { type: 'error', error: '<code>' } puis fermeture 4000 (raison = code)
 */
import { STATUS_CODES } from 'node:http';
import { WebSocketServer } from 'ws';
import { clientIp, isOriginAllowed } from '../http/request-info.js';
import { FailureTracker, TokenBucket } from './limits.js';
import { SessionError } from './sessions.js';

export const APP_CLOSE_CODE = 4000;
const MAX_PAYLOAD_BYTES = 2048;
const JOIN_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 30_000;
const SWEEP_MS = 60_000;
/**
 * Échecs de connexion (code inconnu, pilote occupé…) par adresse IP avant blocage
 * temporaire. Assez haut pour une salle de classe derrière une seule adresse (NAT),
 * assez bas pour rendre l'énumération des 10 000 codes très lente.
 */
const JOIN_FAILURE_LIMIT = 60;
const JOIN_FAILURE_WINDOW_MS = 5 * 60_000;
const COUNTED_FAILURES = new Set(['unknown-code', 'pilot-taken', 'pilot-away', 'invalid-code']);

function rejectUpgrade(socket, status) {
  if (socket.writable) {
    socket.write(
      `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }
  socket.destroy();
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function fail(ws, error) {
  send(ws, { type: 'error', error });
  ws.close(APP_CLOSE_CODE, error);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function attachRealtime(server, { store, config, logger }) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
    perMessageDeflate: false,
  });
  const connectionsByIp = new Map();
  const failures = new FailureTracker({
    limit: JOIN_FAILURE_LIMIT,
    windowMs: JOIN_FAILURE_WINDOW_MS,
  });

  function broadcastPresence(session) {
    const message = { type: 'presence', ...store.presence(session) };
    if (session.pilot) send(session.pilot, message);
    for (const scope of session.scopes) send(scope, message);
  }

  function handleJoin(ws, ip, msg) {
    if (failures.isBlocked(ip)) return fail(ws, 'rate-limited');
    try {
      if (msg.role === 'pilot') {
        const code = msg.code ?? null;
        const token = msg.token ?? null;
        if ((code !== null && typeof code !== 'string') || (token !== null && typeof token !== 'string')) {
          return fail(ws, 'bad-request');
        }
        const joined = store.joinPilot(ws, { code, token });
        if (joined.replaced) fail(joined.replaced, 'replaced');
        send(ws, {
          type: 'joined',
          role: 'pilot',
          code: joined.session.code,
          token: joined.token,
          vitals: joined.session.vitals,
          display: joined.session.display,
        });
        broadcastPresence(joined.session);
        logger.debug('pilot joined', { sessions: store.size });
      } else if (msg.role === 'scope') {
        const session = store.joinScope(ws, msg.code);
        send(ws, { type: 'joined', role: 'scope', code: session.code, vitals: session.vitals });
        broadcastPresence(session);
        logger.debug('scope joined', { scopes: session.scopes.size });
      } else {
        return fail(ws, 'bad-request');
      }
      return true;
    } catch (err) {
      if (!(err instanceof SessionError)) throw err;
      if (COUNTED_FAILURES.has(err.code)) failures.record(ip);
      return fail(ws, err.code);
    }
  }

  function handleUpdate(ws, msg) {
    let session;
    try {
      session = store.update(ws, msg.vitals);
    } catch (err) {
      if (err instanceof SessionError) return fail(ws, err.code);
      throw err;
    }
    if (!session) return fail(ws, 'bad-request');
    const message = { type: 'state', vitals: session.vitals };
    for (const scope of session.scopes) send(scope, message);
    return true;
  }

  function sendDisplay(session) {
    if (session.pilot) send(session.pilot, { type: 'display', display: session.display });
  }

  function handleDisplay(ws, msg) {
    const session = store.report(ws, msg.display);
    if (!session) return fail(ws, 'bad-request');
    sendDisplay(session);
    return true;
  }

  function onConnection(ws, ip) {
    connectionsByIp.set(ip, (connectionsByIp.get(ip) ?? 0) + 1);
    let joined = false;
    const bucket = new TokenBucket({ rate: 30, burst: 60 });
    const joinTimer = setTimeout(() => fail(ws, 'join-timeout'), JOIN_TIMEOUT_MS);
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return fail(ws, 'bad-request');
      if (!bucket.take()) return fail(ws, 'rate-limited');
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        return fail(ws, 'bad-request');
      }
      if (!isPlainObject(msg)) return fail(ws, 'bad-request');

      if (msg.type === 'join' && !joined) {
        if (handleJoin(ws, ip, msg) === true) {
          joined = true;
          clearTimeout(joinTimer);
        }
      } else if (msg.type === 'update' && joined && store.roleOf(ws) === 'pilot') {
        handleUpdate(ws, msg);
      } else if (msg.type === 'display' && joined && store.roleOf(ws) === 'scope') {
        handleDisplay(ws, msg);
      } else {
        fail(ws, 'bad-request');
      }
      return undefined;
    });

    ws.on('close', () => {
      clearTimeout(joinTimer);
      const left = connectionsByIp.get(ip) - 1;
      if (left > 0) connectionsByIp.set(ip, left);
      else connectionsByIp.delete(ip);
      const member = store.leave(ws);
      if (member) broadcastPresence(member.session);
      if (member?.displayChanged) sendDisplay(member.session);
    });

    ws.on('error', (err) => logger.debug('websocket error', { err }));
  }

  function onUpgrade(req, socket, head) {
    socket.on('error', () => socket.destroy());
    let pathname;
    try {
      ({ pathname } = new URL(req.url ?? '/', 'http://localhost'));
    } catch {
      return rejectUpgrade(socket, 400);
    }
    if (pathname !== '/ws') return rejectUpgrade(socket, 404);
    if (!isOriginAllowed(req, config)) return rejectUpgrade(socket, 403);

    const ip = clientIp(req, config.trustProxy);
    if ((connectionsByIp.get(ip) ?? 0) >= config.maxConnectionsPerIp) {
      return rejectUpgrade(socket, 429);
    }

    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, ip));
    return undefined;
  }

  server.on('upgrade', onUpgrade);

  // Coupe les connexions mortes (tablette en veille, réseau perdu).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  const sweeper = setInterval(() => {
    const removed = store.sweep();
    failures.prune();
    if (removed) logger.info('sessions expired', { removed, remaining: store.size });
  }, SWEEP_MS);
  sweeper.unref();

  return {
    wss,
    close() {
      clearInterval(heartbeat);
      clearInterval(sweeper);
      server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.close(1001, 'server-shutdown');
      return new Promise((resolve) => wss.close(() => resolve()));
    },
  };
}
