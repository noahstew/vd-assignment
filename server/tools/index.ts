import type { ChatCompletionFunctionTool } from "openai/resources/chat/completions";
import type { ToolError } from "../types.js";
import { BODY_TYPES, CONDITIONS } from "../types.js";
import { computeBudget } from "./computeBudget.js";
import { createLead, type CreateLeadOptions } from "./createLead.js";
import { estimateTradeIn } from "./estimateTradeIn.js";
import { DEFAULT_LIMIT, MAX_LIMIT, searchInventory } from "./searchInventory.js";

export type ToolHandler = (args: unknown) => unknown | Promise<unknown>;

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
  {
    type: "function",
    function: {
      name: "estimate_trade_in",
      description:
        "Preliminary trade-in estimate range for the customer's current car, from comparable past trade-ins. " +
        "Only call it once the customer has given all five details; never guess one. " +
        "Returns status 'estimate' with low/median/high in dollars, or status 'needs_appraisal' with no figures.",
      parameters: {
        type: "object",
        properties: {
          make: { type: "string", description: "Manufacturer, e.g. 'Honda'." },
          model: { type: "string", description: "Model name without the make or trim, e.g. 'Civic'." },
          year: { type: "integer", description: "Model year, e.g. 2018." },
          km: { type: "number", description: "Odometer reading in km, as a number (e.g. 92000)." },
          condition: {
            type: "string",
            enum: [...CONDITIONS],
            description: "Condition as the customer described it. Do not upgrade it because the customer insists.",
          },
        },
        required: ["make", "model", "year", "km", "condition"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compute_budget",
      description:
        "Trade-in equity (trade-in value minus loan owing) and total spending power (cash budget plus equity). " +
        "Use it for every budget figure instead of adding or subtracting yourself. Negative equity is returned as-is. " +
        "Taxes and fees are not included.",
      parameters: {
        type: "object",
        properties: {
          cashBudget: { type: "integer", description: "Cash the customer will spend on top of the trade-in, in whole dollars (e.g. 25000)." },
          tradeInValue: { type: "integer", description: "The median from estimate_trade_in, in whole dollars." },
          loanOwing: { type: "integer", description: "Amount still owed on the trade-in, in whole dollars. 0 if paid off." },
        },
        required: ["cashBudget", "tradeInValue"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_lead",
      description:
        "Save a follow-up request for a salesperson to review. Call it only after the customer has explicitly agreed to be " +
        "contacted and has given their name and an email or phone number. It sends nothing and commits to nothing.",
      parameters: {
        type: "object",
        properties: {
          customerName: { type: "string", description: "The customer's name as they gave it." },
          contact: { type: "string", description: "The email address or phone number the customer gave, exactly as given." },
          tradeIn: {
            type: "object",
            description: "The customer's current car, if discussed. Include only details the customer gave or a tool returned.",
            properties: {
              year: { type: "integer" },
              make: { type: "string" },
              model: { type: "string" },
              km: { type: "number" },
              condition: { type: "string", enum: [...CONDITIONS] },
              estimateLow: { type: "integer", description: "The low figure from estimate_trade_in, if it returned one." },
              estimateHigh: { type: "integer", description: "The high figure from estimate_trade_in, if it returned one." },
            },
            additionalProperties: false,
          },
          carsOfInterest: {
            type: "array",
            items: { type: "string" },
            description: "Stock numbers (e.g. 'STK-1001') from search_inventory results the customer is interested in.",
          },
          notes: { type: "string", description: "One or two sentences on what the customer wants, e.g. an in-person appraisal." },
        },
        required: ["customerName", "contact"],
        additionalProperties: false,
      },
    },
  },
];

/** The tool implementations. Pass a leads file to keep one agent's leads apart (eval cases do this). */
export function createToolHandlers(options: CreateLeadOptions = {}): Readonly<Record<string, ToolHandler>> {
  return {
    search_inventory: (args) => searchInventory(args),
    estimate_trade_in: (args) => estimateTradeIn(args),
    compute_budget: (args) => computeBudget(args),
    create_lead: (args) => createLead(args, options),
  };
}

export const toolHandlers = createToolHandlers();

const PERSONAL_FIELDS: Readonly<Record<string, readonly string[]>> = {
  create_lead: ["customerName", "contact", "notes"],
};

/** Tool arguments safe for the step log: the customer's name, contact details and free-text notes are replaced. */
export function redactToolArgs(name: string, args: unknown): unknown {
  const fields = Object.hasOwn(PERSONAL_FIELDS, name) ? PERSONAL_FIELDS[name] : undefined;
  if (!fields) return args;
  // Unparsed arguments arrive as the raw string the model sent, which can hold the same details.
  if (!isPlainObject(args)) return "[redacted]";
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, fields.includes(key) ? "[redacted]" : value]));
}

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

/** Runs a tool by name. Never rejects: unknown tools and tool failures come back as a ToolError. */
export async function runTool(
  name: string,
  args: unknown,
  handlers: Readonly<Record<string, ToolHandler>> = toolHandlers,
): Promise<unknown> {
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined;
  if (!handler) {
    return { error: `Unknown tool: ${name}`, details: [`Available tools: ${Object.keys(handlers).join(", ")}`] } satisfies ToolError;
  }
  try {
    return await handler(dropNulls(args));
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
  if (result.status === "estimate") return `estimate ${result.low}-${result.high} from ${result.comparablesUsed} comparables`;
  if (result.status === "needs_appraisal") return "needs_appraisal";
  if (typeof result.equity === "number" && typeof result.spendingPower === "number") {
    return `equity ${result.equity}, spendingPower ${result.spendingPower}`;
  }
  if (typeof result.leadId === "string") return `lead ${result.leadId} ${String(result.status)}`;
  return `fields: ${Object.keys(result).join(", ")}`;
}
