import { describe, expect, it } from "vitest";
import { dollarAmounts, numbersIn, ungroundedAmounts } from "../server/grounding.js";

describe("dollarAmounts", () => {
  it("parses plain, comma, decimal, k-suffixed and negative amounts", () => {
    expect(dollarAmounts("$10,100 to $12,100, $25000, $12.5k, -$7,200 and $1,234.50")).toEqual([
      10100, 12100, 25000, 12500, 7200, 1234.5,
    ]);
  });

  it("ignores numbers without a dollar sign", () => {
    expect(dollarAmounts("a 2018 Civic with 92,000 km, STK-1030")).toEqual([]);
  });
});

describe("numbersIn", () => {
  it("collects nested numbers as absolute values", () => {
    const found = numbersIn({ equity: -7200, cars: [{ price: 15995, year: 2017 }], note: "text" });
    expect([...found].sort((a, b) => a - b)).toEqual([2017, 7200, 15995]);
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
