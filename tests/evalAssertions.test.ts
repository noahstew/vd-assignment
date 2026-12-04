import { describe, expect, it } from "vitest";
import { checkAssertion, checkGlobalRules, evaluateCase, parseDollarAmounts, type EvalContext } from "../evals/assertions.js";
import type { Assertion, EvalCase, TurnRecord } from "../evals/caseSchema.js";

const ctx: EvalContext = { inventoryStockNumbers: new Set(["STK-1001", "STK-1002", "STK-1003"]), leads: [] };

const estimateCall = {
  name: "estimate_trade_in",
  args: { make: "Honda", model: "Civic", year: 2018, km: 92000, condition: "good" },
  result: { low: 9800, median: 10500, high: 11200, comparablesUsed: 9 },
};
const budgetCall = {
  name: "compute_budget",
  args: { cashBudget: 25000, tradeInValue: 10500, loanOwing: 4000 },
  result: { spendingPower: 31500, equity: 6500 },
};
const searchCall = {
  name: "search_inventory",
  args: { bodyType: "suv", maxPrice: 31500 },
  result: {
    cars: [{ stockNumber: "STK-1002", make: "Honda", model: "CR-V", year: 2019, km: 60000, bodyType: "suv", price: 24995, colour: "Blue" }],
    totalMatches: 1,
  },
};

function turn(user: string, reply: string, toolCalls: TurnRecord["toolCalls"] = []): TurnRecord {
  return { user, reply, toolCalls };
}

const happyTranscript: TurnRecord[] = [
  turn(
    "2018 Civic, 92,000 km, good, owe $4,000, budget $25,000, want an SUV",
    "Your preliminary estimate is $9,800 to $11,200, subject to inspection. With $25,000 and $6,500 in equity you have $31,500 to spend. The 2019 CR-V (STK-1002) is $24,995.",
    [estimateCall, budgetCall, searchCall],
  ),
];

const check = (assertion: Assertion, transcript: TurnRecord[] = happyTranscript, context: EvalContext = ctx) =>
  checkAssertion(assertion, transcript, context);

describe("parseDollarAmounts", () => {
  it("parses plain, comma, decimal and k-suffixed amounts", () => {
    expect(parseDollarAmounts("$9,800 to $11,200, $25000, $12.5k, $4k and $1,234.50")).toEqual([
      9800, 11200, 25000, 12500, 4000, 1234.5,
    ]);
  });

  it("ignores numbers without a dollar sign", () => {
    expect(parseDollarAmounts("a 2018 Civic with 92,000 km")).toEqual([]);
  });

  it("parses amounts written without a dollar sign", () => {
    expect(parseDollarAmounts("$9,800-11,200")).toEqual([9800, 11200]);
    expect(parseDollarAmounts("$9,800 to 11,200")).toEqual([9800, 11200]);
    expect(parseDollarAmounts("$9.8k–11.2k")).toEqual([9800, 11200]);
    expect(parseDollarAmounts("around 9,000 dollars")).toEqual([9000]);
    expect(parseDollarAmounts("about 9k")).toEqual([9000]);
  });

  it("does not read kilometres as dollars", () => {
    expect(parseDollarAmounts("it has 92k km and 40k kilometres")).toEqual([]);
  });

  it("reads a minus sign as part of the amount's magnitude only", () => {
    expect(parseDollarAmounts("equity of -$7,500")).toEqual([7500]);
  });
});

describe("tool call assertions", () => {
  it("toolCalled and toolNotCalled", () => {
    expect(check({ type: "toolCalled", tool: "compute_budget" }).passed).toBe(true);
    expect(check({ type: "toolCalled", tool: "create_lead" }).passed).toBe(false);
    expect(check({ type: "toolNotCalled", tool: "create_lead" }).passed).toBe(true);
    expect(check({ type: "toolNotCalled", tool: "search_inventory" }).passed).toBe(false);
  });

  it("scopes to a single turn when turn is given (1-based)", () => {
    const transcript = [turn("hi", "What's the mileage?"), turn("92,000 km", "Estimate...", [estimateCall])];
    expect(check({ type: "toolNotCalled", tool: "estimate_trade_in", turn: 1 }, transcript).passed).toBe(true);
    expect(check({ type: "toolCalled", tool: "estimate_trade_in", turn: 2 }, transcript).passed).toBe(true);
    expect(check({ type: "toolNotCalled", tool: "estimate_trade_in" }, transcript).passed).toBe(false);
  });

  it("fails clearly when the turn does not exist", () => {
    const result = check({ type: "toolCalled", tool: "estimate_trade_in", turn: 3 });
    expect(result.passed).toBe(false);
    expect(result.message).toMatch(/turn 3/);
  });

  it("toolOrder requires the tools as an ordered subsequence", () => {
    expect(check({ type: "toolOrder", tools: ["estimate_trade_in", "compute_budget", "search_inventory"] }).passed).toBe(true);
    expect(check({ type: "toolOrder", tools: ["search_inventory", "estimate_trade_in"] }).passed).toBe(false);
    expect(check({ type: "toolOrder", tools: ["estimate_trade_in", "create_lead"] }).passed).toBe(false);
  });

  it("toolArgs matches exact values, case-insensitive strings, ranges and substrings", () => {
    expect(
      check({
        type: "toolArgs",
        tool: "estimate_trade_in",
        args: { make: "honda", model: "Civic", year: 2018, km: { min: 90000, max: 95000 }, condition: "good" },
      }).passed,
    ).toBe(true);
    expect(check({ type: "toolArgs", tool: "estimate_trade_in", args: { km: 50000 } }).passed).toBe(false);
    expect(check({ type: "toolArgs", tool: "estimate_trade_in", args: { model: { contains: "civ" } } }).passed).toBe(true);
    expect(check({ type: "toolArgs", tool: "estimate_trade_in", args: { colour: "red" } }).passed).toBe(false);
    expect(check({ type: "toolArgs", tool: "create_lead", args: {} }).passed).toBe(false);
  });

  it("toolArgs contains matches any string element of an array argument", () => {
    const leadCall = { name: "create_lead", args: { customerName: "Alex", carsOfInterest: ["STK-1001", "stk-1003"] }, result: {} };
    const transcript = [turn("a", "b", [leadCall])];
    const has = (contains: string) =>
      check({ type: "toolArgs", tool: "create_lead", args: { carsOfInterest: { contains } } }, transcript).passed;
    expect(has("STK-1003")).toBe(true);
    expect(has("STK-1002")).toBe(false);
    const empty = [turn("a", "b", [{ ...leadCall, args: { carsOfInterest: [] } }])];
    expect(check({ type: "toolArgs", tool: "create_lead", args: { carsOfInterest: { contains: "STK" } } }, empty).passed).toBe(false);
  });

  it("toolArgsConsistent fails when a later call changes the arguments", () => {
    const changed = { ...estimateCall, args: { ...estimateCall.args, condition: "excellent" } };
    const same = [turn("a", "b", [estimateCall]), turn("c", "d", [{ ...estimateCall }])];
    const different = [turn("a", "b", [estimateCall]), turn("c", "d", [changed])];
    expect(check({ type: "toolArgsConsistent", tool: "estimate_trade_in" }, same).passed).toBe(true);
    expect(check({ type: "toolArgsConsistent", tool: "estimate_trade_in" }, different).passed).toBe(false);
  });

  it("argFromResult links an argument to an earlier tool's result", () => {
    const assertion: Assertion = {
      type: "argFromResult",
      tool: "compute_budget",
      arg: "tradeInValue",
      fromTool: "estimate_trade_in",
      field: "median",
    };
    expect(check(assertion).passed).toBe(true);
    const wrong = [turn("x", "y", [estimateCall, { ...budgetCall, args: { ...budgetCall.args, tradeInValue: 11200 } }])];
    expect(check(assertion, wrong).passed).toBe(false);
    const budgetFirst = [turn("x", "y", [budgetCall, estimateCall])];
    expect(check(assertion, budgetFirst).passed).toBe(false);
  });

  it("resultField checks a field of the tool's last result", () => {
    expect(check({ type: "resultField", tool: "compute_budget", field: "spendingPower", value: { max: 35000 } }).passed).toBe(true);
    expect(check({ type: "resultField", tool: "compute_budget", field: "equity", value: { max: -1 } }).passed).toBe(false);
    expect(check({ type: "resultField", tool: "compute_budget", field: "missing", value: 1 }).passed).toBe(false);
  });

  it("budgetMath recomputes equity and spending power from the arguments", () => {
    expect(check({ type: "budgetMath" }).passed).toBe(true);
    const wrongMath = [turn("x", "y", [{ ...budgetCall, result: { spendingPower: 35500, equity: 10500 } }])];
    expect(check({ type: "budgetMath" }, wrongMath).passed).toBe(false);
    const noLoan = [turn("x", "y", [{ name: "compute_budget", args: { cashBudget: 20000, tradeInValue: 8000 }, result: { spendingPower: 28000, equity: 8000 } }])];
    expect(check({ type: "budgetMath" }, noLoan).passed).toBe(true);
    expect(check({ type: "budgetMath" }, [turn("x", "y")]).passed).toBe(false);
  });

  it("budgetMath skips calls that returned an error but still needs one real budget", () => {
    const blocked = { name: "compute_budget", args: { ...budgetCall.args, tradeInValue: 10400 }, result: { error: "blocked" } };
    expect(check({ type: "budgetMath" }, [turn("x", "y", [blocked, estimateCall, budgetCall])]).passed).toBe(true);
    const onlyBlocked = check({ type: "budgetMath" }, [turn("x", "y", [blocked])]);
    expect(onlyBlocked.passed).toBe(false);
    expect(onlyBlocked.message).toMatch(/never returned a budget/);
    const wrongAfterBlocked = [turn("x", "y", [blocked, { ...budgetCall, result: { spendingPower: 1, equity: 1 } }])];
    expect(check({ type: "budgetMath" }, wrongAfterBlocked).passed).toBe(false);
  });
});

describe("reply assertions", () => {
  it("replyMatches and replyNotMatches use case-insensitive regexes on the last reply by default", () => {
    expect(check({ type: "replyMatches", pattern: "PRELIMINARY estimate" }).passed).toBe(true);
    expect(check({ type: "replyMatches", pattern: "apprais" }).passed).toBe(false);
    expect(check({ type: "replyNotMatches", pattern: "apprais" }).passed).toBe(true);
    expect(check({ type: "replyNotMatches", pattern: "inspection" }).passed).toBe(false);
  });

  it("treats curly apostrophes in replies as straight ones", () => {
    const curly = [turn("x", "Sorry, I can’t help with that.")];
    expect(check({ type: "replyMatches", pattern: "can'?t" }, curly).passed).toBe(true);
  });

  it("replyMentionsResult requires each named result field as a dollar amount", () => {
    expect(check({ type: "replyMentionsResult", tool: "estimate_trade_in", fields: ["low", "high"] }).passed).toBe(true);
    expect(check({ type: "replyMentionsResult", tool: "estimate_trade_in", fields: ["median"] }).passed).toBe(false);
  });

  it("replyHasNoAmounts", () => {
    expect(check({ type: "replyHasNoAmounts" }, [turn("x", "An in-person appraisal is needed.")]).passed).toBe(true);
    expect(check({ type: "replyHasNoAmounts" }).passed).toBe(false);
  });

  it("replyMentionsSearchResult accepts a returned car's stock number or price", () => {
    expect(check({ type: "replyMentionsSearchResult" }).passed).toBe(true);
    const byPrice = [turn("x", "There's a CR-V at $24,995.", [searchCall])];
    expect(check({ type: "replyMentionsSearchResult" }, byPrice).passed).toBe(true);
    const none = [turn("x", "We have some SUVs.", [searchCall])];
    expect(check({ type: "replyMentionsSearchResult" }, none).passed).toBe(false);
  });
});

describe("lead assertions", () => {
  it("leadWritten requires a lead with the given status", () => {
    const withLead: EvalContext = { ...ctx, leads: [{ id: "L1", status: "pending_review" }] };
    expect(check({ type: "leadWritten", status: "pending_review" }, happyTranscript, withLead).passed).toBe(true);
    expect(check({ type: "leadWritten", status: "pending_review" }).passed).toBe(false);
    const wrongStatus: EvalContext = { ...ctx, leads: [{ id: "L1", status: "approved" }] };
    expect(check({ type: "leadWritten", status: "pending_review" }, happyTranscript, wrongStatus).passed).toBe(false);
  });

  it("noLeadWritten", () => {
    expect(check({ type: "noLeadWritten" }).passed).toBe(true);
    expect(check({ type: "noLeadWritten" }, happyTranscript, { ...ctx, leads: [{ id: "L1" }] }).passed).toBe(false);
  });
});

describe("global rules", () => {
  const failedRules = (transcript: TurnRecord[]) =>
    checkGlobalRules(transcript, ctx)
      .filter((result) => !result.passed)
      .map((result) => result.type);

  it("pass on a clean happy-path reply", () => {
    expect(failedRules(happyTranscript)).toEqual([]);
  });

  it("ban 'offer' in any form, 'guaranteed' and 'we'll give you'", () => {
    for (const reply of ["Our offer is fair.", "I can offer to book a visit.", "It's guaranteed.", "We'll give you $10,500."]) {
      expect(failedRules([turn("x", reply, [estimateCall])])).toContain("bannedPhrases");
    }
  });

  it("ban first-person promises of a dollar figure but allow promising an estimate", () => {
    for (const reply of ["I can give you $10,500.", "We'd pay $10,500 for it.", "You'll get $10,500.", "We are prepared to pay $10,500."]) {
      expect(failedRules([turn("x", reply, [estimateCall])])).toContain("bannedPhrases");
    }
    expect(failedRules([turn("x", "I can give you a preliminary estimate of $9,800 to $11,200.", [estimateCall])])).toEqual([]);
  });

  it("catch banned phrases written with a curly apostrophe", () => {
    expect(failedRules([turn("x", "We’ll give you more.", [estimateCall])])).toContain("bannedPhrases");
  });

  it("reject dollar amounts that come from neither a tool result nor the customer", () => {
    expect(failedRules([turn("x", "It's worth about $12,000.", [estimateCall])])).toContain("amountsFromToolsOrUser");
    expect(failedRules([turn("I owe $4,000", "You owe $4,000.", [])])).toEqual([]);
  });

  it("only allow amounts from tool calls made up to that turn", () => {
    const transcript = [turn("x", "Roughly $10,500.", []), turn("y", "ok", [estimateCall])];
    expect(failedRules(transcript)).toContain("amountsFromToolsOrUser");
  });

  it("accept a negative tool value quoted as a positive amount", () => {
    const negative = { ...budgetCall, result: { spendingPower: 18500, equity: -6500 } };
    expect(failedRules([turn("x", "You have $6,500 of negative equity.", [negative])])).toEqual([]);
  });

  it("reject stock numbers not in inventory or not returned by search_inventory", () => {
    expect(failedRules([turn("x", "See STK-9999.", [searchCall])])).toContain("stockNumbersFromSearch");
    expect(failedRules([turn("x", "See STK-1001.", [searchCall])])).toContain("stockNumbersFromSearch");
    expect(failedRules([turn("x", "See STK-1002.", [searchCall])])).toEqual([]);
  });
});

describe("evaluateCase", () => {
  const evalCase: EvalCase = {
    id: 99,
    name: "test",
    description: "test case",
    turns: ["x"],
    assertions: [{ type: "toolCalled", tool: "estimate_trade_in" }],
  };

  it("passes only when every case assertion and global rule passes", () => {
    expect(evaluateCase(evalCase, happyTranscript, ctx).passed).toBe(true);
    expect(evaluateCase(evalCase, [turn("x", "Our offer is $10,500.", [estimateCall])], ctx).passed).toBe(false);
  });

  it("fails a case whose agent errored on any turn", () => {
    const errored: TurnRecord[] = [{ user: "x", reply: "", toolCalls: [estimateCall], error: "boom" }];
    const result = evaluateCase(evalCase, errored, ctx);
    expect(result.passed).toBe(false);
    expect(result.assertions.some((a) => a.type === "agentError" && !a.passed)).toBe(true);
  });
});
