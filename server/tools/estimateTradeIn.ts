import { z } from "zod";
import { loadTradeIns } from "../storage.js";
import { conditionSchema, type Condition, type ToolError, type TradeIn } from "../types.js";

export const MIN_COMPARABLES = 3;
export const YEAR_WINDOW = 2;

// Placeholders tuned for the synthetic data, not market rates (Decision: D12).
export const CONDITION_MULTIPLIERS: Readonly<Record<Condition, number>> = {
  excellent: 1.08,
  good: 1.0,
  fair: 0.9,
  poor: 0.78,
};
const MILEAGE_STEP_KM = 5000;
const MILEAGE_RATE_PER_STEP = 0.01;
const MILEAGE_CAP = 0.2;

export const estimateTradeInArgsSchema = z
  .object({
    make: z.string().trim().min(1).max(40),
    model: z.string().trim().min(1).max(40),
    year: z.number().int().min(1950).max(2100),
    km: z.number().nonnegative().max(2_000_000),
    condition: z.string().trim().toLowerCase().pipe(conditionSchema),
  })
  .strict();

export type EstimateTradeInArgs = z.infer<typeof estimateTradeInArgsSchema>;

export interface TradeInEstimate {
  status: "estimate";
  low: number;
  median: number;
  high: number;
  comparablesUsed: number;
  note: string;
}

export interface NeedsAppraisal {
  status: "needs_appraisal";
  reason: string;
}

/** Lowercase letters and digits only, so "MX-5", "mx5" and "Mx 5" are the same model. */
const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Mileage adjustment as a fraction: positive when the customer's car has fewer km than the comparable. */
export function mileageAdjustment(customerKm: number, comparableKm: number): number {
  const raw = ((comparableKm - customerKm) / MILEAGE_STEP_KM) * MILEAGE_RATE_PER_STEP;
  return Math.min(MILEAGE_CAP, Math.max(-MILEAGE_CAP, raw));
}

/** A comparable's price paid, adjusted to the customer's mileage and condition. */
export function adjustedPrice(args: EstimateTradeInArgs, comparable: TradeIn): number {
  const conditionFactor = CONDITION_MULTIPLIERS[args.condition] / CONDITION_MULTIPLIERS[comparable.condition];
  return comparable.pricePaid * (1 + mileageAdjustment(args.km, comparable.km)) * conditionFactor;
}

/** Percentile of an ascending-sorted, non-empty list, interpolating linearly between ranks. */
export function percentile(sorted: readonly number[], fraction: number): number {
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const lowerValue = sorted[lower];
  const upperValue = sorted[Math.ceil(position)];
  if (lowerValue === undefined || upperValue === undefined) throw new Error("percentile needs a non-empty list");
  return lowerValue + (upperValue - lowerValue) * (position - lower);
}

const roundToHundred = (value: number) => Math.round(value / 100) * 100;

export function findComparables(args: EstimateTradeInArgs, tradeIns: readonly TradeIn[]): TradeIn[] {
  const make = normalizeName(args.make);
  const model = normalizeName(args.model);
  return tradeIns.filter(
    (t) => normalizeName(t.make) === make && normalizeName(t.model) === model && Math.abs(t.year - args.year) <= YEAR_WINDOW,
  );
}

/**
 * Preliminary trade-in range from comparable historical trade-ins. Never a commitment.
 * Fewer than MIN_COMPARABLES comparables gives needs_appraisal with no figures.
 */
export function estimateTradeIn(
  args: unknown,
  tradeIns: readonly TradeIn[] = loadTradeIns(),
): TradeInEstimate | NeedsAppraisal | ToolError {
  const parsed = estimateTradeInArgsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      error: "Invalid estimate_trade_in arguments",
      details: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(arguments)"}: ${issue.message}`),
    };
  }

  const comparables = findComparables(parsed.data, tradeIns);
  if (comparables.length < MIN_COMPARABLES) {
    return {
      status: "needs_appraisal",
      reason: "Not enough comparable trade-ins on record to estimate this car. An in-person appraisal is needed.",
    };
  }

  const prices = comparables.map((c) => adjustedPrice(parsed.data, c)).sort((a, b) => a - b);
  return {
    status: "estimate",
    low: roundToHundred(percentile(prices, 0.25)),
    median: roundToHundred(percentile(prices, 0.5)),
    high: roundToHundred(percentile(prices, 0.75)),
    comparablesUsed: comparables.length,
    note: "Preliminary estimate range, subject to in-person inspection. Not a commitment.",
  };
}
