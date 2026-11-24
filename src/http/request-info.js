/** Lecture prudente des informations réseau d'une requête HTTP brute. */

/**
 * Adresse du client. Avec `trustedHops` proxys de confiance, on remonte
 * d'autant d'étapes dans X-Forwarded-For (même règle qu'Express).
 */
export function clientIp(req, trustedHops = 0) {
  const remote = req.socket?.remoteAddress ?? '';
  if (!trustedHops) return remote;
  const header = req.headers['x-forwarded-for'];
  const forwarded = typeof header === 'string' ? header.split(',') : [];
  const chain = [...forwarded.map((s) => s.trim()).filter(Boolean), remote];
  return chain[Math.max(0, chain.length - 1 - trustedHops)];
}

/**
 * Protection contre le détournement de WebSocket intersite : l'en-tête Origin
 * doit figurer dans la liste autorisée, ou à défaut correspondre à l'hôte servi.
 */
export function isOriginAllowed(req, { allowedOrigins = [], trustProxy = 0 } = {}) {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || origin === '' || origin === 'null') return false;
  if (allowedOrigins.length > 0) return allowedOrigins.includes(origin);

  const forwardedHost = trustProxy ? req.headers['x-forwarded-host'] : undefined;
  const host = (typeof forwardedHost === 'string' && forwardedHost.split(',')[0].trim()) || req.headers.host;
  if (typeof host !== 'string' || host === '') return false;
  try {
    return new URL(origin).host === host.toLowerCase();
  } catch {
    return false;
  }
}
