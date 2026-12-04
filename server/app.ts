import express, { type ErrorRequestHandler, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { createSessionStore, type SessionStore } from "./sessions.js";
import type { Agent, ChatMessage } from "./types.js";

export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_USER_TURNS = 20;
const AGENT_DEADLINE_MS = 100_000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 1000;
const DEFAULT_RATE_LIMIT = { windowMs: 10 * 60 * 1000, limit: 30 };

export interface AppOptions {
  agent: Agent;
  /** The one browser origin allowed to call the API. */
  clientOrigin: string;
  rateLimit?: { windowMs: number; limit: number };
  sessions?: SessionStore;
  maxUserTurns?: number;
  /** How long one turn may take; kept under the client's 120 s request timeout. */
  agentDeadlineMs?: number;
  log?: (entry: Record<string, unknown>) => void;
}

// Strict: a client can't smuggle in history or roles; only the new message is accepted.
const chatRequestSchema = z.strictObject({
  sessionId: z.uuid().optional(),
  message: z.string().trim().min(1, "Message is empty").max(MAX_MESSAGE_LENGTH, `Message is over ${MAX_MESSAGE_LENGTH} characters`),
});

type ErrorCode = "invalid_request" | "forbidden_origin" | "session_expired" | "session_busy" | "turn_limit" | "rate_limited" | "agent_failed" | "server_error";

/** Every error response is a fixed, server-written message: never tool output or a stack trace. */
const sendError = (res: Response, status: number, code: ErrorCode, error: string) => res.status(status).json({ error, code });

class DeadlineExceeded extends Error {
  override name = "DeadlineExceeded";
}

/**
 * Fails the turn if the agent takes longer than the client will wait (D21). The agent keeps
 * running in the background, but its reply is discarded and never saved to the history.
 */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new DeadlineExceeded()), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Error name and HTTP status only. Provider error messages can echo request details
 * (e.g. part of a rejected API key), and CLAUDE.md forbids logging the key.
 */
function describeError(error: unknown): { error: string; status?: number } {
  const name = error instanceof Error ? error.name : "unknown";
  const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : undefined;
  return status === undefined ? { error: name } : { error: name, status };
}

/**
 * The origin part of a URL ("https://x.onrender.com/" -> "https://x.onrender.com"), so a pasted
 * trailing slash or path can't silently fail every CORS check. Throws on a value that isn't a URL.
 */
export function normalizeOrigin(value: string): string {
  const origin = new URL(value.trim()).origin;
  if (origin === "null") throw new Error(`Not an http(s) origin: ${value}`);
  return origin;
}

function corsFor(clientOrigin: string): RequestHandler {
  return (req, res, next) => {
    const origin = req.headers.origin;
    // No Origin header: not a cross-origin browser request (health checks, curl). The rate limit still applies.
    if (origin === undefined) return next();
    if (origin !== clientOrigin) return sendError(res, 403, "forbidden_origin", "Origin not allowed.");
    res.vary("Origin");
    res.set("Access-Control-Allow-Origin", origin);
    if (req.method === "OPTIONS") {
      res.set({ "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600" });
      return res.sendStatus(204);
    }
    next();
  };
}

export function createApp(options: AppOptions) {
  const { agent, clientOrigin, maxUserTurns = MAX_USER_TURNS, agentDeadlineMs = AGENT_DEADLINE_MS } = options;
  const log = options.log ?? ((entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry })));
  const sessions = options.sessions ?? createSessionStore({ ttlMs: SESSION_TTL_MS, maxSessions: MAX_SESSIONS });
  const limits = options.rateLimit ?? DEFAULT_RATE_LIMIT;

  const app = express();
  app.disable("x-powered-by");
  app.use(corsFor(clientOrigin));

  // Answers without touching the model so the host and client can check liveness cheaply.
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post(
    "/api/chat",
    rateLimit({
      windowMs: limits.windowMs,
      limit: limits.limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_req, res) => sendError(res, 429, "rate_limited", "Too many messages. Please wait a few minutes and try again."),
    }),
    express.json({ limit: "20kb" }),
    async (req, res) => {
      const parsed = chatRequestSchema.safeParse(req.body);
      if (!parsed.success) return sendError(res, 400, "invalid_request", parsed.error.issues[0]?.message ?? "Invalid request.");
      const { sessionId, message } = parsed.data;

      const existing = sessionId === undefined ? undefined : sessions.get(sessionId);
      if (sessionId !== undefined && !existing) return sendError(res, 410, "session_expired", "This conversation has expired. Please start a new one.");
      if (existing?.busy) return sendError(res, 409, "session_busy", "Please wait for the current reply before sending another message.");
      const history = existing?.history ?? [];
      if (history.filter((m) => m.role === "user").length >= maxUserTurns) {
        return sendError(res, 429, "turn_limit", "This conversation has reached its message limit. Please start a new one.");
      }

      const userMessage: ChatMessage = { role: "user", content: message };
      const started = performance.now();
      if (existing) existing.busy = true;
      try {
        const { reply } = await withDeadline(agent([...history, userMessage]), agentDeadlineMs);
        // Saved only on success, so a failed turn can be retried without a dangling question,
        // and a first message that fails leaves no empty session behind.
        const session = existing ?? sessions.create();
        session.history.push(userMessage, { role: "assistant", content: reply });
        log({ event: "chat_turn", status: 200, latencyMs: Math.round(performance.now() - started) });
        return res.json({ sessionId: session.id, reply });
      } catch (error) {
        log({ event: "chat_error", ...describeError(error), latencyMs: Math.round(performance.now() - started) });
        return sendError(res, 502, "agent_failed", "Sorry, something went wrong on our side. Please try again.");
      } finally {
        if (existing) existing.busy = false;
      }
    },
  );

  const handleErrors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    // body-parser marks its errors with a type; anything else is unexpected.
    const type = typeof error === "object" && error !== null && "type" in error ? error.type : undefined;
    if (type === "entity.too.large") return sendError(res, 413, "invalid_request", "Request is too large.");
    if (type === "entity.parse.failed") return sendError(res, 400, "invalid_request", "Request body is not valid JSON.");
    log({ event: "server_error", error: error instanceof Error ? error.name : "unknown" });
    return sendError(res, 500, "server_error", "Something went wrong. Please try again.");
  };
  app.use(handleErrors);

  return app;
}
