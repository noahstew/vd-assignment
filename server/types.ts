import { z } from "zod";

export const BODY_TYPES = ["suv", "sedan", "truck", "hatchback", "minivan"] as const;
export const CONDITIONS = ["excellent", "good", "fair", "poor"] as const;

export const bodyTypeSchema = z.enum(BODY_TYPES);
export const conditionSchema = z.enum(CONDITIONS);

export type BodyType = z.infer<typeof bodyTypeSchema>;
export type Condition = z.infer<typeof conditionSchema>;

export const carSchema = z.object({
  stockNumber: z.string(),
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  km: z.number().int().nonnegative(),
  bodyType: bodyTypeSchema,
  price: z.number().int().positive(),
  colour: z.string(),
});
export type Car = z.infer<typeof carSchema>;

export const tradeInSchema = z.object({
  id: z.string(),
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  km: z.number().int().nonnegative(),
  condition: conditionSchema,
  pricePaid: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type TradeIn = z.infer<typeof tradeInSchema>;

/** Returned by a tool instead of throwing, so the model can read it and correct its arguments. */
export interface ToolError {
  error: string;
  details?: string[];
}
