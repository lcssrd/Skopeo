/**
 * Sessions de simulation, en mémoire. Une session = un code à 4 chiffres,
 * un Pilote (seul autorisé à modifier les constantes) et des Scopes en lecture.
 *
 * Ce module ne connaît pas le transport : un « client » est un objet opaque
 * (la socket WebSocket côté serveur, un simple objet dans les tests).
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DEFAULT_VITALS, applyPatch, isValidCode, sanitizeDisplay } from '../shared/vitals.js';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class SessionError extends Error {
  constructor(code) {
    super(code);
    this.name = 'SessionError';
    this.code = code;
  }
}

function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest();
}

export class SessionStore {
  #sessions = new Map();
  #membership = new WeakMap();
  #maxSessions;
  #maxScopes;
  #ttlMs;
  #pilotGraceMs;
  #now;

  constructor({
    maxSessions = 1000,
    maxScopesPerSession = 40,
    ttlMs = 4 * 60 * 60 * 1000,
    pilotGraceMs = 30_000,
    now = Date.now,
  } = {}) {
    this.#maxSessions = maxSessions;
    this.#maxScopes = maxScopesPerSession;
    this.#ttlMs = ttlMs;
    this.#pilotGraceMs = pilotGraceMs;
    this.#now = now;
  }

  get size() {
    return this.#sessions.size;
  }

  has(code) {
    return this.#sessions.has(code);
  }

  /**
   * Rejoint (ou crée) une session en tant que Pilote.
   * - sans code : nouvelle session avec un code libre tiré au hasard ;
   * - code libre : nouvelle session avec ce code ;
   * - code existant + jeton valide : reprise (l'ancienne connexion est remplacée) ;
   * - code existant sans jeton valide : refusé si un Pilote est connecté ou vient
   *   de se déconnecter, sinon la session change de Pilote (nouveau jeton).
   */
  joinPilot(client, { code = null, token = null } = {}) {
    this.#assertNotMember(client);
    if (code !== null && !isValidCode(code)) throw new SessionError('invalid-code');
    if (token !== null && (typeof token !== 'string' || !TOKEN_PATTERN.test(token))) {
      token = null;
    }

    let session = code === null ? undefined : this.#sessions.get(code);
    let issuedToken = token;
    let replaced = null;

    if (!session) {
      session = this.#create(code ?? this.#freeCode());
      issuedToken = this.#issueToken(session);
    } else if (token !== null && timingSafeEqual(hashToken(token), session.tokenHash)) {
      replaced = session.pilot;
      if (replaced) this.#membership.delete(replaced);
    } else if (session.pilot) {
      throw new SessionError('pilot-taken');
    } else if (session.pilotLeftAt !== null && this.#now() - session.pilotLeftAt < this.#pilotGraceMs) {
      throw new SessionError('pilot-away');
    } else {
      issuedToken = this.#issueToken(session);
    }

    session.pilot = client;
    session.pilotLeftAt = null;
    this.#touch(session);
    this.#membership.set(client, { session, role: 'pilot' });
    return { session, token: issuedToken, replaced };
  }

  /** Rejoint une session existante en tant que Scope (lecture seule). */
  joinScope(client, code) {
    this.#assertNotMember(client);
    if (!isValidCode(code)) throw new SessionError('invalid-code');
    const session = this.#sessions.get(code);
    if (!session) throw new SessionError('unknown-code');
    if (session.scopes.size >= this.#maxScopes) throw new SessionError('session-full');
    session.scopes.add(client);
    this.#touch(session);
    this.#membership.set(client, { session, role: 'scope' });
    return session;
  }

  /**
   * Retire un client de sa session. Renvoie `{ session, role, displayCleared }`
   * ou `null` ; `displayCleared` indique que ce Scope était la source de `display`.
   */
  leave(client) {
    const member = this.#membership.get(client);
    if (!member) return null;
    this.#membership.delete(client);
    const { session, role } = member;
    let displayCleared = false;
    if (role === 'pilot' && session.pilot === client) {
      session.pilot = null;
      session.pilotLeftAt = this.#now();
    } else {
      session.scopes.delete(client);
      if (session.displayFrom === client) {
        session.display = null;
        session.displayFrom = null;
        displayCleared = true;
      }
    }
    this.#touch(session);
    return { session, role, displayCleared };
  }

  /**
   * Un Scope signale ce qu'il affiche (le dernier qui parle fait foi).
   * Renvoie la session, ou `null` si le rapport est invalide.
   */
  report(client, raw) {
    const member = this.#membership.get(client);
    if (!member || member.role !== 'scope') throw new SessionError('not-scope');
    const display = sanitizeDisplay(raw);
    if (!display) return null;
    member.session.display = Object.freeze(display);
    member.session.displayFrom = client;
    return member.session;
  }

  roleOf(client) {
    return this.#membership.get(client)?.role ?? null;
  }

  /**
   * Applique une modification du Pilote. Renvoie la session, ou `null` si la
   * modification est invalide. Lève `not-pilot` si le client n'est pas le Pilote.
   */
  update(client, patch) {
    const member = this.#membership.get(client);
    if (!member || member.role !== 'pilot' || member.session.pilot !== client) {
      throw new SessionError('not-pilot');
    }
    const next = applyPatch(member.session.vitals, patch);
    if (!next) return null;
    member.session.vitals = Object.freeze(next);
    this.#touch(member.session);
    return member.session;
  }

  presence(session) {
    return { pilot: session.pilot !== null, scopes: session.scopes.size };
  }

  /** Supprime les sessions sans aucun client et inactives depuis plus que le TTL. */
  sweep() {
    const now = this.#now();
    let removed = 0;
    for (const [code, session] of this.#sessions) {
      const empty = session.pilot === null && session.scopes.size === 0;
      if (empty && now - session.lastActivity > this.#ttlMs) {
        this.#sessions.delete(code);
        removed += 1;
      }
    }
    return removed;
  }

  #assertNotMember(client) {
    if (this.#membership.has(client)) throw new SessionError('already-joined');
  }

  #create(code) {
    if (this.#sessions.size >= this.#maxSessions) throw new SessionError('server-full');
    const session = {
      code,
      vitals: DEFAULT_VITALS,
      /** Ce qu'affiche le Scope qui s'est signalé en dernier (voir `report`). */
      display: null,
      displayFrom: null,
      tokenHash: null,
      pilot: null,
      pilotLeftAt: null,
      scopes: new Set(),
      lastActivity: this.#now(),
    };
    this.#sessions.set(code, session);
    return session;
  }

  #issueToken(session) {
    const token = randomBytes(32).toString('base64url');
    session.tokenHash = hashToken(token);
    return token;
  }

  #freeCode() {
    if (this.#sessions.size >= this.#maxSessions) throw new SessionError('server-full');
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const code = String(randomInt(0, 10_000)).padStart(4, '0');
      if (!this.#sessions.has(code)) return code;
    }
    // Espace très occupé : parcours à partir d'un point de départ aléatoire.
    const start = randomInt(0, 10_000);
    for (let i = 0; i < 10_000; i += 1) {
      const code = String((start + i) % 10_000).padStart(4, '0');
      if (!this.#sessions.has(code)) return code;
    }
    throw new SessionError('server-full');
  }

  #touch(session) {
    session.lastActivity = this.#now();
  }
}
