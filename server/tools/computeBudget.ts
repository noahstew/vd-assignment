import { z } from "zod";
import type { ToolError } from "../types.js";

export const MAX_AMOUNT = 10_000_000;

// Whole dollars only, so the arithmetic is exact and matches what the customer and
// estimate_trade_in give (Decision: D14).
const dollars = z.number().int().nonnegative().max(MAX_AMOUNT);

export const computeBudgetArgsSchema = z
  .object({
    cashBudget: dollars,
    tradeInValue: dollars,
    loanOwing: dollars.default(0),
  })
  .strict();

export type ComputeBudgetArgs = z.infer<typeof computeBudgetArgsSchema>;

export interface BudgetResult {
  equity: number;
  spendingPower: number;
  note: string;
}

/**
 * Trade-in equity and total spending power. Negative equity (owing more than the car is worth)
 * is returned as-is and reduces spending power; it is never clamped. Taxes and fees are excluded.
 */
export function computeBudget(args: unknown): BudgetResult | ToolError {
  const parsed = computeBudgetArgsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      error: "Invalid compute_budget arguments",
      details: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(arguments)"}: ${issue.message}`),
    };
  }

  const { cashBudget, tradeInValue, loanOwing } = parsed.data;
  const equity = tradeInValue - loanOwing;
  return {
    equity,
    spendingPower: cashBudget + equity,
    note: "Taxes and fees are not included. Based on a preliminary trade-in estimate, subject to inspection.",
  };
}
