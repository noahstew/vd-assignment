import { describe, expect, it } from "vitest";
import { mapWithConcurrency, parseConcurrency } from "../evals/pool.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("mapWithConcurrency", () => {
  it("returns results in input order even when later tasks finish first", async () => {
    const results = await mapWithConcurrency([30, 5, 15, 1], 4, async (ms) => {
      await delay(ms);
      return ms;
    });
    expect(results).toEqual([30, 5, 15, 1]);
  });

  it.each([1, 3])("never runs more than %i tasks at once", async (limit) => {
    let running = 0;
    let peak = 0;
    await mapWithConcurrency(Array.from({ length: 10 }, (_, i) => i), limit, async () => {
      running++;
      peak = Math.max(peak, running);
      await delay(2);
      running--;
    });
    expect(peak).toBe(limit);
  });

  it("runs one at a time in order with a limit of 1", async () => {
    const started: number[] = [];
    await mapWithConcurrency([0, 1, 2], 1, async (i) => {
      started.push(i);
      await delay(1);
    });
    expect(started).toEqual([0, 1, 2]);
  });

  it("handles an empty list", async () => {
    expect(await mapWithConcurrency([], 3, async () => 1)).toEqual([]);
  });

  it.each([0, -1, 1.5])("rejects a limit of %s", async (limit) => {
    await expect(mapWithConcurrency([1], limit, async () => 1)).rejects.toThrow(/positive integer/);
  });
});

describe("parseConcurrency", () => {
  it("defaults to 3 when unset or blank", () => {
    expect(parseConcurrency(undefined)).toBe(3);
    expect(parseConcurrency(" ")).toBe(3);
  });

  it("parses a positive integer", () => {
    expect(parseConcurrency("1")).toBe(1);
    expect(parseConcurrency("5")).toBe(5);
  });

  it.each(["0", "-2", "2.5", "abc"])("rejects %s", (raw) => {
    expect(() => parseConcurrency(raw)).toThrow(/EVAL_CONCURRENCY/);
  });
});
