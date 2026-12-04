import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { carSchema, tradeInSchema, type Car, type TradeIn } from "./types.js";

// Resolved from the cwd so the same path works under tsx (server/) and compiled (dist/server/).
const DATA_DIR = path.resolve(process.cwd(), "data");

let inventoryCache: readonly Car[] | undefined;

/** Read-only inventory, validated once and cached. Throws at startup if the file is malformed. */
export function loadInventory(): readonly Car[] {
  inventoryCache ??= z.array(carSchema).parse(JSON.parse(readFileSync(path.join(DATA_DIR, "inventory.json"), "utf8")));
  return inventoryCache;
}

let tradeInsCache: readonly TradeIn[] | undefined;

/** Read-only historical trade-ins, validated once and cached. Throws if the file is malformed. */
export function loadTradeIns(): readonly TradeIn[] {
  tradeInsCache ??= z.array(tradeInSchema).parse(JSON.parse(readFileSync(path.join(DATA_DIR, "trade_ins.json"), "utf8")));
  return tradeInsCache;
}

/** Where create_lead writes when neither an explicit path nor LEADS_FILE is given. */
export const DEFAULT_LEADS_FILE = path.join(DATA_DIR, "leads.json");

// One pending write chain per file, so appends in this process run one at a time (Decision: D15).
const writeQueues = new Map<string, Promise<void>>();

/**
 * Appends an item to a JSON array file, creating the file and its directory if needed.
 * Appends to the same file run one after another, and each replaces the file by writing a
 * temp file and renaming it, so readers never see a half-written file. Rejects without
 * writing if the existing file is not a JSON array, so existing leads are never discarded.
 */
export function appendToJsonArray(file: string, item: unknown): Promise<void> {
  const key = path.resolve(file);
  const previous = writeQueues.get(key) ?? Promise.resolve();
  // A failed write must not block the ones queued behind it.
  const next = previous.catch(() => undefined).then(() => writeAppended(key, item));
  writeQueues.set(key, next);
  const forget = () => {
    if (writeQueues.get(key) === next) writeQueues.delete(key);
  };
  next.then(forget, forget);
  return next;
}

async function writeAppended(file: string, item: unknown): Promise<void> {
  const existing = await readJsonArray(file);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify([...existing, item], null, 2)}\n`);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function readJsonArray(file: string): Promise<unknown[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // JSON.parse's message quotes the file text, which would put lead details in the server log.
    throw new Error(`${path.basename(file)} is not valid JSON`);
  }
  if (!Array.isArray(parsed)) throw new Error(`${path.basename(file)} is not a JSON array`);
  return parsed;
}
