import type { ToolCallRecord, ToolError } from "../types.js";

const field = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;

/**
 * Checks that need the turn's earlier tool calls, run before a tool. Returns a ToolError for the model, or null.
 * compute_budget's tradeInValue must be a median estimate_trade_in returned in this turn: tool results from earlier
 * turns are not in the history, so a value carried over is the model's recollection (eval case 19, D19).
 */
export function checkToolPreconditions(name: string, args: unknown, earlierCalls: readonly ToolCallRecord[]): ToolError | null {
  if (name !== "compute_budget") return null;
  const tradeInValue = field(args, "tradeInValue");
  // Non-numbers are the tool's own validation error; 0 means no trade-in, so there is no figure to check.
  if (typeof tradeInValue !== "number" || tradeInValue === 0) return null;
  const medians = earlierCalls.filter((call) => call.name === "estimate_trade_in").map((call) => field(call.result, "median"));
  if (medians.includes(tradeInValue)) return null;
  return {
    error:
      "tradeInValue must be the median that estimate_trade_in returned in this turn. " +
      "Call estimate_trade_in now with the customer's car details, then call compute_budget with its median.",
  };
}
