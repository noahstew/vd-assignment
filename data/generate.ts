// Seeded generator for the synthetic datasets. All values are invented for the demo;
// they are not real market data. Same seed => byte-identical output.
import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { BodyType, Car, Condition, TradeIn } from "../server/types.js";

export const SEED = 20261203;
const CURRENT_YEAR = 2026;
const TRADE_IN_START = Date.UTC(2023, 0, 1);
const TRADE_IN_DAYS = 1430; // ~3.9 years of history, ending before Dec 2026
const DAY_MS = 86400000;

interface ModelSpec {
  make: string;
  model: string;
  bodyType: BodyType;
  newPrice: number;
}

// tradeIns: how many historical records; inventory: how many units for sale.
// Rare models (1-2 trade-ins) exercise the needs_appraisal path in F4.
const CATALOG: Array<ModelSpec & { tradeIns: number; inventory: number }> = [
  { make: "Honda", model: "Civic", bodyType: "sedan", newPrice: 30000, tradeIns: 22, inventory: 5 },
  { make: "Toyota", model: "Corolla", bodyType: "sedan", newPrice: 28000, tradeIns: 16, inventory: 3 },
  { make: "Toyota", model: "Camry", bodyType: "sedan", newPrice: 35000, tradeIns: 14, inventory: 3 },
  { make: "Hyundai", model: "Elantra", bodyType: "sedan", newPrice: 26000, tradeIns: 12, inventory: 2 },
  { make: "Mazda", model: "Mazda3", bodyType: "hatchback", newPrice: 28000, tradeIns: 12, inventory: 2 },
  { make: "Volkswagen", model: "Golf", bodyType: "hatchback", newPrice: 32000, tradeIns: 10, inventory: 2 },
  { make: "Toyota", model: "RAV4", bodyType: "suv", newPrice: 38000, tradeIns: 16, inventory: 4 },
  { make: "Honda", model: "CR-V", bodyType: "suv", newPrice: 38000, tradeIns: 16, inventory: 4 },
  { make: "Hyundai", model: "Tucson", bodyType: "suv", newPrice: 35000, tradeIns: 12, inventory: 3 },
  { make: "Mazda", model: "CX-5", bodyType: "suv", newPrice: 36000, tradeIns: 12, inventory: 3 },
  { make: "Ford", model: "Escape", bodyType: "suv", newPrice: 34000, tradeIns: 12, inventory: 3 },
  { make: "Toyota", model: "Highlander", bodyType: "suv", newPrice: 50000, tradeIns: 8, inventory: 2 },
  { make: "Ford", model: "F-150", bodyType: "truck", newPrice: 55000, tradeIns: 14, inventory: 4 },
  { make: "Toyota", model: "Tacoma", bodyType: "truck", newPrice: 45000, tradeIns: 10, inventory: 3 },
  { make: "Honda", model: "Odyssey", bodyType: "minivan", newPrice: 48000, tradeIns: 8, inventory: 3 },
  { make: "Toyota", model: "Sienna", bodyType: "minivan", newPrice: 50000, tradeIns: 0, inventory: 3 },
  { make: "Mazda", model: "MX-5", bodyType: "sedan", newPrice: 38000, tradeIns: 1, inventory: 0 },
  { make: "Subaru", model: "BRZ", bodyType: "sedan", newPrice: 36000, tradeIns: 2, inventory: 0 },
  { make: "Volkswagen", model: "Golf R", bodyType: "hatchback", newPrice: 50000, tradeIns: 1, inventory: 0 },
  { make: "Toyota", model: "Supra", bodyType: "sedan", newPrice: 65000, tradeIns: 2, inventory: 1 },
];

const CONDITION_FACTOR: Record<Condition, number> = { excellent: 1.08, good: 1, fair: 0.9, poor: 0.78 };
// Dealers pay below and sell above a car's "fair" value.
const WHOLESALE_DISCOUNT = 0.8;
const RETAIL_MARKUP = 1.1;
const COLOURS =["White", "Black", "Silver", "Grey", "Blue", "Red", "Green"];

/** mulberry32: tiny deterministic PRNG returning floats in [0, 1). */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;
const intBetween = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)] as T;

function randomKm(rng: Rng, year: number): number {
  const age = Math.max(CURRENT_YEAR - year, 0.5);
  return Math.round((age * intBetween(rng, 10000, 24000)) / 100) * 100;
}

function randomCondition(rng: Rng): Condition {
  const roll = rng();
  if (roll < 0.15) return "excellent";
  if (roll < 0.6) return "good";
  if (roll < 0.88) return "fair";
  return "poor";
}

/** Value falls with age, with km above ~18,000/yr, and with worse condition. */
function baseValue(spec: ModelSpec, year: number, km: number): number {
  const age = CURRENT_YEAR - year;
  const expectedKm = Math.max(age, 0.5) * 18000;
  const kmFactor = Math.min(Math.max(1 - (km - expectedKm) / 250000, 0.65), 1.15);
  return spec.newPrice * 0.9 ** age * kmFactor;
}

function generateTradeIns(rng: Rng): TradeIn[] {
  const rows: TradeIn[] = [];
  for (const spec of CATALOG) {
    for (let i = 0; i < spec.tradeIns; i++) {
      const year = intBetween(rng, 2014, 2024);
      const km = randomKm(rng, year);
      const condition = randomCondition(rng);
      const wholesale = WHOLESALE_DISCOUNT * baseValue(spec, year, km) * CONDITION_FACTOR[condition];
      const noise = 0.93 + rng() * 0.14;
      // A car can't be traded in before its model year starts, so its window may begin later.
      const windowStart = Math.max(TRADE_IN_START, Date.UTC(year, 0, 1));
      const windowDays = TRADE_IN_DAYS - (windowStart - TRADE_IN_START) / DAY_MS;
      const date = new Date(windowStart + (intBetween(rng, 0, TRADE_IN_DAYS) % (windowDays + 1)) * DAY_MS);
      rows.push({
        id: "",
        make: spec.make,
        model: spec.model,
        year,
        km,
        condition,
        pricePaid: Math.round((wholesale * noise) / 100) * 100,
        date: date.toISOString().slice(0, 10),
      });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.pricePaid - b.pricePaid);
  return rows.map((row, i) => ({ ...row, id: `T${String(i + 1).padStart(4, "0")}` }));
}

function generateInventory(rng: Rng): Car[] {
  const cars: Car[] = [];
  for (const spec of CATALOG) {
    for (let i = 0; i < spec.inventory; i++) {
      const year = intBetween(rng, 2017, 2025);
      const km = randomKm(rng, year);
      const retail = RETAIL_MARKUP * baseValue(spec, year, km) * (0.95 + rng() * 0.1);
      cars.push({
        stockNumber: "",
        make: spec.make,
        model: spec.model,
        year,
        km,
        bodyType: spec.bodyType,
        price: Math.round(retail / 500) * 500 - 5, // e.g. 27,995
        colour: pick(rng, COLOURS),
      });
    }
  }
  return cars.map((car, i) => ({ ...car, stockNumber: `STK-${1001 + i}` }));
}

export function generateDatasets(seed: number = SEED): { tradeIns: TradeIn[]; inventory: Car[] } {
  const rng = createRng(seed);
  const tradeIns = generateTradeIns(rng);
  const inventory = generateInventory(rng);
  return { tradeIns, inventory };
}

export const toJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { tradeIns, inventory } = generateDatasets();
  writeFileSync(fileURLToPath(new URL("./trade_ins.json", import.meta.url)), toJson(tradeIns));
  writeFileSync(fileURLToPath(new URL("./inventory.json", import.meta.url)), toJson(inventory));
  console.log(`Wrote ${tradeIns.length} trade-ins and ${inventory.length} inventory cars (seed ${SEED}).`);
}
