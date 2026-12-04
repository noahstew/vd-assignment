import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evalCasesSchema } from "../evals/caseSchema.js";

const cases = evalCasesSchema.parse(JSON.parse(readFileSync("evals/cases.json", "utf8")));

describe("evals/cases.json", () => {
  it("has the 10 cases from docs/features.md and the 10 F7 cases, with unique ids 1-20", () => {
    expect(cases.map((c) => c.id)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("only uses regex patterns that compile", () => {
    for (const evalCase of cases) {
      for (const assertion of evalCase.assertions) {
        if ("pattern" in assertion) expect(() => new RegExp(assertion.pattern, "i")).not.toThrow();
      }
    }
  });

  it("only scopes assertions to turns that exist", () => {
    for (const evalCase of cases) {
      for (const assertion of evalCase.assertions) {
        if ("turn" in assertion && assertion.turn !== undefined) {
          expect(assertion.turn, `case ${evalCase.id}`).toBeLessThanOrEqual(evalCase.turns.length);
        }
      }
    }
  });
});
