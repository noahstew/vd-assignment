import { describe, expect, it } from "vitest";
import { searchInventoryArgsSchema } from "../server/tools/searchInventory.js";
import { parseToolArguments, runTool, summarizeToolResult, toolDefinitions } from "../server/tools/index.js";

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
  it("runs search_inventory against the real inventory", () => {
    const result = runTool("search_inventory", { bodyType: "truck", maxPrice: 15000 });
    expect(result).toEqual({ cars: [], totalMatches: 0 });
  });

  it("treats top-level null arguments as omitted", () => {
    const withNulls = runTool("search_inventory", { bodyType: "suv", make: null, maxPrice: null });
    const without = runTool("search_inventory", { bodyType: "suv" });
    expect(withNulls).toEqual(without);
  });

  it("returns a ToolError for an unknown tool", () => {
    expect(runTool("delete_inventory", {})).toEqual({
      error: "Unknown tool: delete_inventory",
      details: ["Available tools: search_inventory"],
    });
  });

  it("returns a ToolError without internals when a tool throws", () => {
    const result = runTool("explode", {}, {
      explode: () => {
        throw new Error("secret stack detail");
      },
    });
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

  it("falls back to the result's keys", () => {
    expect(summarizeToolResult({ low: 1, high: 2 })).toBe("fields: low, high");
  });
});
