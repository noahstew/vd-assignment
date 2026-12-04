import { randomUUID } from "node:crypto";
import type { ChatMessage } from "./types.js";

/**
 * One visitor's conversation. The history lives only here, so the client can never supply
 * an assistant turn the reply check would then trust (Decision: D21).
 */
export interface Session {
  id: string;
  history: ChatMessage[];
  /** True while the agent is answering, so a second message can't interleave with the first. */
  busy: boolean;
  lastUsed: number;
}

export interface SessionStore {
  create(): Session;
  /** The session, if it exists and hasn't expired. Counts as a use. */
  get(id: string): Session | undefined;
}

export interface SessionStoreOptions {
  ttlMs: number;
  maxSessions: number;
  now?: () => number;
}

/** In-memory sessions, idle-expired after ttlMs, least recently used evicted beyond maxSessions. */
export function createSessionStore({ ttlMs, maxSessions, now = Date.now }: SessionStoreOptions): SessionStore {
  // Map keeps insertion order; re-inserting on each use keeps the least recently used first.
  const sessions = new Map<string, Session>();

  const isExpired = (session: Session) => now() - session.lastUsed > ttlMs;

  const touch = (session: Session) => {
    session.lastUsed = now();
    sessions.delete(session.id);
    sessions.set(session.id, session);
  };

  return {
    create() {
      for (const session of sessions.values()) {
        if (!isExpired(session)) break;
        sessions.delete(session.id);
      }
      while (sessions.size >= maxSessions) {
        const oldest = sessions.keys().next().value;
        if (oldest === undefined) break;
        sessions.delete(oldest);
      }
      const session: Session = { id: randomUUID(), history: [], busy: false, lastUsed: now() };
      sessions.set(session.id, session);
      return session;
    },
    get(id) {
      const session = sessions.get(id);
      if (!session) return undefined;
      if (isExpired(session)) {
        sessions.delete(id);
        return undefined;
      }
      touch(session);
      return session;
    },
  };
}
