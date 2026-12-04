import type { ChatCompletionFunctionTool } from "openai/resources/chat/completions";
import type { ToolError } from "../types.js";
import { BODY_TYPES } from "../types.js";
import { DEFAULT_LIMIT, MAX_LIMIT, searchInventory } from "./searchInventory.js";

export type ToolHandler = (args: unknown) => unknown;

/** JSON schemas the model sees. Keep in sync with each tool's zod schema (checked in tests/tools.test.ts). */
export const toolDefinitions: ChatCompletionFunctionTool[] = [
  {
    type: "function",
    function: {
      name: "search_inventory",
      description:
        "Search the dealership's cars for sale. All filters are optional and combined with AND. " +
        "Results are sorted by price, cheapest first. Only mention cars this tool returns. " +
        "Leave out any filter the customer did not ask for.",
      parameters: {
        type: "object",
        properties: {
          bodyType: { type: "string", enum: [...BODY_TYPES], description: "Body style. Pickups are 'truck'." },
          make: { type: "string", description: "Manufacturer, e.g. 'Toyota'." },
          maxPrice: { type: "number", description: "Highest price in dollars, as a number (e.g. 25000)." },
          minYear: { type: "integer", description: "Oldest model year to include." },
          maxKm: { type: "number", description: "Highest odometer reading in km." },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: MAX_LIMIT,
            description: `How many cars to return (default ${DEFAULT_LIMIT}).`,
          },
        },
        additionalProperties: false,
      },
    },
  },
];

export const toolHandlers: Readonly<Record<string, ToolHandler>> = {
  search_inventory: (args) => searchInventory(args),
};

export type ParsedToolArguments = { ok: true; args: unknown } | { ok: false; error: ToolError };

/** Parses the JSON string the model sent as tool arguments. Anything but a JSON object is an error the model can read. */
export function parseToolArguments(raw: string): ParsedToolArguments {
  if (raw.trim() === "") return { ok: true, args: {} };
  const invalid: ParsedToolArguments = {
    ok: false,
    error: { error: "Tool arguments must be a JSON object", details: [`Received: ${raw.slice(0, 200)}`] },
  };
  try {
    const args: unknown = JSON.parse(raw);
    return isPlainObject(args) ? { ok: true, args } : invalid;
  } catch {
    return invalid;
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Models often send `null` for optional arguments they do not use. Null never carries meaning
// for these tools, so it is treated as "omitted" rather than rejected (Decision: D8).
function dropNulls(args: unknown): unknown {
  if (!isPlainObject(args)) return args;
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== null));
}

/** Runs a tool by name. Never throws: unknown tools and tool failures come back as a ToolError. */
export function runTool(name: string, args: unknown, handlers: Readonly<Record<string, ToolHandler>> = toolHandlers): unknown {
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined;
  if (!handler) {
    return { error: `Unknown tool: ${name}`, details: [`Available tools: ${Object.keys(handlers).join(", ")}`] } satisfies ToolError;
  }
  try {
    return handler(dropNulls(args));
  } catch (error) {
    // The model only needs to know the call failed; the detail goes to the server log only.
    console.error(JSON.stringify({ event: "tool_error", tool: name, message: error instanceof Error ? error.message : String(error) }));
    return { error: `The ${name} tool failed. Try again or continue without it.` } satisfies ToolError;
  }
}

/** One short line describing a tool result, for the step log. */
export function summarizeToolResult(result: unknown): string {
  if (!isPlainObject(result)) return typeof result;
  if (typeof result.error === "string") return `error: ${result.error}`;
  if (Array.isArray(result.cars) && typeof result.totalMatches === "number") {
    return `${result.cars.length} cars returned of ${result.totalMatches} matches`;
  }
  return `fields: ${Object.keys(result).join(", ")}`;
}
