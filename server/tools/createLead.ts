import { randomUUID } from "node:crypto";
import { z } from "zod";
import { appendToJsonArray, DEFAULT_LEADS_FILE, loadInventory } from "../storage.js";
import { conditionSchema, type ToolError } from "../types.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARACTERS = /^\+?[\d\s().-]+$/;

function isEmailOrPhone(value: string): boolean {
  if (EMAIL.test(value)) return true;
  const digits = value.replace(/\D/g, "").length;
  return PHONE_CHARACTERS.test(value) && digits >= 7 && digits <= 15;
}

const wholeDollars = z.number().int().nonnegative().max(10_000_000);

export const createLeadArgsSchema = z
  .object({
    customerName: z.string().trim().min(1).max(100),
    contact: z.string().trim().max(200).refine(isEmailOrPhone, "must be an email address or a phone number"),
    // Every field optional: staff can still follow up on a partly described car (Decision: D16).
    tradeIn: z
      .object({
        year: z.number().int().min(1950).max(2100),
        make: z.string().trim().min(1).max(50),
        model: z.string().trim().min(1).max(50),
        km: z.number().nonnegative().max(2_000_000),
        condition: conditionSchema,
        estimateLow: wholeDollars,
        estimateHigh: wholeDollars,
      })
      .partial()
      .strict()
      .refine(
        ({ estimateLow, estimateHigh }) => estimateLow === undefined || estimateHigh === undefined || estimateLow <= estimateHigh,
        { message: "estimateLow must not be greater than estimateHigh", path: ["estimateLow"] },
      )
      .optional(),
    carsOfInterest: z.array(z.string().trim().toUpperCase().min(1).max(20)).max(10).default([]),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export type CreateLeadArgs = z.infer<typeof createLeadArgsSchema>;

export type Lead = CreateLeadArgs & { id: string; status: "pending_review"; createdAt: string };

export interface LeadCreated {
  leadId: string;
  status: "pending_review";
  note: string;
}

export interface CreateLeadOptions {
  /** Overrides LEADS_FILE, which overrides data/leads.json. Read on every call, not at load time. */
  leadsFile?: string;
}

/**
 * Saves a follow-up request for staff to review. It sends nothing to anyone and commits to
 * nothing: the lead is only appended to the leads file with status "pending_review".
 * Bad arguments come back as a ToolError; a write failure rejects (the dispatcher hides it).
 */
export async function createLead(args: unknown, options: CreateLeadOptions = {}): Promise<LeadCreated | ToolError> {
  const parsed = createLeadArgsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      error: "Invalid create_lead arguments",
      details: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(arguments)"}: ${issue.message}`),
    };
  }

  const inStock = new Set(loadInventory().map((car) => car.stockNumber));
  const unknown = parsed.data.carsOfInterest.filter((stockNumber) => !inStock.has(stockNumber));
  if (unknown.length > 0) {
    return {
      error: "Unknown stock numbers in carsOfInterest",
      details: [`Not in inventory: ${unknown.join(", ")}. Only use stock numbers returned by search_inventory.`],
    };
  }

  const lead: Lead = { id: randomUUID(), status: "pending_review", createdAt: new Date().toISOString(), ...parsed.data };
  await appendToJsonArray(options.leadsFile ?? process.env.LEADS_FILE ?? DEFAULT_LEADS_FILE, lead);
  return {
    leadId: lead.id,
    status: "pending_review",
    note: "Saved for a salesperson to review. Nothing was sent to the customer and nothing was promised.",
  };
}
