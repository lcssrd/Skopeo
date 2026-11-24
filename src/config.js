/**
 * Configuration lue depuis les variables d'environnement, validée au démarrage.
 * Une valeur invalide arrête le serveur plutôt que de démarrer mal configuré.
 */

function readInt(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Variable ${name} invalide : entier attendu entre ${min} et ${max}.`);
  }
  return value;
}

function readBool(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  throw new Error(`Variable ${name} invalide : true ou false attendu.`);
}

function readOrigins(env, name) {
  const raw = env[name];
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((origin) => {
      let url;
      try {
        url = new URL(origin);
      } catch {
        throw new Error(`Variable ${name} invalide : « ${origin} » n'est pas une origine.`);
      }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error(`Variable ${name} invalide : « ${origin} » doit commencer par http(s)://.`);
      }
      return url.origin;
    });
}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  return Object.freeze({
    production,
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    port: readInt(env, 'PORT', 3000, { min: 0, max: 65535 }),
    /** Nombre de proxys inverses de confiance devant le serveur (0 = aucun). */
    trustProxy: readInt(env, 'TRUST_PROXY', 0, { min: 0, max: 10 }),
    /** HSTS + upgrade-insecure-requests : à n'activer que derrière HTTPS. */
    httpsOnly: readBool(env, 'HTTPS_ONLY', production),
    /** Origines autorisées pour le WebSocket. Vide = même origine que la page. */
    allowedOrigins: readOrigins(env, 'ALLOWED_ORIGINS'),
    tlsCertFile: env.TLS_CERT_FILE || '',
    tlsKeyFile: env.TLS_KEY_FILE || '',
    httpRateLimitPerMinute: readInt(env, 'RATE_LIMIT_PER_MINUTE', 600, { min: 10 }),
    sessionTtlMinutes: readInt(env, 'SESSION_TTL_MINUTES', 240, { min: 1, max: 7 * 24 * 60 }),
    maxSessions: readInt(env, 'MAX_SESSIONS', 1000, { min: 1, max: 9000 }),
    maxScopesPerSession: readInt(env, 'MAX_SCOPES_PER_SESSION', 40, { min: 1, max: 500 }),
    maxConnectionsPerIp: readInt(env, 'MAX_CONNECTIONS_PER_IP', 200, { min: 1 }),
    logLevel: env.LOG_LEVEL || (production ? 'info' : 'debug'),
  });
}
