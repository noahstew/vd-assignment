import { describe, expect, it } from "vitest";
import { computeBudget } from "../server/tools/computeBudget.js";

describe("computeBudget", () => {
  it("adds positive equity to the cash budget", () => {
    expect(computeBudget({ cashBudget: 25000, tradeInValue: 11200, loanOwing: 4000 })).toMatchObject({
      equity: 7200,
      spendingPower: 32200,
    });
  });

  it("treats a missing loan as zero", () => {
    expect(computeBudget({ cashBudget: 25000, tradeInValue: 11200 })).toMatchObject({
      equity: 11200,
      spendingPower: 36200,
    });
  });

  it("handles zero equity", () => {
    expect(computeBudget({ cashBudget: 20000, tradeInValue: 9000, loanOwing: 9000 })).toMatchObject({
      equity: 0,
      spendingPower: 20000,
    });
  });

  it("returns negative equity as-is, reducing spending power", () => {
    expect(computeBudget({ cashBudget: 20000, tradeInValue: 6100, loanOwing: 14000 })).toMatchObject({
      equity: -7900,
      spendingPower: 12100,
    });
  });

  it("returns spending power below zero rather than clamping it", () => {
    expect(computeBudget({ cashBudget: 1000, tradeInValue: 2000, loanOwing: 10000 })).toMatchObject({
      equity: -8000,
      spendingPower: -7000,
    });
  });

  it("works with no trade-in value and no cash", () => {
    expect(computeBudget({ cashBudget: 0, tradeInValue: 0 })).toMatchObject({ equity: 0, spendingPower: 0 });
  });

  it("notes that taxes and fees are not included", () => {
    expect(computeBudget({ cashBudget: 25000, tradeInValue: 11200 })).toMatchObject({
      note: expect.stringMatching(/taxes and fees/i),
    });
  });

  describe("invalid input", () => {
    const valid = { cashBudget: 25000, tradeInValue: 11200, loanOwing: 4000 };
    const cases: [string, unknown][] = [
      ["missing cashBudget", { tradeInValue: 11200 }],
      ["missing tradeInValue", { cashBudget: 25000 }],
      ["a negative amount", { ...valid, loanOwing: -4000 }],
      ["a string amount", { ...valid, cashBudget: "$25,000" }],
      ["cents (amounts are whole dollars)", { ...valid, cashBudget: 25000.5 }],
      ["an absurd amount", { ...valid, cashBudget: 1e12 }],
      ["an unknown field", { ...valid, taxRate: 0.13 }],
      ["a non-object", "25000"],
      ["NaN", { ...valid, tradeInValue: Number.NaN }],
    ];
    it.each(cases)("rejects %s with a ToolError", (_label, args) => {
      const result = computeBudget(args);
      expect(result).toMatchObject({ error: "Invalid compute_budget arguments" });
      expect("details" in result && result.details?.length).toBeGreaterThan(0);
    });
  });
});
