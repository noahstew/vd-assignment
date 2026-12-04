import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECTED_NOTICE_MS,
  HEALTH_TIMEOUT_MS,
  POLL_INTERVAL_MS,
  SLOW_AFTER_MS,
  createServerStatusMonitor,
  type ServerStatusMonitor,
} from "../client/src/serverStatus.js";

const healthy = () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
const down = () => Promise.reject(new TypeError("fetch failed"));
/** A request that never answers until its signal aborts, like a server that is still waking up. */
const hanging = (_url: string | URL | Request, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));

let monitor: ServerStatusMonitor | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  monitor?.stop();
  monitor = undefined;
  vi.useRealTimers();
});

function startWith(fetchImpl: typeof fetch) {
  monitor = createServerStatusMonitor({ healthUrl: "/api/health", fetch: fetchImpl });
  monitor.start();
  return monitor;
}

describe("server status monitor", () => {
  it("polls until healthy, shows connected, then clears the notice", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementationOnce(down).mockImplementationOnce(down).mockImplementation(healthy);
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(m.getStatus().phase).toBe("waiting");

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(m.getStatus().phase).toBe("waiting");
    expect(m.getStatus().elapsedSeconds).toBe(3);

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(m.getStatus().phase).toBe("connected");

    await vi.advanceTimersByTimeAsync(CONNECTED_NOTICE_MS);
    expect(m.getStatus().phase).toBe("ready");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("gives up on a hanging health check after the timeout and tries again", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementationOnce(hanging).mockImplementation(healthy);
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(HEALTH_TIMEOUT_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1 + POLL_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(m.getStatus().phase).toBe("connected");
  });

  it("treats a non-OK response as not ready", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("Bad Gateway", { status: 502 }));
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(m.getStatus().phase).toBe("waiting");
  });

  it("switches to the slow message after two minutes and keeps polling", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(down);
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1000);
    expect(m.getStatus().slow).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.getStatus().slow).toBe(true);
    expect(m.getStatus().phase).toBe("waiting");
    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fetchMock.mock.calls.length).toBe(calls + 1);
    fetchMock.mockImplementation(healthy);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(m.getStatus()).toMatchObject({ phase: "connected", slow: false });
  });

  it("goes back to waiting after a failed request and reconnects", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(healthy);
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(CONNECTED_NOTICE_MS);
    expect(m.getStatus().phase).toBe("ready");

    fetchMock.mockImplementation(down);
    m.reportFailure();
    expect(m.getStatus()).toMatchObject({ phase: "waiting", elapsedSeconds: 0 });
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(m.getStatus().phase).toBe("waiting");

    fetchMock.mockImplementation(healthy);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(m.getStatus().phase).toBe("connected");
  });

  it("ignores a failure report while already waiting", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(down);
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    m.reportFailure();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("notifies subscribers on every change", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(healthy);
    monitor = createServerStatusMonitor({ healthUrl: "/api/health", fetch: fetchMock });
    const phases: string[] = [];
    const unsubscribe = monitor.subscribe(() => phases.push(monitor?.getStatus().phase ?? ""));
    monitor.start();
    await vi.advanceTimersByTimeAsync(CONNECTED_NOTICE_MS);
    unsubscribe();
    expect(phases).toContain("connected");
    expect(phases.at(-1)).toBe("ready");
  });

  it("stops polling after stop()", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(down);
    const m = startWith(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    m.stop();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
