/** Assemblage du serveur HTTP(S) + temps réel, et arrêt propre. */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createApp } from './app.js';
import { SessionStore } from './realtime/sessions.js';
import { attachRealtime } from './realtime/socket.js';

export function createServer({ config, logger }) {
  const app = createApp({ config, logger });
  const tls = Boolean(config.tlsCertFile && config.tlsKeyFile);
  const server = tls
    ? https.createServer(
        { cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) },
        app,
      )
    : http.createServer(app);

  // Limite l'effet des connexions lentes (slowloris).
  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  const store = new SessionStore({
    maxSessions: config.maxSessions,
    maxScopesPerSession: config.maxScopesPerSession,
    ttlMs: config.sessionTtlMinutes * 60_000,
  });
  const realtime = attachRealtime(server, { store, config, logger });

  return {
    server,
    store,
    tls,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          server.off('error', reject);
          resolve(server.address());
        });
      });
    },
    async close() {
      await realtime.close();
      await new Promise((resolve) => server.close(() => resolve()));
      server.closeAllConnections?.();
    },
  };
}
