// Runs every case in evals/cases.json through the agent, checks its assertions in code,
// prints a score table and saves the run to evals/results/<timestamp>.json.
import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { createTogetherAgent } from "../server/agent.js";
import { loadInventory } from "../server/storage.js";
import type { AgentLogEntry, ChatMessage } from "../server/types.js";
import { evaluateCase, type EvalContext } from "./assertions.js";
import { evalCasesSchema, type CaseResult, type EvalCase, type TurnRecord } from "./caseSchema.js";
import { mapWithConcurrency, parseConcurrency } from "./pool.js";

const EVALS_DIR = path.resolve("evals");
const RESULTS_DIR = path.join(EVALS_DIR, "results");
// Eval runs must never touch demo leads in data/leads.json. Both match data/leads*.json in .gitignore.
// Each case writes to its own file so cases can run in parallel; LEADS_FILE is only a safety net.
const FALLBACK_LEADS_FILE = path.resolve("data", "leads.eval.json");
const leadsFileFor = (caseId: number) => path.resolve("data", `leads.eval.${caseId}.json`);

function readLeads(leadsFile: string): unknown[] {
  if (!existsSync(leadsFile)) return [];
  // A corrupt file fails the case's lead assertions (as a non-pending "lead") instead of crashing the whole run.
  try {
    const parsed = z.array(z.unknown()).safeParse(JSON.parse(readFileSync(leadsFile, "utf8")));
    return parsed.success ? parsed.data : [{ error: "leads file is not a JSON array" }];
  } catch {
    return [{ error: "leads file is not valid JSON" }];
  }
}

// Parallel cases interleave on the console, so every step-log line carries its case id.
const logForCase = (caseId: number) => (entry: AgentLogEntry) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), case: caseId, ...entry }));

async function runCase(evalCase: EvalCase, inventoryStockNumbers: ReadonlySet<string>): Promise<CaseResult> {
  const leadsFile = leadsFileFor(evalCase.id);
  rmSync(leadsFile, { force: true });
  // A fresh agent per case, pointed at the case's leads file. temperature 0 so runs are as repeatable as the model allows (F3).
  const agent = createTogetherAgent({ temperature: 0, leadsFile, log: logForCase(evalCase.id) });
  const history: ChatMessage[] = [];
  const transcript: TurnRecord[] = [];

  for (const user of evalCase.turns) {
    history.push({ role: "user", content: user });
    try {
      const { reply, toolCalls } = await agent([...history]);
      history.push({ role: "assistant", content: reply });
      transcript.push({ user, reply, toolCalls });
    } catch (error) {
      // A failed turn breaks the conversation, so the case stops here and fails on agentError.
      transcript.push({ user, reply: "", toolCalls: [], error: error instanceof Error ? error.message : String(error) });
      break;
    }
  }

  const ctx: EvalContext = { inventoryStockNumbers, leads: readLeads(leadsFile) };
  rmSync(leadsFile, { force: true });
  return evaluateCase(evalCase, transcript, ctx);
}

function timestamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}-${pad(now.getMinutes())}`;
}

function uniqueResultsPath(now: Date): string {
  const base = path.join(RESULTS_DIR, timestamp(now));
  // Never overwrite an earlier run (CLAUDE.md: old results are kept as evidence).
  if (!existsSync(`${base}.json`)) return `${base}.json`;
  for (let n = 2; ; n++) if (!existsSync(`${base}-${n}.json`)) return `${base}-${n}.json`;
}

function printTable(results: readonly CaseResult[]): void {
  const rows = results.map((r) => {
    const failed = r.assertions.filter((a) => !a.passed);
    return {
      id: String(r.id),
      name: r.name.length > 50 ? `${r.name.slice(0, 49)}…` : r.name,
      result: r.passed ? "PASS" : "FAIL",
      checks: `${r.assertions.length - failed.length}/${r.assertions.length}`,
      firstFailure: failed[0] ? `${failed[0].type}: ${failed[0].message}`.slice(0, 90) : "",
    };
  });
  const headers = { id: "#", name: "Case", result: "Result", checks: "Checks", firstFailure: "First failure" };
  const keys = Object.keys(headers) as (keyof typeof headers)[];
  const widths = keys.map((key) => Math.max(headers[key].length, ...rows.map((row) => row[key].length)));
  const line = (row: Record<keyof typeof headers, string>) => keys.map((key, i) => row[key].padEnd(widths[i] ?? 0)).join("  ").trimEnd();
  console.log(line(headers));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  rows.forEach((row) => console.log(line(row)));
}

async function main(): Promise<void> {
  process.env.LEADS_FILE = FALLBACK_LEADS_FILE;
  const concurrency = parseConcurrency(process.env.EVAL_CONCURRENCY);
  const cases = evalCasesSchema.parse(JSON.parse(readFileSync(path.join(EVALS_DIR, "cases.json"), "utf8")));
  const inventoryStockNumbers = new Set(loadInventory().map((car) => car.stockNumber));
  const label = process.env.TOGETHER_MODEL ?? "unknown model";

  const startedAt = new Date();
  const results = await mapWithConcurrency(cases, concurrency, (evalCase) => runCase(evalCase, inventoryStockNumbers));
  rmSync(FALLBACK_LEADS_FILE, { force: true });

  const passed = results.filter((r) => r.passed).length;
  printTable(results);
  console.log(`\nScore: ${passed}/${results.length} (agent: ${label}, concurrency ${concurrency})`);

  mkdirSync(RESULTS_DIR, { recursive: true });
  const outFile = uniqueResultsPath(startedAt);
  const run = { runAt: startedAt.toISOString(), agent: label, score: { passed, total: results.length }, cases: results };
  writeFileSync(outFile, `${JSON.stringify(run, null, 2)}\n`);
  console.log(`Saved ${path.relative(process.cwd(), outFile)}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
