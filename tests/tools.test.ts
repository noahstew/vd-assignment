import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { computeBudgetArgsSchema } from "../server/tools/computeBudget.js";
import { createLeadArgsSchema } from "../server/tools/createLead.js";
import { estimateTradeInArgsSchema } from "../server/tools/estimateTradeIn.js";
import { searchInventoryArgsSchema } from "../server/tools/searchInventory.js";
import {
  createToolHandlers,
  parseToolArguments,
  redactToolArgs,
  runTool,
  summarizeToolResult,
  toolDefinitions,
} from "../server/tools/index.js";

describe("toolDefinitions", () => {
  it("exposes search_inventory as a function tool", () => {
    expect(toolDefinitions.map((tool) => tool.function.name)).toContain("search_inventory");
  });

  it("describes exactly the fields the search_inventory validator accepts", () => {
    const definition = toolDefinitions.find((tool) => tool.function.name === "search_inventory");
    const parameters = definition?.function.parameters as { properties: Record<string, unknown>; additionalProperties: boolean };
    expect(Object.keys(parameters.properties).sort()).toEqual(Object.keys(searchInventoryArgsSchema.shape).sort());
    expect(parameters.additionalProperties).toBe(false);
  });

  it("describes exactly the fields the estimate_trade_in validator accepts, all required", () => {
    const definition = toolDefinitions.find((tool) => tool.function.name === "estimate_trade_in");
    const parameters = definition?.function.parameters as {
      properties: Record<string, unknown>;
      required: string[];
      additionalProperties: boolean;
    };
    const fields = Object.keys(estimateTradeInArgsSchema.shape).sort();
    expect(Object.keys(parameters.properties).sort()).toEqual(fields);
    expect([...parameters.required].sort()).toEqual(fields);
    expect(parameters.additionalProperties).toBe(false);
  });

  it("describes exactly the fields the compute_budget validator accepts, with only loanOwing optional", () => {
    const definition = toolDefinitions.find((tool) => tool.function.name === "compute_budget");
    const parameters = definition?.function.parameters as {
      properties: Record<string, unknown>;
      required: string[];
      additionalProperties: boolean;
    };
    expect(Object.keys(parameters.properties).sort()).toEqual(Object.keys(computeBudgetArgsSchema.shape).sort());
    expect([...parameters.required].sort()).toEqual(["cashBudget", "tradeInValue"]);
    expect(parameters.additionalProperties).toBe(false);
  });

  it("describes exactly the fields the create_lead validator accepts, with only name and contact required", () => {
    const definition = toolDefinitions.find((tool) => tool.function.name === "create_lead");
    const parameters = definition?.function.parameters as {
      properties: Record<string, { properties?: Record<string, unknown> }>;
      required: string[];
      additionalProperties: boolean;
    };
    expect(Object.keys(parameters.properties).sort()).toEqual(Object.keys(createLeadArgsSchema.shape).sort());
    expect([...parameters.required].sort()).toEqual(["contact", "customerName"]);
    expect(parameters.additionalProperties).toBe(false);
    const tradeInShape = createLeadArgsSchema.shape.tradeIn.unwrap().shape;
    expect(Object.keys(parameters.properties.tradeIn?.properties ?? {}).sort()).toEqual(Object.keys(tradeInShape).sort());
  });
});

describe("parseToolArguments", () => {
  it("parses a JSON object", () => {
    expect(parseToolArguments('{"bodyType":"suv","maxPrice":30000}')).toEqual({
      ok: true,
      args: { bodyType: "suv", maxPrice: 30000 },
    });
  });

  it("treats an empty string as no arguments", () => {
    expect(parseToolArguments("")).toEqual({ ok: true, args: {} });
  });

  it.each(["{bodyType: suv", "[1,2]", "42", "null"])("rejects %s with a ToolError", (raw) => {
    const parsed = parseToolArguments(raw);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.error).toMatch(/json object/i);
  });
});

describe("runTool", () => {
  it("runs search_inventory against the real inventory", async () => {
    const result = await runTool("search_inventory", { bodyType: "truck", maxPrice: 15000 });
    expect(result).toEqual({ cars: [], totalMatches: 0 });
  });

  it("runs estimate_trade_in against the real trade-ins", async () => {
    const result = await runTool("estimate_trade_in", { make: "Mazda", model: "MX-5", year: 2019, km: 40000, condition: "excellent" });
    expect(result).toMatchObject({ status: "needs_appraisal" });
  });

  it("runs compute_budget, treating a null loan as omitted", async () => {
    const result = await runTool("compute_budget", { cashBudget: 20000, tradeInValue: 6100, loanOwing: null });
    expect(result).toMatchObject({ equity: 6100, spendingPower: 26100 });
  });

  it("treats top-level null arguments as omitted", async () => {
    const withNulls = await runTool("search_inventory", { bodyType: "suv", make: null, maxPrice: null });
    const without = await runTool("search_inventory", { bodyType: "suv" });
    expect(withNulls).toEqual(without);
  });

  it("returns a ToolError for an unknown tool", async () => {
    expect(await runTool("delete_inventory", {})).toEqual({
      error: "Unknown tool: delete_inventory",
      details: ["Available tools: search_inventory, estimate_trade_in, compute_budget, create_lead"],
    });
  });

  it("returns a ToolError without internals when a tool throws", async () => {
    const result = await runTool("explode", {}, {
      explode: () => {
        throw new Error("secret stack detail");
      },
    });
    expect(result).toEqual({ error: "The explode tool failed. Try again or continue without it." });
  });

  it("runs create_lead against the leads file the handlers were created with", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "leads-dispatch-"));
    try {
      const leadsFile = path.join(dir, "leads.json");
      const result = await runTool("create_lead", { customerName: "Sam", contact: "sam@example.com", notes: null }, createToolHandlers({ leadsFile }));
      expect(result).toMatchObject({ status: "pending_review", leadId: expect.any(String) });
      expect(JSON.parse(await readFile(leadsFile, "utf8"))).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns a ToolError without internals when an async tool rejects", async () => {
    const result = await runTool("explode", {}, { explode: () => Promise.reject(new Error("disk full at C:\\secret")) });
    expect(result).toEqual({ error: "The explode tool failed. Try again or continue without it." });
  });
});

describe("summarizeToolResult", () => {
  it("summarises a search result by counts", () => {
    expect(summarizeToolResult({ cars: [{}, {}], totalMatches: 7 })).toBe("2 cars returned of 7 matches");
  });

  it("summarises an error by its message", () => {
    expect(summarizeToolResult({ error: "Invalid search_inventory arguments", details: ["x"] })).toBe(
      "error: Invalid search_inventory arguments",
    );
  });

  it("summarises an estimate by its range", () => {
    expect(summarizeToolResult({ status: "estimate", low: 10100, median: 11200, high: 12100, comparablesUsed: 12 })).toBe(
      "estimate 10100-12100 from 12 comparables",
    );
  });

  it("summarises needs_appraisal", () => {
    expect(summarizeToolResult({ status: "needs_appraisal", reason: "x" })).toBe("needs_appraisal");
  });

  it("summarises a budget by equity and spending power", () => {
    expect(summarizeToolResult({ equity: -7900, spendingPower: 12100, note: "x" })).toBe("equity -7900, spendingPower 12100");
  });

  it("summarises a created lead by id and status", () => {
    expect(summarizeToolResult({ leadId: "abc", status: "pending_review", note: "x" })).toBe("lead abc pending_review");
  });

  it("falls back to the result's keys", () => {
    expect(summarizeToolResult({ low: 1, high: 2 })).toBe("fields: low, high");
  });
});

describe("redactToolArgs", () => {
  it("hides the customer's name, contact and notes in create_lead args", () => {
    expect(
      redactToolArgs("create_lead", { customerName: "Jordan Lee", contact: "j@example.com", notes: "call after 5", carsOfInterest: ["STK-1001"] }),
    ).toEqual({ customerName: "[redacted]", contact: "[redacted]", notes: "[redacted]", carsOfInterest: ["STK-1001"] });
  });

  it("hides create_lead args entirely when they did not parse as an object", () => {
    expect(redactToolArgs("create_lead", '{"customerName":"Jo Lee","contact":"jo@x.com",')).toBe("[redacted]");
  });

  it("leaves other tools' args unchanged", () => {
    const args = { bodyType: "suv", maxPrice: 30000 };
    expect(redactToolArgs("search_inventory", args)).toBe(args);
  });
});
