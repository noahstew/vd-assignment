/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendChat } from "../client/src/api.js";

const respond = (status: number, body: unknown) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendChat", () => {
  it("returns the reply and session id", async () => {
    vi.stubGlobal("fetch", respond(200, { sessionId: "s1", reply: "Hello" }));
    expect(await sendChat("Hi", undefined)).toEqual({ ok: true, sessionId: "s1", reply: "Hello" });
  });

  it("treats a network error as unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed")));
    expect(await sendChat("Hi", undefined)).toMatchObject({ ok: false, kind: "unavailable" });
  });

  it("treats a host 502 or 503 without our error code as unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response("Bad Gateway", { status: 502 })));
    expect(await sendChat("Hi", undefined)).toMatchObject({ ok: false, kind: "unavailable" });
  });

  it("does not report the server as down when the agent failed", async () => {
    vi.stubGlobal("fetch", respond(502, { error: "Sorry, something went wrong on our side.", code: "agent_failed" }));
    expect(await sendChat("Hi", "s1")).toEqual({ ok: false, kind: "rejected", message: "Sorry, something went wrong on our side." });
  });

  it("reports an expired session", async () => {
    vi.stubGlobal("fetch", respond(410, { error: "Expired", code: "session_expired" }));
    expect(await sendChat("Hi", "s1")).toMatchObject({ ok: false, kind: "expired" });
  });

  it("passes on the server's message for other 4xx", async () => {
    vi.stubGlobal("fetch", respond(429, { error: "Too many messages.", code: "rate_limited" }));
    expect(await sendChat("Hi", "s1")).toEqual({ ok: false, kind: "rejected", message: "Too many messages." });
  });
});
