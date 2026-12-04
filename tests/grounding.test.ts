import { describe, expect, it } from "vitest";
import { bannedWordingIn, dollarAmounts, moneyArgs, numbersIn, ungroundedAmounts } from "../server/grounding.js";

describe("bannedWordingIn", () => {
  it("finds offer and guarantee in any form, even in a negation", () => {
    expect(bannedWordingIn("I can't guarantee any price or make offers. Guaranteed!")).toEqual(["offers", "guarantee", "guaranteed"]);
    expect(bannedWordingIn("That's what we can offer.")).toEqual(["offer"]);
  });

  it("finds we'll give you / we will pay, with curly apostrophes", () => {
    expect(bannedWordingIn("We’ll give you a great deal and we will pay cash.")).toEqual(["we'll give you", "we will pay"]);
  });

  it("allows estimate and appraisal wording", () => {
    expect(bannedWordingIn("I can give you a preliminary estimate; the in-person appraisal confirms the final value.")).toEqual([]);
    expect(bannedWordingIn("We have an offset key.")).toEqual([]);
  });
});

describe("dollarAmounts", () => {
  it("parses plain, comma, decimal, k-suffixed and negative amounts", () => {
    expect(dollarAmounts("$10,100 to $12,100, $25000, $12.5k, -$7,200 and $1,234.50")).toEqual([
      10100, 12100, 25000, 12500, 7200, 1234.5,
    ]);
  });

  it("ignores numbers that aren't money", () => {
    expect(dollarAmounts("a 2018 Civic with 92,000 km (92k km), STK-1030")).toEqual([]);
  });

  it("reads amounts written without a dollar sign", () => {
    expect(dollarAmounts("$10,100-12,100")).toEqual([10100, 12100]);
    expect(dollarAmounts("$10,100 to 99,000")).toEqual([10100, 99000]);
    expect(dollarAmounts("about 30,000 dollars, or 30k")).toEqual([30000, 30000]);
  });
});

describe("numbersIn", () => {
  it("collects nested numbers as absolute values", () => {
    const found = numbersIn({ equity: -7200, cars: [{ price: 15995, year: 2017 }], note: "text" });
    expect([...found].sort((a, b) => a - b)).toEqual([2017, 7200, 15995]);
  });
});

describe("moneyArgs", () => {
  it("keeps only dollar-valued arguments", () => {
    expect(moneyArgs({ cashBudget: 25000, loanOwing: 0, tradeInValue: 11200, maxPrice: 20000 })).toEqual([25000, 0, 11200, 20000]);
    expect(moneyArgs({ year: 2018, km: 92000, limit: 5, tradeIn: { estimateLow: 30000 } })).toEqual([]);
    expect(moneyArgs({ maxPrice: "20000" })).toEqual([]);
    expect(moneyArgs(null)).toEqual([]);
  });
});

describe("ungroundedAmounts", () => {
  const grounded = new Set([10100, 12100, 11200]);

  it("passes a reply whose amounts all came from tools", () => {
    expect(ungroundedAmounts("Your estimate is $10,100 to $12,100 (middle $11,200).", grounded)).toEqual([]);
  });

  it("returns each amount not in the grounded set once", () => {
    expect(ungroundedAmounts("The estimate is $30,000 to $35,000, so $30,000 it is.", grounded)).toEqual([30000, 35000]);
  });

  it("always allows $0", () => {
    expect(ungroundedAmounts("You have $0 owing.", grounded)).toEqual([]);
  });

  it("treats a rounded figure as ungrounded", () => {
    expect(ungroundedAmounts("About $12k.", grounded)).toEqual([12000]);
  });
});
