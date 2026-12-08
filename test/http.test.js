import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startTestServer } from './helpers.js';

describe('HTTP', () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  const get = (path, init) => fetch(`${server.origin}${path}`, init);

  for (const [path, title] of [
    ['/', 'Skopéo'],
    ['/pilote', 'Pilote'],
    ['/scope', 'Scope'],
    ['/dinamap', 'Dinamap'],
    ['/tutoriel', 'Tutoriel'],
  ]) {
    it(`sert la page ${path}`, async () => {
      const res = await get(path);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /text\/html/);
      assert.match(await res.text(), new RegExp(`<title>[^<]*${title}`));
    });
  }

  it('envoie des en-têtes de sécurité stricts', async () => {
    const res = await get('/');
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /media-src 'self'/);
    assert.match(csp, /require-trusted-types-for 'script'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(res.headers.get('permissions-policy'), /camera=\(\)/);
    assert.equal(res.headers.get('x-powered-by'), null);
    // Pas de HSTS hors HTTPS.
    assert.equal(res.headers.get('strict-transport-security'), null);
  });

  it('active HSTS en mode HTTPS uniquement', async () => {
    const secure = await startTestServer({ HTTPS_ONLY: 'true' });
    try {
      const res = await fetch(`${secure.origin}/`);
      assert.match(res.headers.get('strict-transport-security'), /max-age=31536000/);
      assert.match(res.headers.get('content-security-policy'), /upgrade-insecure-requests/);
    } finally {
      await secure.close();
    }
  });

  it('sert les fichiers statiques, le module partagé et les polices', async () => {
    for (const [path, type] of [
      ['/css/base.css', /text\/css/],
      ['/js/pilote.js', /javascript/],
      ['/js/shared/vitals.js', /javascript/],
      ['/js/shared/dinamap.js', /javascript/],
      ['/fonts/inter-v20-latin-regular.woff2', /font\/woff2/],
      ['/manifest.webmanifest', /manifest\+json/],
      ['/audio/brassard.mp3', /audio\/mpeg/],
      ['/img/tutoriel/scope.webp', /image\/webp/],
    ]) {
      const res = await get(path);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get('content-type'), type, path);
    }
  });

  it("n'expose pas le code serveur ni les pages par leur nom de fichier", async () => {
    for (const path of [
      '/js/shared/../../server.js',
      '/js/shared/%2e%2e/app.js',
      '/index.html',
      '/package.json',
      '/.env',
      '/fonts/../package.json',
    ]) {
      const res = await get(path);
      assert.equal(res.status, 404, path);
    }
  });

  it('refuse les méthodes autres que GET et HEAD', async () => {
    const res = await get('/', { method: 'POST', body: 'x' });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET, HEAD');
  });

  it('répond au contrôle de santé', async () => {
    const res = await get('/healthz');
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  it('renvoie une page 404', async () => {
    const res = await get('/nexiste-pas');
    assert.equal(res.status, 404);
    assert.match(await res.text(), /introuvable/);
  });
});
