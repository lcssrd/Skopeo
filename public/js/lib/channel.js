/**
 * Client WebSocket avec reconnexion automatique (attente exponentielle + aléa).
 * Les erreurs applicatives (fermeture 4000) sont transmises à `onError`, qui
 * décide si l'on abandonne (true) ou si l'on réessaie (false).
 */

const APP_CLOSE_CODE = 4000;
const MAX_DELAY_MS = 10_000;

export function openChannel({ role, join, onJoined, onState, onPresence, onDisplay, onLink, onError }) {
  let ws = null;
  let joined = false;
  let stopped = false;
  let attempt = 0;
  let timer = 0;
  let lastError = null;

  const url = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;

  function connect() {
    clearTimeout(timer);
    joined = false;
    lastError = null;
    onLink?.('connecting');
    const socket = new WebSocket(url);
    ws = socket;

    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ type: 'join', role, ...join() }));
    });

    socket.addEventListener('message', (event) => {
      if (socket !== ws || typeof event.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'joined') {
        joined = true;
        attempt = 0;
        onLink?.('online');
        onJoined?.(msg);
      } else if (msg.type === 'state' && joined) {
        onState?.(msg.vitals);
      } else if (msg.type === 'presence' && joined) {
        onPresence?.(msg);
      } else if (msg.type === 'display' && joined) {
        onDisplay?.(msg.display ?? null);
      } else if (msg.type === 'error') {
        lastError = String(msg.error);
      }
    });

    socket.addEventListener('close', (event) => {
      if (socket !== ws || stopped) return;
      joined = false;
      if (event.code === APP_CLOSE_CODE) {
        const error = event.reason || lastError || 'bad-request';
        if (onError?.(error) !== false) {
          stopped = true;
          onLink?.('stopped');
          return;
        }
        // Erreur jugée passagère : on patiente davantage avant de réessayer.
        attempt = Math.max(attempt, 4);
      }
      onLink?.('offline');
      schedule();
    });
  }

  function schedule() {
    const delay = Math.min(MAX_DELAY_MS, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
    attempt += 1;
    timer = setTimeout(connect, delay);
  }

  function reconnectNow() {
    if (!stopped && ws && ws.readyState === WebSocket.CLOSED) connect();
  }

  // Tablette sortie de veille ou réseau retrouvé : on n'attend pas la temporisation.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reconnectNow();
  });
  window.addEventListener('online', reconnectNow);

  connect();

  return {
    /** Envoie un message si la session est rejointe ; renvoie false sinon. */
    send(message) {
      if (!joined || ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(message));
      return true;
    },
    retry() {
      stopped = false;
      attempt = 0;
      connect();
    },
  };
}
