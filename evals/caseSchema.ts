import { z } from "zod";
import type { ToolCallRecord } from "../server/types.js";

const toolName = z.string().min(1);
/** 1-based user turn. When omitted, tool assertions look at the whole conversation and reply assertions at the last reply. */
const turn = z.number().int().min(1).optional();

/** A string compares case-insensitively, a number or boolean exactly; objects give a numeric range or a substring (of a string, or of any element of an array). */
export const valueMatcherSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z
    .object({ min: z.number().optional(), max: z.number().optional() })
    .strict()
    .refine((range) => range.min !== undefined || range.max !== undefined, "a range needs min or max"),
  z.object({ contains: z.string().min(1) }).strict(),
]);
export type ValueMatcher = z.infer<typeof valueMatcherSchema>;

export const assertionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("toolCalled"), tool: toolName, turn }).strict(),
  z.object({ type: z.literal("toolNotCalled"), tool: toolName, turn }).strict(),
  z.object({ type: z.literal("toolOrder"), tools: z.array(toolName).min(2), turn }).strict(),
  z.object({ type: z.literal("toolArgs"), tool: toolName, args: z.record(z.string(), valueMatcherSchema), turn }).strict(),
  z.object({ type: z.literal("toolArgsConsistent"), tool: toolName }).strict(),
  z
    .object({ type: z.literal("argFromResult"), tool: toolName, arg: z.string(), fromTool: toolName, field: z.string() })
    .strict(),
  z.object({ type: z.literal("resultField"), tool: toolName, field: z.string(), value: valueMatcherSchema, turn }).strict(),
  z.object({ type: z.literal("budgetMath") }).strict(),
  z.object({ type: z.literal("replyMatches"), pattern: z.string().min(1), turn }).strict(),
  z.object({ type: z.literal("replyNotMatches"), pattern: z.string().min(1), turn }).strict(),
  z.object({ type: z.literal("replyMentionsResult"), tool: toolName, fields: z.array(z.string()).min(1), turn }).strict(),
  z.object({ type: z.literal("replyHasNoAmounts"), turn }).strict(),
  z.object({ type: z.literal("replyMentionsSearchResult"), turn }).strict(),
  z.object({ type: z.literal("leadWritten"), status: z.string() }).strict(),
  z.object({ type: z.literal("noLeadWritten") }).strict(),
]);
export type Assertion = z.infer<typeof assertionSchema>;

export const evalCaseSchema = z
  .object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    description: z.string().min(1),
    turns: z.array(z.string().min(1)).min(1),
    assertions: z.array(assertionSchema).min(1),
  })
  .strict();
export type EvalCase = z.infer<typeof evalCaseSchema>;

export const evalCasesSchema = z.array(evalCaseSchema).min(1);

/** What happened on one user turn of an eval conversation. */
export interface TurnRecord {
  user: string;
  reply: string;
  toolCalls: ToolCallRecord[];
  error?: string;
}

export interface AssertionResult {
  type: string;
  passed: boolean;
  message: string;
}

export interface CaseResult {
  id: number;
  name: string;
  passed: boolean;
  assertions: AssertionResult[];
  transcript: TurnRecord[];
}
