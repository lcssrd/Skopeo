/**
 * Application HTTP : en-têtes de sécurité, limitation de débit,
 * pages et fichiers statiques. Aucune entrée utilisateur n'est lue ici :
 * pas d'analyseur de corps de requête, uniquement GET/HEAD.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VIEWS_DIR = path.join(ROOT, 'views');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'src', 'shared');
const FONTS_DIR = path.join(PUBLIC_DIR, 'fonts');

const PAGES = Object.freeze({
  '/': 'index.html',
  '/pilote': 'pilote.html',
  '/scope': 'scope.html',
  '/dinamap': 'dinamap.html',
  '/tutoriel': 'tutoriel.html',
});

const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'camera=()',
  'display-capture=()',
  'fullscreen=(self)',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'payment=()',
  'screen-wake-lock=(self)',
  'usb=()',
].join(', ');

function revalidate(res) {
  // Pas d'empreinte dans les noms de fichiers : le navigateur revalide (ETag).
  res.setHeader('Cache-Control', 'no-cache');
}

export function createApp({ config, logger }) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'"],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          mediaSrc: ["'self'"],
          manifestSrc: ["'self'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          requireTrustedTypesFor: ["'script'"],
          trustedTypes: ["'none'"],
          ...(config.httpsOnly ? { upgradeInsecureRequests: [] } : {}),
        },
      },
      crossOriginEmbedderPolicy: { policy: 'require-corp' },
      strictTransportSecurity: config.httpsOnly ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  });

  app.get('/healthz', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok' });
  });

  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.httpRateLimitPerMinute,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: 'Trop de requêtes, réessayez dans une minute.',
    }),
  );

  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).type('text/plain').send('Méthode non autorisée');
  });

  for (const [route, file] of Object.entries(PAGES)) {
    app.get(route, (req, res, next) => {
      revalidate(res);
      res.sendFile(file, { root: VIEWS_DIR }, (err) => err && next(err));
    });
  }

  const staticOptions = {
    index: false,
    redirect: false,
    dotfiles: 'ignore',
    setHeaders: revalidate,
  };
  app.use('/js/shared', express.static(SHARED_DIR, staticOptions));
  // Les polices ne changent pas : cache long, déclaré avant le dossier public.
  app.use(
    '/fonts',
    express.static(FONTS_DIR, {
      index: false,
      redirect: false,
      dotfiles: 'ignore',
      maxAge: '30d',
    }),
  );
  app.use(express.static(PUBLIC_DIR, staticOptions));

  app.use((req, res) => {
    revalidate(res);
    res.status(404).sendFile('404.html', { root: VIEWS_DIR });
  });

  // eslint-disable-next-line no-unused-vars -- Express reconnaît un gestionnaire d'erreurs à ses 4 paramètres.
  app.use((err, req, res, next) => {
    const status = Number.isInteger(err.status) && err.status >= 400 ? err.status : 500;
    if (status >= 500) logger.error('request failed', { err, method: req.method, path: req.path });
    if (res.headersSent) return res.end();
    return res
      .status(status)
      .type('text/plain')
      .send(status >= 500 ? 'Erreur interne' : 'Requête invalide');
  });

  return app;
}
