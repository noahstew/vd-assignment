import { describe, expect, it } from "vitest";
import { createSessionStore } from "../server/sessions.js";

function clock(start = 0) {
  let time = start;
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

describe("createSessionStore", () => {
  it("creates sessions with unique ids and an empty history", () => {
    const store = createSessionStore({ ttlMs: 1000, maxSessions: 10 });
    const a = store.create();
    const b = store.create();
    expect(a.id).not.toBe(b.id);
    expect(a.history).toEqual([]);
    expect(store.get(a.id)).toBe(a);
  });

  it("returns undefined for an unknown id", () => {
    const store = createSessionStore({ ttlMs: 1000, maxSessions: 10 });
    expect(store.get("not-a-session")).toBeUndefined();
  });

  it("expires a session that has been idle longer than the TTL", () => {
    const time = clock();
    const store = createSessionStore({ ttlMs: 1000, maxSessions: 10, now: time.now });
    const session = store.create();
    time.advance(999);
    expect(store.get(session.id)).toBe(session);
    time.advance(1000);
    expect(store.get(session.id)).toBe(session);
    time.advance(1001);
    expect(store.get(session.id)).toBeUndefined();
  });

  it("evicts the least recently used session when full", () => {
    const time = clock();
    const store = createSessionStore({ ttlMs: 60_000, maxSessions: 2, now: time.now });
    const first = store.create();
    time.advance(1);
    const second = store.create();
    time.advance(1);
    store.get(first.id); // first is now the most recently used
    time.advance(1);
    const third = store.create();
    expect(store.get(second.id)).toBeUndefined();
    expect(store.get(first.id)).toBe(first);
    expect(store.get(third.id)).toBe(third);
  });
});
