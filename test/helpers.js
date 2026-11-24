import { once } from 'node:events';
import { WebSocket } from 'ws';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { createServer } from '../src/server.js';

export async function startTestServer(env = {}) {
  const config = loadConfig({ NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', LOG_LEVEL: 'silent', ...env });
  const app = createServer({ config, logger: createLogger('silent') });
  const { port } = await app.listen();
  const origin = `http://127.0.0.1:${port}`;
  return { ...app, port, origin, wsUrl: `ws://127.0.0.1:${port}/ws` };
}

/** Client WebSocket de test : file d'attente de messages et attente de fermeture. */
export async function connect(server, { origin = server.origin } = {}) {
  const ws = new WebSocket(server.wsUrl, { origin });
  const queue = [];
  const waiters = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else queue.push(msg);
  });
  const closed = once(ws, 'close').then(([code, reason]) => ({ code, reason: reason.toString() }));
  await once(ws, 'open');
  return {
    ws,
    closed,
    send: (msg) => ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)),
    next(timeoutMs = 2000) {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Aucun message reçu')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
    /** Attend le prochain message du type donné (ignore les autres). */
    nextOfType(type) {
      return this.nextMatching((msg) => msg.type === type);
    },
    async nextMatching(predicate) {
      for (;;) {
        const msg = await this.next();
        if (predicate(msg)) return msg;
      }
    },
    close: () => ws.close(),
  };
}
