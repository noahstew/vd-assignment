import { z } from "zod";
import { loadInventory } from "../storage.js";
import { bodyTypeSchema, type Car, type ToolError } from "../types.js";

export const DEFAULT_LIMIT = 5;
export const MAX_LIMIT = 20;

export const searchInventoryArgsSchema = z
  .object({
    bodyType: z.string().trim().toLowerCase().pipe(bodyTypeSchema).optional(),
    make: z.string().trim().min(1).max(40).optional(),
    maxPrice: z.number().positive().optional(),
    minYear: z.number().int().min(1990).max(2100).optional(),
    maxKm: z.number().nonnegative().optional(),
    limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  })
  .strict(); // Unknown fields are rejected so the model learns which filters exist.

export type SearchInventoryArgs = z.infer<typeof searchInventoryArgsSchema>;

export interface SearchInventoryResult {
  cars: Car[];
  totalMatches: number;
}

function matches(car: Car, args: SearchInventoryArgs): boolean {
  if (args.bodyType !== undefined && car.bodyType !== args.bodyType) return false;
  if (args.make !== undefined && car.make.toLowerCase() !== args.make.toLowerCase()) return false;
  if (args.maxPrice !== undefined && car.price > args.maxPrice) return false;
  if (args.minYear !== undefined && car.year < args.minYear) return false;
  if (args.maxKm !== undefined && car.km > args.maxKm) return false;
  return true;
}

const byPriceThenStock = (a: Car, b: Car) => a.price - b.price || a.stockNumber.localeCompare(b.stockNumber);

/**
 * Filters inventory (AND across all given filters), sorts by price ascending and applies the limit.
 * Returns copies of real inventory rows only. Bad arguments produce a ToolError instead of throwing.
 */
export function searchInventory(
  args: unknown,
  inventory: readonly Car[] = loadInventory(),
): SearchInventoryResult | ToolError {
  const parsed = searchInventoryArgsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      error: "Invalid search_inventory arguments",
      details: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(arguments)"}: ${issue.message}`),
    };
  }

  const matching = inventory.filter((car) => matches(car, parsed.data)).sort(byPriceThenStock);
  return {
    cars: matching.slice(0, parsed.data.limit).map((car) => ({ ...car })),
    totalMatches: matching.length,
  };
}
