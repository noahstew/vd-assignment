import { describe, expect, it } from "vitest";
import { checkToolPreconditions } from "../server/tools/preconditions.js";
import type { ToolCallRecord } from "../server/types.js";

const estimate: ToolCallRecord = {
  name: "estimate_trade_in",
  args: { make: "Honda", model: "Civic", year: 2018, km: 92000, condition: "good" },
  result: { status: "estimate", low: 10100, median: 11200, high: 12100 },
};
const budget = (tradeInValue: unknown) => ({ cashBudget: 25000, tradeInValue, loanOwing: 0 });

describe("checkToolPreconditions", () => {
  it("allows compute_budget with the median from this turn's estimate", () => {
    expect(checkToolPreconditions("compute_budget", budget(11200), [estimate])).toBeNull();
  });

  it("rejects a tradeInValue that no estimate in this turn returned", () => {
    expect(checkToolPreconditions("compute_budget", budget(11100), [estimate])?.error).toMatch(/call estimate_trade_in/i);
    expect(checkToolPreconditions("compute_budget", budget(11200), [])?.error).toMatch(/median/);
  });

  it("rejects the low or high instead of the median", () => {
    expect(checkToolPreconditions("compute_budget", budget(10100), [estimate])).not.toBeNull();
  });

  it("does not accept a median from a needs_appraisal result or another tool", () => {
    const appraisal = { ...estimate, result: { status: "needs_appraisal", reason: "x" } };
    const other = { name: "search_inventory", args: {}, result: { median: 11200 } };
    expect(checkToolPreconditions("compute_budget", budget(11200), [appraisal, other])).not.toBeNull();
  });

  it("leaves a zero trade-in, invalid args and other tools to the tools themselves", () => {
    expect(checkToolPreconditions("compute_budget", budget(0), [])).toBeNull();
    expect(checkToolPreconditions("compute_budget", budget("11200"), [])).toBeNull();
    expect(checkToolPreconditions("compute_budget", null, [])).toBeNull();
    expect(checkToolPreconditions("search_inventory", { maxPrice: 1 }, [])).toBeNull();
  });
});
