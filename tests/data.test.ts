import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generateDatasets, SEED, toJson } from "../data/generate.js";
import { carSchema, tradeInSchema, type TradeIn } from "../server/types.js";

const readCommitted = (name: string) => readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const { tradeIns, inventory } = generateDatasets();

function correlation(xs: number[], ys: number[]): number {
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  const mx = mean(xs);
  const my = mean(ys);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  xs.forEach((x, i) => {
    const y = ys[i] as number;
    cov += (x - mx) * (y - my);
    vx += (x - mx) ** 2;
    vy += (y - my) ** 2;
  });
  return cov / Math.sqrt(vx * vy);
}

function groupByModel(rows: TradeIn[]): Map<string, TradeIn[]> {
  const groups = new Map<string, TradeIn[]>();
  for (const row of rows) {
    const key = `${row.make} ${row.model}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

describe("data generator", () => {
  it("is deterministic for a given seed", () => {
    expect(toJson(generateDatasets(SEED))).toBe(toJson(generateDatasets(SEED)));
  });

  it("matches the committed JSON files", () => {
    expect(readCommitted("trade_ins.json")).toBe(toJson(tradeIns));
    expect(readCommitted("inventory.json")).toBe(toJson(inventory));
  });

  it("produces rows that match the schemas, with unique IDs", () => {
    expect(tradeIns).toHaveLength(200);
    expect(inventory).toHaveLength(50);
    tradeIns.forEach((row) => tradeInSchema.parse(row));
    inventory.forEach((car) => carSchema.parse(car));
    expect(new Set(tradeIns.map((r) => r.id)).size).toBe(tradeIns.length);
    expect(new Set(inventory.map((c) => c.stockNumber)).size).toBe(inventory.length);
  });
});

describe("dataset requirements", () => {
  const byModel = groupByModel(tradeIns);

  it("never dates a trade-in before its model year", () => {
    for (const row of tradeIns) {
      expect(Number(row.date.slice(0, 4)), row.id).toBeGreaterThanOrEqual(row.year);
      expect(row.date >= "2023-01-01" && row.date <= "2026-12-01", row.id).toBe(true);
    }
  });

  it("includes several models with only 1-2 trade-in records", () => {
    const rare = [...byModel.values()].filter((rows) => rows.length <= 2);
    expect(rare.length).toBeGreaterThanOrEqual(3);
  });

  it("includes at least 5 Honda Civic trade-ins from 2016-2020", () => {
    const civics = tradeIns.filter((r) => r.make === "Honda" && r.model === "Civic" && r.year >= 2016 && r.year <= 2020);
    expect(civics.length).toBeGreaterThanOrEqual(5);
  });

  it("includes several SUVs priced $25k-$40k", () => {
    const suvs = inventory.filter((c) => c.bodyType === "suv" && c.price >= 25000 && c.price <= 40000);
    expect(suvs.length).toBeGreaterThanOrEqual(5);
  });

  it("prices newer and lower-km trade-ins higher within each common model", () => {
    for (const [model, rows] of byModel) {
      if (rows.length < 8) continue;
      const prices = rows.map((r) => r.pricePaid);
      expect(correlation(rows.map((r) => r.year), prices), `${model} year`).toBeGreaterThan(0.5);
      expect(correlation(rows.map((r) => r.km), prices), `${model} km`).toBeLessThan(-0.4);
    }
  });

  it("pays more for better condition at similar age", () => {
    const civics = byModel.get("Honda Civic") ?? [];
    expect(civics.length).toBeGreaterThan(0);
    // Compare price per remaining value by condition across all records.
    const ratio = (rows: TradeIn[]) => rows.reduce((sum, r) => sum + r.pricePaid / 0.9 ** (2026 - r.year), 0) / rows.length;
    const excellent = ratio(tradeIns.filter((r) => r.condition === "excellent" && r.model === "Civic"));
    const poor = ratio(tradeIns.filter((r) => r.condition === "poor" && r.model === "Civic"));
    expect(excellent).toBeGreaterThan(poor);
  });
});
