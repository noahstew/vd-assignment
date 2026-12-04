import { describe, expect, it } from "vitest";
import { searchInventory } from "../server/tools/searchInventory.js";
import { loadInventory } from "../server/storage.js";
import type { Car } from "../server/types.js";

const car = (stockNumber: string, overrides: Partial<Car>): Car => ({
  stockNumber,
  make: "Toyota",
  model: "RAV4",
  year: 2021,
  km: 60000,
  bodyType: "suv",
  price: 30000,
  colour: "White",
  ...overrides,
});

const FIXTURE: readonly Car[] = [
  car("S1", { make: "Toyota", model: "RAV4", bodyType: "suv", price: 32000, year: 2022, km: 40000 }),
  car("S2", { make: "Honda", model: "CR-V", bodyType: "suv", price: 27000, year: 2019, km: 90000 }),
  car("S3", { make: "Honda", model: "Civic", bodyType: "sedan", price: 21000, year: 2021, km: 50000 }),
  car("S4", { make: "Ford", model: "F-150", bodyType: "truck", price: 41000, year: 2023, km: 20000 }),
  car("S5", { make: "Mazda", model: "CX-5", bodyType: "suv", price: 27000, year: 2020, km: 70000 }),
  car("S6", { make: "Toyota", model: "Sienna", bodyType: "minivan", price: 45000, year: 2024, km: 10000 }),
  car("S7", { make: "Mazda", model: "Mazda3", bodyType: "hatchback", price: 15000, year: 2017, km: 140000 }),
];

const stockNumbers = (result: ReturnType<typeof searchInventory>) => {
  if ("error" in result) throw new Error(`Unexpected error: ${result.error}`);
  return result.cars.map((c) => c.stockNumber);
};

describe("searchInventory: filters", () => {
  it("returns everything (up to the default limit of 5) with no filters", () => {
    const result = searchInventory({}, FIXTURE);
    expect(stockNumbers(result)).toEqual(["S7", "S3", "S2", "S5", "S1"]);
    expect(result).toMatchObject({ totalMatches: 7 });
  });

  it("filters by bodyType, ignoring case", () => {
    expect(stockNumbers(searchInventory({ bodyType: "suv" }, FIXTURE))).toEqual(["S2", "S5", "S1"]);
    expect(stockNumbers(searchInventory({ bodyType: "SUV" }, FIXTURE))).toEqual(["S2", "S5", "S1"]);
  });

  it("filters by make, ignoring case and surrounding spaces", () => {
    expect(stockNumbers(searchInventory({ make: "honda" }, FIXTURE))).toEqual(["S3", "S2"]);
    expect(stockNumbers(searchInventory({ make: " Honda " }, FIXTURE))).toEqual(["S3", "S2"]);
  });

  it("filters by maxPrice, inclusive", () => {
    expect(stockNumbers(searchInventory({ maxPrice: 27000 }, FIXTURE))).toEqual(["S7", "S3", "S2", "S5"]);
  });

  it("filters by minYear, inclusive", () => {
    expect(stockNumbers(searchInventory({ minYear: 2022 }, FIXTURE))).toEqual(["S1", "S4", "S6"]);
  });

  it("filters by maxKm, inclusive", () => {
    expect(stockNumbers(searchInventory({ maxKm: 50000 }, FIXTURE))).toEqual(["S3", "S1", "S4", "S6"]);
  });

  it("combines filters with AND", () => {
    const result = searchInventory({ bodyType: "suv", maxPrice: 30000, minYear: 2020, maxKm: 80000 }, FIXTURE);
    expect(stockNumbers(result)).toEqual(["S5"]);
    expect(result).toMatchObject({ totalMatches: 1 });
  });

  it("returns an empty list and zero matches when nothing fits", () => {
    const result = searchInventory({ bodyType: "truck", maxPrice: 20000 }, FIXTURE);
    expect(result).toEqual({ cars: [], totalMatches: 0 });
  });
});

describe("searchInventory: sorting and limit", () => {
  it("sorts by price ascending, breaking ties by stock number", () => {
    const result = searchInventory({ limit: 20 }, FIXTURE);
    if ("error" in result) throw new Error(result.error);
    const prices = result.cars.map((c) => c.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(stockNumbers(result).slice(2, 4)).toEqual(["S2", "S5"]);
  });

  it("applies limit but still reports the total number of matches", () => {
    const result = searchInventory({ bodyType: "suv", limit: 2 }, FIXTURE);
    expect(stockNumbers(result)).toEqual(["S2", "S5"]);
    expect(result).toMatchObject({ totalMatches: 3 });
  });

  it("does not mutate the inventory passed in", () => {
    const copy = FIXTURE.map((c) => ({ ...c }));
    searchInventory({ limit: 20 }, FIXTURE);
    expect(FIXTURE).toEqual(copy);
  });
});

describe("searchInventory: invalid input", () => {
  it.each([
    ["non-object", "suv"],
    ["null", null],
    ["unknown bodyType", { bodyType: "coupe" }],
    ["negative maxPrice", { maxPrice: -1 }],
    ["string maxPrice", { maxPrice: "30000" }],
    ["fractional minYear", { minYear: 2020.5 }],
    ["negative maxKm", { maxKm: -5 }],
    ["zero limit", { limit: 0 }],
    ["limit over 20", { limit: 21 }],
    ["empty make", { make: "  " }],
    ["unknown field", { colour: "red" }],
  ])("returns an error object for %s", (_label, args) => {
    const result = searchInventory(args, FIXTURE);
    expect(result).toMatchObject({ error: expect.stringContaining("search_inventory") });
    expect("details" in result && result.details?.length).toBeGreaterThan(0);
  });
});

describe("searchInventory: real inventory", () => {
  it("returns only rows that exist in inventory.json, unchanged", () => {
    const inventory = loadInventory();
    const result = searchInventory({ bodyType: "suv", maxPrice: 40000, limit: 20 });
    if ("error" in result) throw new Error(result.error);
    expect(result.cars.length).toBeGreaterThan(0);
    for (const found of result.cars) {
      expect(inventory).toContainEqual(found);
    }
  });
});
