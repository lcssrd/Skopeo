/** Petits utilitaires d'interface partagés par les pages. */

export const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const clockFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
export function clockText(date = new Date()) {
  return clockFormat.format(date);
}

const ERRORS = {
  'invalid-code': { title: 'Code invalide', text: () => 'Le code de synchronisation comporte 4 chiffres.' },
  'unknown-code': {
    title: 'Code introuvable',
    text: (code) =>
      `Aucun Pilote n'utilise le code ${code}. Vérifiez le code affiché sur la tablette du formateur.`,
    retry: true,
  },
  // Une séance n'a qu'un seul Pilote : l'appareil qui l'a créée.
  'pilot-taken': {
    title: 'Séance déjà pilotée',
    text: (code) =>
      `La séance ${code} a déjà son Pilote : seul l'appareil qui l'a créée peut la piloter. ` +
      "Pour piloter votre propre séance, laissez le code vide sur l'accueil.",
  },
  'pilot:unknown-code': {
    title: 'Séance introuvable',
    text: (code) =>
      `Aucune séance n'utilise le code ${code}. ` +
      "Pour créer une séance, laissez le code vide sur l'accueil et touchez Pilote.",
  },
  replaced: {
    title: 'Pilote ouvert ailleurs',
    text: () => 'Ce Pilote a été rouvert dans un autre onglet de cet appareil.',
    retry: true,
  },
  'server-full': {
    title: 'Serveur saturé',
    text: () => 'Trop de sessions sont ouvertes en ce moment. Réessayez plus tard.',
    retry: true,
  },
  'session-full': {
    title: 'Session complète',
    text: () => "Trop d'écrans Scope sont déjà connectés à ce code.",
    retry: true,
  },
  'rate-limited': {
    title: 'Trop de tentatives',
    text: () => 'Patientez quelques minutes avant de réessayer.',
    retry: true,
  },
  default: {
    title: 'Connexion impossible',
    text: () => 'La connexion au serveur a échoué.',
    retry: true,
  },
};

/**
 * Ouvre la fenêtre d'information (élément <dialog id="notice">).
 * `role` choisit un message propre à l'écran quand il en existe un (« pilot:… »).
 */
export function showNotice(error, { code = '', onRetry, role = null } = {}) {
  const dialog = byId('notice');
  const info = (role && ERRORS[`${role}:${error}`]) ?? ERRORS[error] ?? ERRORS.default;
  byId('notice-title').textContent = info.title;
  byId('notice-text').textContent = info.text(code);
  const retry = byId('notice-retry');
  retry.hidden = !(info.retry && onRetry);
  retry.onclick = () => {
    dialog.close();
    onRetry?.();
  };
  // La fenêtre ne se ferme qu'en choisissant une action.
  dialog.oncancel = (event) => event.preventDefault();
  if (!dialog.open) dialog.showModal();
}

/**
 * Bouton +/− : un appui = un pas, un appui long répète.
 * Le clavier (Entrée, Espace) déclenche un clic sans pointeur (detail === 0).
 */
export function holdToRepeat(button, onStep) {
  let delayTimer = 0;
  let repeatTimer = 0;
  const stop = () => {
    clearTimeout(delayTimer);
    clearInterval(repeatTimer);
  };
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    stop();
    onStep();
    delayTimer = setTimeout(() => {
      repeatTimer = setInterval(onStep, 90);
    }, 400);
    button.setPointerCapture?.(event.pointerId);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, stop);
  }
  button.addEventListener('click', (event) => {
    if (event.detail === 0) onStep();
  });
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}

/**
 * Bouton plein écran (tablettes) : masque la barre du navigateur pour donner
 * toute la hauteur au moniteur. Reste caché si le navigateur ne le permet pas.
 */
export function setupFullscreen() {
  const buttons = [...document.querySelectorAll('.fullscreen-btn')];
  if (!document.fullscreenEnabled || buttons.length === 0) return;
  const sync = () => {
    const active = document.fullscreenElement !== null;
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(active));
      const label = active ? 'Quitter le plein écran' : 'Plein écran';
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  };
  for (const button of buttons) {
    button.hidden = false;
    button.addEventListener('click', () => {
      const request = document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      request.catch(() => {
        // Refusé (réglage du navigateur) : rien à faire.
      });
    });
  }
  document.addEventListener('fullscreenchange', sync);
  sync();
}

/** Garde l'écran allumé tant que la page est visible (si le navigateur le permet). */
export function keepScreenAwake() {
  if (!('wakeLock' in navigator)) return;
  let lock = null;
  const request = async () => {
    if (lock || document.visibilityState !== 'visible') return;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => {
        lock = null;
      });
    } catch {
      // Refusé (économie d'énergie, contexte non sécurisé) : sans conséquence.
    }
  };
  document.addEventListener('visibilitychange', request);
  request();
}
