const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
// The agent can make several slow model calls in one turn (D11), so allow well over a minute.
const CHAT_TIMEOUT_MS = 120_000;

export const HEALTH_URL = `${API_BASE}/api/health`;

export type ChatResult =
  | { ok: true; sessionId: string; reply: string }
  /** unavailable: network error, timeout or a 5xx from the host. expired: the server no longer has this conversation. rejected: the API refused or failed the turn. */
  | { ok: false; kind: "unavailable" | "expired" | "rejected"; message: string };

const UNAVAILABLE = "We couldn't reach the server. Your message is still in the box; please try again once it's connected.";

function readString(body: unknown, key: string): string | undefined {
  if (typeof body !== "object" || body === null || !(key in body)) return undefined;
  const value: unknown = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

export async function sendChat(message: string, sessionId: string | undefined): Promise<ChatResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sessionId ? { sessionId, message } : { message }),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, kind: "unavailable", message: UNAVAILABLE };
  }

  const body: unknown = await res.json().catch(() => undefined);
  const error = readString(body, "error") ?? "Something went wrong. Please try again.";
  // Our API answered but the model call failed: the server is up, so don't show the "starting up" banner.
  if (readString(body, "code") === "agent_failed") return { ok: false, kind: "rejected", message: error };
  // Any other 5xx, including the host's own 502/503 while the service is asleep or restarting.
  if (res.status >= 500) return { ok: false, kind: "unavailable", message: UNAVAILABLE };
  if (res.status === 410) return { ok: false, kind: "expired", message: error };
  if (!res.ok) return { ok: false, kind: "rejected", message: error };

  const reply = readString(body, "reply");
  const newSessionId = readString(body, "sessionId");
  if (reply === undefined || newSessionId === undefined) return { ok: false, kind: "unavailable", message: UNAVAILABLE };
  return { ok: true, sessionId: newSessionId, reply };
}
