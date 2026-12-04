// Framework-free so it can be tested with fake timers; useServerStatus wraps it for React.

export const POLL_INTERVAL_MS = 3000;
export const HEALTH_TIMEOUT_MS = 5000;
export const CONNECTED_NOTICE_MS = 3000;
export const SLOW_AFTER_MS = 120_000;

/** waiting: polling health. connected: just came up, show the notice. ready: notice gone. */
export type ServerPhase = "waiting" | "connected" | "ready";

export interface ServerStatus {
  phase: ServerPhase;
  /** Whole seconds spent waiting in the current wait. */
  elapsedSeconds: number;
  /** Waiting for longer than SLOW_AFTER_MS. */
  slow: boolean;
}

export interface ServerStatusMonitor {
  getStatus(): ServerStatus;
  subscribe(listener: () => void): () => void;
  /** Starts (or restarts) waiting and polling. */
  start(): void;
  /** A chat request failed with a network error or 5xx: wait for health again. */
  reportFailure(): void;
  stop(): void;
}

export interface ServerStatusOptions {
  healthUrl: string;
  fetch: typeof fetch;
}

export function createServerStatusMonitor({ healthUrl, fetch: fetchHealth }: ServerStatusOptions): ServerStatusMonitor {
  let status: ServerStatus = { phase: "waiting", elapsedSeconds: 0, slow: false };
  const listeners = new Set<() => void>();
  let timers: ReturnType<typeof setTimeout>[] = [];
  let ticker: ReturnType<typeof setInterval> | undefined;
  let waitingSince = 0;
  // Bumped on every (re)start and stop, so a health check from an earlier wait can't change the status.
  let generation = 0;

  const set = (next: Partial<ServerStatus>) => {
    status = { ...status, ...next };
    listeners.forEach((listener) => listener());
  };

  const later = (ms: number, run: () => void) => timers.push(setTimeout(run, ms));

  const clearAll = () => {
    timers.forEach(clearTimeout);
    timers = [];
    clearInterval(ticker);
    ticker = undefined;
  };

  async function isHealthy(): Promise<boolean> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const res = await fetchHealth(healthUrl, { signal: controller.signal, cache: "no-store" });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function poll(current: number) {
    const healthy = await isHealthy();
    if (current !== generation) return;
    if (!healthy) return later(POLL_INTERVAL_MS, () => void poll(current));
    clearAll();
    set({ phase: "connected", slow: false });
    later(CONNECTED_NOTICE_MS, () => set({ phase: "ready" }));
  }

  function beginWaiting() {
    clearAll();
    const current = ++generation;
    waitingSince = Date.now();
    set({ phase: "waiting", elapsedSeconds: 0, slow: false });
    ticker = setInterval(() => {
      const waited = Date.now() - waitingSince;
      set({ elapsedSeconds: Math.floor(waited / 1000), slow: waited >= SLOW_AFTER_MS });
    }, 1000);
    void poll(current);
  }

  return {
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: beginWaiting,
    reportFailure() {
      if (status.phase !== "waiting") beginWaiting();
    },
    stop() {
      generation++;
      clearAll();
    },
  };
}
