/**
 * Captures d'écran du mode d'emploi : `npm run captures`.
 *
 * Démarre un serveur Skopéo local, pilote Chrome (ou Edge) sans fenêtre par le protocole
 * DevTools, joue une séance comme en salle (Pilote, Scope, Dinamap sur une tablette
 * couchée de 1280 × 800), pose des repères numérotés et enregistre chaque écran dans
 * public/img/tutoriel/. À relancer quand l'interface change.
 *
 * Variable CHROME : chemin du navigateur, si aucun n'est trouvé aux emplacements habituels.
 */
/* global document, getComputedStyle, requestAnimationFrame, innerWidth, innerHeight */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { createServer } from '../src/server.js';

const OUT_DIR = fileURLToPath(new URL('../public/img/tutoriel/', import.meta.url));
const WIDTH = 1280;
const HEIGHT = 800;
const SCALE = 1.5;
const QUALITY = 82;

const BROWSERS = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

/* ——— Navigateur ——— */

async function launchBrowser() {
  const exe = BROWSERS.find((p) => existsSync(p));
  if (!exe) throw new Error('Aucun Chrome ni Edge trouvé : indiquer son chemin dans la variable CHROME.');
  const profile = await mkdtemp(path.join(tmpdir(), 'skopeo-captures-'));
  const proc = spawn(
    exe,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--window-size=${WIDTH},${HEIGHT}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let log = '';
    proc.stderr.on('data', (chunk) => {
      log += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(log);
      if (match) resolve(match[1]);
    });
    proc.on('exit', () => reject(new Error(`Le navigateur s'est arrêté :\n${log}`)));
  });
  const close = async () => {
    proc.kill();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  };
  return { wsUrl, close };
}

/** Client minimal du protocole DevTools (une connexion, sessions « à plat » par onglet). */
async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('Connexion au navigateur impossible'));
  });
  let lastId = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    const call = pending.get(msg.id);
    if (!call) return;
    pending.delete(msg.id);
    if (msg.error) call.reject(new Error(`${call.method} : ${msg.error.message}`));
    else call.resolve(msg.result);
  };
  return {
    send(method, params = {}, sessionId = undefined) {
      const id = ++lastId;
      ws.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
    },
    close: () => ws.close(),
  };
}

/* ——— Repères numérotés, dessinés dans la page avant la capture ——— */

function drawMarks(marks) {
  const BLUE = '#485bff';
  const BADGE = 48;
  const layer = document.createElement('div');
  layer.id = 'tuto-reperes';
  Object.assign(layer.style, { position: 'fixed', inset: '0', zIndex: '2147483647', pointerEvents: 'none' });

  for (const { n, targets, pad = 8, at = 'tl' } of marks) {
    const elements = targets.map((sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Élément introuvable : ${sel}`);
      return el;
    });
    const rects = elements.map((el) => el.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left)) - pad;
    const top = Math.min(...rects.map((r) => r.top)) - pad;
    const right = Math.max(...rects.map((r) => r.right)) + pad;
    const bottom = Math.max(...rects.map((r) => r.bottom)) + pad;
    const width = right - left;
    const height = bottom - top;
    const own = parseFloat(getComputedStyle(elements[0]).borderTopLeftRadius) || 0;
    const radius = Math.min(own + pad, height / 2, width / 2);

    const ring = document.createElement('div');
    Object.assign(ring.style, {
      position: 'absolute',
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      boxSizing: 'border-box',
      border: `4px solid ${BLUE}`,
      borderRadius: `${radius}px`,
      boxShadow: '0 0 0 3px #ffffff, 0 6px 22px rgba(6, 18, 46, 0.35)',
    });

    const x = { l: left, c: left + width / 2, r: right }[
      at.includes('l') ? 'l' : at.includes('r') ? 'r' : 'c'
    ];
    const y = { t: top, m: top + height / 2, b: bottom }[
      at.includes('t') ? 't' : at.includes('b') ? 'b' : 'm'
    ];
    const badge = document.createElement('div');
    badge.textContent = String(n);
    Object.assign(badge.style, {
      position: 'absolute',
      left: `${Math.min(Math.max(x - BADGE / 2, 6), innerWidth - BADGE - 6)}px`,
      top: `${Math.min(Math.max(y - BADGE / 2, 6), innerHeight - BADGE - 6)}px`,
      width: `${BADGE}px`,
      height: `${BADGE}px`,
      boxSizing: 'border-box',
      borderRadius: '50%',
      border: '3px solid #ffffff',
      background: BLUE,
      color: '#ffffff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      font: "600 25px/1 'Parkinsans', 'Inter', system-ui, sans-serif",
      boxShadow: '0 4px 14px rgba(6, 18, 46, 0.4)',
    });
    layer.append(ring, badge);
  }
  document.body.append(layer);
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

/* ——— Onglet ——— */

async function openTab(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: SCALE,
    mobile: false,
  });

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };

  const waitFor = async (expression, what, timeoutMs = 20_000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      // Pendant une navigation, le contexte d'exécution disparaît : on réessaie.
      if (await evaluate(expression).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error(`Délai dépassé : ${what}`);
  };

  const mouse = (type, x, y) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });

  return {
    evaluate,
    waitFor,
    async goto(url) {
      await send('Page.navigate', { url });
      await waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, url);
      await evaluate('document.fonts.ready.then(() => true)');
    },
    /** Vrai toucher au centre de l'élément (pointerdown, click…), comme sur la tablette. */
    async tap(selector) {
      const point = await evaluate(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await mouse('mouseMoved', point.x, point.y);
      await mouse('mousePressed', point.x, point.y);
      await mouse('mouseReleased', point.x, point.y);
    },
    typeText: (text) => send('Input.insertText', { text }),
    async shot(file, marks) {
      // Un onglet en arrière-plan ne dessine plus : on le remet devant.
      await send('Page.bringToFront');
      await sleep(800);
      // Souris sur un coin vide : aucun survol dans la capture.
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: HEIGHT - 2 });
      await evaluate(`(${drawMarks})(${JSON.stringify(marks)})`);
      const { data } = await send('Page.captureScreenshot', { format: 'webp', quality: QUALITY });
      await writeFile(path.join(OUT_DIR, file), Buffer.from(data, 'base64'));
      await evaluate(`document.getElementById('tuto-reperes')?.remove()`);
      console.log(`  ${file}`);
    },
  };
}

/* ——— Scénario ——— */

async function run(origin, cdp) {
  // Tablette du formateur : accueil, code vide, Pilote.
  const pilot = await openTab(cdp);
  await pilot.goto(`${origin}/`);
  await sleep(3000); // entrée animée de l'accueil
  await pilot.shot('accueil-pilote.webp', [
    { n: 1, targets: ['#sync-code'] },
    { n: 2, targets: ['#go-pilot'], pad: 10 },
  ]);

  await pilot.tap('#go-pilot');
  await pilot.waitFor(`/^\\d{4}$/.test(document.getElementById('code')?.textContent)`, 'code du Pilote');
  await sleep(1500);
  const code = await pilot.evaluate(`document.getElementById('code').textContent`);
  await pilot.shot('pilote-code.webp', [{ n: 1, targets: ['.pill:has(#code)'], at: 'bl' }]);

  // Tablette patient : saisie du code, Scope.
  const scope = await openTab(cdp);
  await scope.goto(`${origin}/`);
  await sleep(3000);
  await scope.tap('#sync-code');
  await scope.typeText(code);
  await scope.evaluate(`document.getElementById('sync-code').blur()`);
  await sleep(300);
  await scope.shot('accueil-patient.webp', [
    { n: 1, targets: ['#sync-code'] },
    { n: 2, targets: ['#go-scope', '#go-dinamap'], pad: 10 },
  ]);

  await scope.tap('#go-scope');
  await scope.waitFor(`location.pathname === '/scope' && document.readyState === 'complete'`, 'Scope');
  await sleep(2500);
  await scope.tap('#pni-btn');
  await scope.waitFor(`/\\d/.test(document.getElementById('pni-value').textContent)`, 'mesure PNI');
  await sleep(2500); // le tracé balaie tout l'écran
  await scope.shot('scope.webp', [
    { n: 1, targets: ['#mute-btn'], pad: 4 },
    { n: 2, targets: ['#settings-btn'], pad: 4, at: 'bl' },
    { n: 3, targets: ['#ecg-switch'], pad: 6 },
    { n: 3, targets: ['#sp-switch'], pad: 6 },
    { n: 4, targets: ['#pni-btn'], pad: 6 },
  ]);

  // Seconde tablette patient : Dinamap, capteur SpO₂ branché, une mesure de pression.
  const dinamap = await openTab(cdp);
  await dinamap.goto(`${origin}/`);
  await dinamap.evaluate(`sessionStorage.setItem('skopeo.code', ${JSON.stringify(code)})`);
  await dinamap.goto(`${origin}/dinamap`);
  await sleep(2500);
  await dinamap.tap('#key-spo2');
  await sleep(3800); // recherche du pouls
  await dinamap.tap('#key-pni');
  await dinamap.waitFor(`document.getElementById('led-pni').hasAttribute('data-on')`, 'début de la PNI');
  await dinamap.waitFor(`!document.getElementById('led-pni').hasAttribute('data-on')`, 'fin de la PNI');
  await sleep(1500);
  await dinamap.shot('dinamap.webp', [
    { n: 1, targets: ['#key-spo2'], pad: 6 },
    { n: 2, targets: ['#key-pni'], pad: 6 },
    { n: 3, targets: ['#key-cycle'], pad: 6 },
    { n: 4, targets: ['#key-silence'], pad: 6 },
    { n: 5, targets: ['#key-menu'], pad: 6 },
  ]);

  // Retour au Pilote, les deux écrans connectés.
  await sleep(500);
  await pilot.shot('pilote-reglages.webp', [
    { n: 1, targets: ['.rhythms'], pad: 6 },
    { n: 2, targets: ['.panel--heart .reading'], pad: 6, at: 'tr' },
    { n: 3, targets: ['.panel:has(#title-sp)'], pad: 6 },
    { n: 4, targets: ['.panel:has(#title-bp)'], pad: 6 },
    { n: 5, targets: ['#smooth-switch'], pad: 6 },
  ]);
}

const config = loadConfig({ HOST: '127.0.0.1', PORT: '0', LOG_LEVEL: 'silent' });
const server = createServer({ config, logger: createLogger('silent') });
const { port } = await server.listen();
const browser = await launchBrowser();
const cdp = await connectCdp(browser.wsUrl);
try {
  await mkdir(OUT_DIR, { recursive: true });
  console.log(`Captures dans ${path.relative(process.cwd(), OUT_DIR)} :`);
  await run(`http://127.0.0.1:${port}`, cdp);
} finally {
  cdp.close();
  await browser.close();
  await server.close();
}
