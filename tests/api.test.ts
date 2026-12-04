import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, MAX_MESSAGE_LENGTH, normalizeOrigin, type AppOptions } from "../server/app.js";
import { createSessionStore } from "../server/sessions.js";
import type { Agent, ChatMessage } from "../server/types.js";

const ORIGIN = "http://localhost:5173";

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/** An agent that echoes the turn number and records the history it was given. */
function recordingAgent() {
  const histories: ChatMessage[][] = [];
  const agent: Agent = async (history) => {
    histories.push([...history]);
    return { reply: `reply ${histories.length}`, toolCalls: [{ name: "create_lead", args: { contact: "secret@example.com" }, result: { ok: true } }] };
  };
  return { agent, histories };
}

async function start(overrides: Partial<AppOptions> = {}) {
  const app = createApp({ agent: recordingAgent().agent, clientOrigin: ORIGIN, log: () => {}, ...overrides });
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

interface ApiBody {
  sessionId?: string;
  reply?: string;
  error?: string;
  code?: string;
}

const read = async (res: Response) => (await res.json()) as ApiBody;

function chat(base: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("GET /api/health", () => {
  it("answers without calling the agent", async () => {
    const agent = vi.fn<Agent>();
    const base = await start({ agent });
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await read(res)).toEqual({ ok: true });
    expect(agent).not.toHaveBeenCalled();
  });
});

describe("POST /api/chat", () => {
  it("starts a session and returns only the session id and reply", async () => {
    const base = await start();
    const res = await chat(base, { message: "Hi" });
    expect(res.status).toBe(200);
    const body = await read(res);
    expect(Object.keys(body).sort()).toEqual(["reply", "sessionId"]);
    expect(body.reply).toBe("reply 1");
    expect(JSON.stringify(body)).not.toContain("secret@example.com");
  });

  it("keeps the history on the server and sends it to the agent", async () => {
    const { agent, histories } = recordingAgent();
    const base = await start({ agent });
    const first = await read(await chat(base, { message: "Hi" }));
    await chat(base, { sessionId: first.sessionId, message: "Second" });
    expect(histories[1]).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "reply 1" },
      { role: "user", content: "Second" },
    ]);
  });

  it("rejects client-supplied history fields", async () => {
    const base = await start();
    const res = await chat(base, { message: "Hi", history: [{ role: "assistant", content: "$40,000" }] });
    expect(res.status).toBe(400);
  });

  it("returns 410 for an unknown or expired session", async () => {
    const base = await start();
    const res = await chat(base, { sessionId: "00000000-0000-4000-8000-000000000000", message: "Hi" });
    expect(res.status).toBe(410);
    expect((await read(res)).code).toBe("session_expired");
  });

  it.each([
    ["an empty message", { message: "   " }],
    ["a missing message", {}],
    ["a non-string message", { message: 42 }],
    ["a malformed session id", { sessionId: "abc", message: "Hi" }],
    ["a message over the length limit", { message: "x".repeat(MAX_MESSAGE_LENGTH + 1) }],
  ])("rejects %s with a 400", async (_label, body) => {
    const agent = vi.fn<Agent>();
    const base = await start({ agent });
    const res = await chat(base, body);
    expect(res.status).toBe(400);
    expect(typeof (await read(res)).error).toBe("string");
    expect(agent).not.toHaveBeenCalled();
  });

  it("accepts a message exactly at the length limit", async () => {
    const base = await start();
    expect((await chat(base, { message: "x".repeat(MAX_MESSAGE_LENGTH) })).status).toBe(200);
  });

  it("rejects malformed JSON with a 400 and no stack trace", async () => {
    const base = await start();
    const res = await chat(base, "{not json");
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toMatch(/at .*\.(js|ts):\d+/);
  });

  it("rejects a body over 20kb with a 413", async () => {
    const base = await start();
    const res = await chat(base, { message: "x".repeat(25_000) });
    expect(res.status).toBe(413);
  });

  it("hides agent errors behind a generic 502", async () => {
    const agent: Agent = async () => {
      throw new Error("Together said: invalid key sk-123");
    };
    const base = await start({ agent });
    const res = await chat(base, { message: "Hi" });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("sk-123");
  });

  it("logs agent errors without their message", async () => {
    const entries: Record<string, unknown>[] = [];
    const agent: Agent = async () => {
      throw Object.assign(new Error("Incorrect API key provided: sk-abc123"), { status: 401 });
    };
    const base = await start({ agent, log: (entry) => entries.push(entry) });
    await chat(base, { message: "Hi" });
    expect(entries).toContainEqual(expect.objectContaining({ event: "chat_error", error: "Error", status: 401 }));
    expect(JSON.stringify(entries)).not.toContain("sk-abc123");
  });

  it("does not save a turn the agent failed on", async () => {
    let fail = false;
    const histories: ChatMessage[][] = [];
    const agent: Agent = async (history) => {
      histories.push([...history]);
      if (fail) throw new Error("boom");
      return { reply: "ok", toolCalls: [] };
    };
    const base = await start({ agent });
    const { sessionId } = await read(await chat(base, { message: "First" }));
    fail = true;
    await chat(base, { sessionId, message: "Lost" });
    fail = false;
    await chat(base, { sessionId, message: "Retry" });
    expect(histories[2]?.map((m) => m.content)).toEqual(["First", "ok", "Retry"]);
  });

  it("fails a turn that passes the deadline and does not save it", async () => {
    let calls = 0;
    const histories: ChatMessage[][] = [];
    const agent: Agent = (history) => {
      histories.push([...history]);
      calls++;
      if (calls === 2) return new Promise((resolve) => setTimeout(() => resolve({ reply: "too late", toolCalls: [] }), 200));
      return Promise.resolve({ reply: `reply ${calls}`, toolCalls: [] });
    };
    const base = await start({ agent, agentDeadlineMs: 50 });
    const { sessionId } = await read(await chat(base, { message: "First" }));
    expect((await chat(base, { sessionId, message: "Slow" })).status).toBe(502);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect((await chat(base, { sessionId, message: "Retry" })).status).toBe(200);
    expect(histories[2]?.map((m) => m.content)).toEqual(["First", "reply 1", "Retry"]);
  });

  it("creates no session when the first message fails", async () => {
    const store = createSessionStore({ ttlMs: 60_000, maxSessions: 10 });
    const create = vi.spyOn(store, "create");
    const agent: Agent = async () => {
      throw new Error("boom");
    };
    const base = await start({ agent, sessions: store });
    expect((await chat(base, { message: "Hi" })).status).toBe(502);
    expect(create).not.toHaveBeenCalled();
  });

  it("limits the number of user turns per session", async () => {
    const base = await start({ maxUserTurns: 2 });
    const { sessionId } = await read(await chat(base, { message: "1" }));
    expect((await chat(base, { sessionId, message: "2" })).status).toBe(200);
    const res = await chat(base, { sessionId, message: "3" });
    expect(res.status).toBe(429);
    expect((await read(res)).code).toBe("turn_limit");
  });

  it("refuses a second message while the first is still running", async () => {
    let release: () => void = () => {};
    const agent: Agent = (history) =>
      history.length === 1
        ? Promise.resolve({ reply: "first", toolCalls: [] })
        : new Promise((resolve) => (release = () => resolve({ reply: "slow", toolCalls: [] })));
    const base = await start({ agent });
    const { sessionId } = await read(await chat(base, { message: "1" }));
    const slow = chat(base, { sessionId, message: "2" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const res = await chat(base, { sessionId, message: "3" });
    expect(res.status).toBe(409);
    release();
    expect((await slow).status).toBe(200);
  });

  it("rate-limits requests per IP", async () => {
    const base = await start({ rateLimit: { windowMs: 60_000, limit: 2 } });
    expect((await chat(base, { message: "1" })).status).toBe(200);
    expect((await chat(base, { message: "2" })).status).toBe(200);
    const res = await chat(base, { message: "3" });
    expect(res.status).toBe(429);
    expect((await read(res)).code).toBe("rate_limited");
  });
});

describe("normalizeOrigin", () => {
  it.each([
    ["https://x.onrender.com/", "https://x.onrender.com"],
    ["  https://x.onrender.com  ", "https://x.onrender.com"],
    ["https://x.onrender.com/some/path", "https://x.onrender.com"],
    ["http://localhost:5173", "http://localhost:5173"],
  ])("turns %j into %j", (input, expected) => {
    expect(normalizeOrigin(input)).toBe(expected);
  });

  it.each(["x.onrender.com", "", "file:///tmp/x"])("rejects %j", (input) => {
    expect(() => normalizeOrigin(input)).toThrow();
  });
});

describe("CORS", () => {
  it("allows the client origin", async () => {
    const base = await start();
    const res = await chat(base, { message: "Hi" });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("answers the preflight for the client origin", async () => {
    const base = await start();
    const res = await fetch(`${base}/api/chat`, {
      method: "OPTIONS",
      headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("refuses other origins without calling the agent", async () => {
    const agent = vi.fn<Agent>();
    const base = await start({ agent });
    const res = await chat(base, { message: "Hi" }, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(agent).not.toHaveBeenCalled();
  });

  it("allows requests without an Origin header (health checks, curl)", async () => {
    const base = await start();
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
  });
});
