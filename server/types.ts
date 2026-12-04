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

/** One visible chat message. Tool messages stay inside the agent loop and are not part of the history. */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** A tool the agent ran during one user turn, with the arguments the model sent and what the tool returned. */
export interface ToolCallRecord {
  name: string;
  args: unknown;
  result: unknown;
}

export interface AgentTurnResult {
  reply: string;
  toolCalls: ToolCallRecord[];
}

/** Takes the conversation so far (ending with the new user message) and produces the assistant's reply. */
export type Agent = (history: readonly ChatMessage[]) => Promise<AgentTurnResult>;
