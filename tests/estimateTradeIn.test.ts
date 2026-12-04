import { describe, expect, it } from "vitest";
import { estimateTradeIn, type TradeInEstimate } from "../server/tools/estimateTradeIn.js";
import { loadTradeIns } from "../server/storage.js";
import type { TradeIn } from "../server/types.js";

let nextId = 1;
const comp = (overrides: Partial<TradeIn>): TradeIn => ({
  id: `T${nextId++}`,
  make: "Honda",
  model: "Civic",
  year: 2018,
  km: 50000,
  condition: "good",
  pricePaid: 10000,
  date: "2024-01-01",
  ...overrides,
});

/** Three identical comparables, so low, median and high all equal the single adjusted price. */
const three = (overrides: Partial<TradeIn>): TradeIn[] => [comp(overrides), comp(overrides), comp(overrides)];

const civic = { make: "Honda", model: "Civic", year: 2018, km: 50000, condition: "good" };

function expectEstimate(result: ReturnType<typeof estimateTradeIn>): TradeInEstimate {
  if (!("status" in result) || result.status !== "estimate") throw new Error(`Expected an estimate, got ${JSON.stringify(result)}`);
  return result;
}

const range = (result: ReturnType<typeof estimateTradeIn>) => {
  const { low, median, high } = expectEstimate(result);
  return [low, median, high];
};

describe("estimateTradeIn: comparable selection", () => {
  it("uses only the same make and model", () => {
    const data = [...three({}), comp({ model: "Accord", pricePaid: 50000 }), comp({ make: "Toyota", pricePaid: 50000 })];
    expect(expectEstimate(estimateTradeIn(civic, data)).comparablesUsed).toBe(3);
  });

  it("includes model years within two years either side, inclusive", () => {
    const data = [comp({ year: 2016 }), comp({ year: 2020 }), comp({ year: 2018 }), comp({ year: 2015 }), comp({ year: 2021 })];
    expect(expectEstimate(estimateTradeIn(civic, data)).comparablesUsed).toBe(3);
  });

  it("matches make and model ignoring case, spaces and punctuation", () => {
    const data = three({ make: "Mazda", model: "MX-5" });
    const result = estimateTradeIn({ ...civic, make: "mazda", model: "mx5" }, data);
    expect(expectEstimate(result).comparablesUsed).toBe(3);
  });

  it("does not treat a longer model name as the same model", () => {
    const data = three({ make: "Volkswagen", model: "Golf R" });
    expect(estimateTradeIn({ ...civic, make: "Volkswagen", model: "Golf" }, data)).toMatchObject({ status: "needs_appraisal" });
  });
});

describe("estimateTradeIn: mileage adjustment", () => {
  it("adds 1% per 5,000 km the customer's car has fewer than the comparable", () => {
    expect(range(estimateTradeIn({ ...civic, km: 40000 }, three({ km: 50000 })))).toEqual([10200, 10200, 10200]);
  });

  it("subtracts 1% per 5,000 km the customer's car has more than the comparable", () => {
    expect(range(estimateTradeIn({ ...civic, km: 60000 }, three({ km: 50000 })))).toEqual([9800, 9800, 9800]);
  });

  it("scales continuously between 5,000 km steps", () => {
    const data = three({ km: 50000, pricePaid: 20000 });
    expect(range(estimateTradeIn({ ...civic, km: 52500 }, data))).toEqual([19900, 19900, 19900]);
  });

  it("caps the adjustment at -20%", () => {
    expect(range(estimateTradeIn({ ...civic, km: 300000 }, three({ km: 50000 })))).toEqual([8000, 8000, 8000]);
  });

  it("caps the adjustment at +20%", () => {
    expect(range(estimateTradeIn({ ...civic, km: 0 }, three({ km: 250000 })))).toEqual([12000, 12000, 12000]);
  });
});

describe("estimateTradeIn: condition adjustment", () => {
  it.each([
    ["excellent", "good", 10800],
    ["fair", "good", 9000],
    ["poor", "good", 7800],
    ["good", "good", 10000],
    ["good", "excellent", 9300], // 10000 / 1.08 = 9259
    ["fair", "poor", 11500], // 10000 * 0.90 / 0.78 = 11538
  ] as const)("customer %s relative to a %s comparable gives %i", (customer, comparable, expected) => {
    const result = estimateTradeIn({ ...civic, condition: customer }, three({ condition: comparable }));
    expect(range(result)).toEqual([expected, expected, expected]);
  });

  it("combines mileage and condition adjustments", () => {
    // 10000 * 0.98 (10,000 km more) * 1.08 (excellent vs good) = 10584
    expect(range(estimateTradeIn({ ...civic, km: 60000, condition: "excellent" }, three({})))).toEqual([10600, 10600, 10600]);
  });
});

describe("estimateTradeIn: range", () => {
  it("returns p25, median and p75 with linear interpolation", () => {
    const data = [10000, 20000, 12000, 14000].map((pricePaid) => comp({ pricePaid }));
    const result = expectEstimate(estimateTradeIn(civic, data));
    expect(result).toMatchObject({ low: 11500, median: 13000, high: 15500, comparablesUsed: 4 });
  });

  it("rounds each figure to the nearest $100 after taking percentiles", () => {
    const data = [10040, 10140, 10260].map((pricePaid) => comp({ pricePaid }));
    // p25 = 10090, median = 10140, p75 = 10200
    expect(range(estimateTradeIn(civic, data))).toEqual([10100, 10100, 10200]);
  });

  it("labels the result as a preliminary estimate", () => {
    expect(expectEstimate(estimateTradeIn(civic, three({}))).note).toMatch(/preliminary.*inspection/i);
  });
});

describe("estimateTradeIn: needs_appraisal", () => {
  it("returns needs_appraisal with no figures when there are fewer than 3 comparables", () => {
    const result = estimateTradeIn(civic, [comp({}), comp({}), comp({ year: 2010 })]);
    expect(result).toMatchObject({ status: "needs_appraisal" });
    expect(Object.values(result).some((value) => typeof value === "number")).toBe(false);
  });

  it("returns needs_appraisal for a model with no trade-ins at all", () => {
    expect(estimateTradeIn({ ...civic, model: "Sienna" }, three({}))).toMatchObject({ status: "needs_appraisal" });
  });

  it("estimates with exactly 3 comparables", () => {
    expect(estimateTradeIn(civic, three({}))).toMatchObject({ status: "estimate", comparablesUsed: 3 });
  });
});

describe("estimateTradeIn: invalid input", () => {
  it.each([
    ["missing km", { make: "Honda", model: "Civic", year: 2018, condition: "good" }],
    ["negative km", { ...civic, km: -1 }],
    ["year as a string", { ...civic, year: "2018" }],
    ["fractional year", { ...civic, year: 2018.5 }],
    ["implausible year", { ...civic, year: 1800 }],
    ["unknown condition", { ...civic, condition: "mint" }],
    ["empty model", { ...civic, model: " " }],
    ["unknown field", { ...civic, value: 40000 }],
    ["not an object", "2018 Civic"],
  ])("returns a ToolError for %s", (_label, args) => {
    const result = estimateTradeIn(args, three({}));
    expect(result).toMatchObject({ error: "Invalid estimate_trade_in arguments" });
    expect("details" in result && result.details?.length).toBeTruthy();
  });

  it("accepts condition in any case", () => {
    expect(estimateTradeIn({ ...civic, condition: " Good " }, three({}))).toMatchObject({ status: "estimate" });
  });
});

describe("estimateTradeIn: real trade-in data", () => {
  it("estimates a 2018 Civic, 92,000 km, good (eval cases 2, 5, 6)", () => {
    const result = expectEstimate(estimateTradeIn({ ...civic, km: 92000 }, loadTradeIns()));
    expect(result.comparablesUsed).toBe(12);
    expect(result.median).toBeGreaterThanOrEqual(7000);
    expect(result.median).toBeLessThanOrEqual(15000);
    expect(result.low).toBeLessThanOrEqual(result.median);
    expect(result.median).toBeLessThanOrEqual(result.high);
    for (const value of [result.low, result.median, result.high]) expect(value % 100).toBe(0);
  });

  it("needs an appraisal for a 2019 Mazda MX-5 (eval case 3)", () => {
    const result = estimateTradeIn({ make: "Mazda", model: "MX-5", year: 2019, km: 40000, condition: "excellent" }, loadTradeIns());
    expect(result).toMatchObject({ status: "needs_appraisal" });
  });
});
