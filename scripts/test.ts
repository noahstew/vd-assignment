// Runs Vitest with an uppercase drive letter in both the cwd and the Vitest path. On Windows,
// a lowercase drive (e.g. VS Code's "c:\...") makes Vitest load its runner twice and every
// suite fails with "Cannot read properties of undefined (reading 'config')".
// A no-op on other platforms.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const upperDrive = (p: string) => p.replace(/^[a-z]:/, (drive) => drive.toUpperCase());

const cwd = upperDrive(process.cwd());
const vitestDir = path.dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
const vitestBin = upperDrive(path.join(vitestDir, "vitest.mjs"));
const result = spawnSync(process.execPath, [vitestBin, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
process.exit(result.status ?? 1);
