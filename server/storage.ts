import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { carSchema, type Car } from "./types.js";

// Resolved from the cwd so the same path works under tsx (server/) and compiled (dist/server/).
const DATA_DIR = path.resolve(process.cwd(), "data");

let inventoryCache: readonly Car[] | undefined;

/** Read-only inventory, validated once and cached. Throws at startup if the file is malformed. */
export function loadInventory(): readonly Car[] {
  inventoryCache ??= z.array(carSchema).parse(JSON.parse(readFileSync(path.join(DATA_DIR, "inventory.json"), "utf8")));
  return inventoryCache;
}
