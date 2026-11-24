/** Point d'entrée : `npm start`. */
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createServer } from './server.js';

let logger = createLogger('info');

try {
  const config = loadConfig();
  logger = createLogger(config.logLevel);
  const app = createServer({ config, logger });
  const address = await app.listen();
  const scheme = app.tls ? 'https' : 'http';
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  logger.info('server listening', { url: `${scheme}://${host}:${address.port}` });

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    logger.info('shutting down', { signal });
    setTimeout(() => process.exit(1), 10_000).unref();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (err) {
  logger.error('startup failed', { err });
  process.exit(1);
}

process.on('unhandledRejection', (err) => {
  logger.error('unhandled rejection', { err });
  process.exit(1);
});
process.on('uncaughtException', (err) => {
  logger.error('uncaught exception', { err });
  process.exit(1);
});
