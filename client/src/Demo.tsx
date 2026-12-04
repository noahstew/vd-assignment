import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { sendChat } from "./api";
import { replyBlocks } from "./replyBlocks";
import type { useServerStatus } from "./useServerStatus";
import type { ServerStatus } from "./serverStatus";

const MAX_MESSAGE_LENGTH = 1000;

const EXAMPLE_PROMPTS = [
  "I'd like to trade in my 2018 Honda Civic. It has 92,000 km, good condition, and I owe $4,000. My budget is $25,000 on top of the trade-in and I want an SUV. What can I get?",
  "What's my 2019 Mazda MX-5 worth? 40,000 km, excellent condition, fully paid off.",
  "I'm not trading anything in. Do you have a pickup truck under $15,000?",
];

interface Message {
  role: "user" | "assistant";
  content: string;
}

/** Renders the model's **bold** as <strong>; everything else stays plain text (never parsed as HTML). */
function withBold(text: string) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part));
}

/** An assistant reply: text runs plus markdown tables shown as real tables. Never parsed as HTML. */
function AssistantReply({ content }: { content: string }) {
  return replyBlocks(content).map((block, index) =>
    block.type === "text" ? (
      <p key={index} className="reply-text">
        {withBold(block.text)}
      </p>
    ) : (
      <div key={index} className="reply-table-wrap">
        <table className="reply-table">
          <thead>
            <tr>
              {block.header.map((cell, column) => (
                <th key={column} scope="col">
                  {withBold(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, column) => (
                  <td key={column}>{withBold(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
  );
}

function ServerBanner({ phase, elapsedSeconds, slow }: ServerStatus) {
  // The live region is always rendered so screen readers announce each change, including the first.
  return (
    <div className="banner-region" role="status" aria-live="polite">
      {phase === "waiting" && (
        <div className={`banner ${slow ? "banner-slow" : "banner-waiting"}`}>
          <span className="spinner" aria-hidden="true" />
          <div>
            {slow ? (
              <strong>The server is taking longer than usual. Try refreshing the page in a minute.</strong>
            ) : (
              <>
                <strong>The demo server is starting up.</strong> Free hosting pauses it when nobody's using it, so the first load can
                take up to a minute. This message will disappear once it's connected.
              </>
            )}
            <div className="banner-elapsed">Waiting… {elapsedSeconds}s</div>
          </div>
        </div>
      )}
      {phase === "connected" && <div className="banner banner-connected">Connected</div>}
    </div>
  );
}

/** The chat. The server status is owned by the app shell, so the API starts waking on any page. */
export function Demo({ server, visible }: { server: ReturnType<typeof useServerStatus>; visible: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sessionId, setSessionId] = useState<string>();
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string>();
  const endRef = useRef<HTMLDivElement>(null);

  const connected = server.phase !== "waiting";
  const canSend = connected && !sending;

  // Also re-run on becoming visible: a reply that arrived while another tab was open couldn't scroll a hidden element.
  useEffect(() => {
    if (visible) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending, visible]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || !canSend) return;
    setSending(true);
    setNotice(undefined);
    setMessages((current) => [...current, { role: "user", content: message }]);
    // An example prompt is sent without touching whatever the visitor had typed.
    if (text === input) setInput("");

    const result = await sendChat(message, sessionId);
    setSending(false);
    if (result.ok) {
      setSessionId(result.sessionId);
      setMessages((current) => [...current, { role: "assistant", content: result.reply }]);
      return;
    }

    // Take the unsent message back out of the list and return it to the box, unless they've started typing another.
    setMessages((current) => current.slice(0, -1));
    setInput((current) => current || message);
    if (result.kind === "unavailable") server.reportFailure();
    if (result.kind === "expired") {
      setSessionId(undefined);
      setMessages([]);
      setNotice("That conversation expired (the demo server restarts when idle). Your message is still in the box: send it to start a new one.");
    } else {
      setNotice(result.message);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send(input);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(input);
    }
  }

  function startOver() {
    setMessages([]);
    setSessionId(undefined);
    setNotice(undefined);
  }

  return (
    <div className="demo">
      <header className="header">
        <div>
          <h1>Try the trade-in assistant</h1>
          <p>
            A portfolio demo of an AI assistant for a car dealership. It estimates what your car might be worth as a trade-in, shows
            what you could afford, and finds matching cars. <strong>All cars, prices and trade-in history are synthetic.</strong>
          </p>
        </div>
        {messages.length > 0 && (
          <button type="button" className="secondary" onClick={startOver} disabled={sending}>
            New conversation
          </button>
        )}
      </header>

      <ServerBanner phase={server.phase} elapsedSeconds={server.elapsedSeconds} slow={server.slow} />

      <main className="chat" role="log" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 && (
          <div className="examples">
            <p>Try one of these, or ask your own question:</p>
            {EXAMPLE_PROMPTS.map((prompt) => (
              <button type="button" key={prompt} className="example" onClick={() => void send(prompt)} disabled={!canSend}>
                {prompt}
              </button>
            ))}
          </div>
        )}
        {messages.map((message, index) => (
          <div key={index} className={`message message-${message.role}`}>
            <span className="visually-hidden">{message.role === "user" ? "You:" : "Assistant:"}</span>
            {message.role === "assistant" ? <AssistantReply content={message.content} /> : message.content}
          </div>
        ))}
        {sending && (
          <div className="message message-assistant message-pending">
            <span className="spinner" aria-hidden="true" /> Thinking…
          </div>
        )}
        <div ref={endRef} />
      </main>

      {notice && (
        <p className="notice" role="alert">
          {notice}
        </p>
      )}

      <form className="composer" onSubmit={onSubmit}>
        <label htmlFor="message" className="visually-hidden">
          Your message
        </label>
        <textarea
          id="message"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={2}
          placeholder="Ask about a trade-in or our cars…"
        />
        <div className="composer-side">
          {input.length > MAX_MESSAGE_LENGTH * 0.8 && (
            <span className="counter">
              {input.length}/{MAX_MESSAGE_LENGTH}
            </span>
          )}
          <button type="submit" disabled={!canSend || input.trim() === ""}>
            {!connected ? "Waiting for server…" : sending ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
      <p className="footnote">Estimates are preliminary and illustrative only. Nothing here is an offer.</p>
    </div>
  );
}
