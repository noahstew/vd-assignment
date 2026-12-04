// Runs every case in evals/cases.json through the agent, checks its assertions in code,
// prints a score table and saves the run to evals/results/<timestamp>.json.
import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { loadInventory } from "../server/storage.js";
import type { Agent, ChatMessage } from "../server/types.js";
import { evaluateCase, type EvalContext } from "./assertions.js";
import { evalCasesSchema, type CaseResult, type EvalCase, type TurnRecord } from "./caseSchema.js";

const EVALS_DIR = path.resolve("evals");
const RESULTS_DIR = path.join(EVALS_DIR, "results");
// Eval runs must never touch demo leads in data/leads.json. Matches data/leads*.json in .gitignore.
const EVAL_LEADS_FILE = path.resolve("data", "leads.eval.json");

interface AgentUnderTest {
  label: string;
  agent: Agent;
}

async function loadAgent(): Promise<AgentUnderTest> {
  // Imported after LEADS_FILE is set, so an agent that reads it at load time sees the eval file.
  const { createTogetherAgent } = await import("../server/agent.js");
  // temperature 0 so runs are as repeatable as the model allows (features.md F3).
  return { label: process.env.TOGETHER_MODEL ?? "unknown model", agent: createTogetherAgent({ temperature: 0 }) };
}

function readLeads(): unknown[] {
  if (!existsSync(EVAL_LEADS_FILE)) return [];
  // A corrupt file fails the case's lead assertions (as a non-pending "lead") instead of crashing the whole run.
  try {
    const parsed = z.array(z.unknown()).safeParse(JSON.parse(readFileSync(EVAL_LEADS_FILE, "utf8")));
    return parsed.success ? parsed.data : [{ error: "leads file is not a JSON array" }];
  } catch {
    return [{ error: "leads file is not valid JSON" }];
  }
}

async function runCase(evalCase: EvalCase, agent: Agent, inventoryStockNumbers: ReadonlySet<string>): Promise<CaseResult> {
  rmSync(EVAL_LEADS_FILE, { force: true });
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

  const ctx: EvalContext = { inventoryStockNumbers, leads: readLeads() };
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
  process.env.LEADS_FILE = EVAL_LEADS_FILE;
  const cases = evalCasesSchema.parse(JSON.parse(readFileSync(path.join(EVALS_DIR, "cases.json"), "utf8")));
  const inventoryStockNumbers = new Set(loadInventory().map((car) => car.stockNumber));
  const { label, agent } = await loadAgent();

  const startedAt = new Date();
  const results: CaseResult[] = [];
  for (const evalCase of cases) {
    results.push(await runCase(evalCase, agent, inventoryStockNumbers));
  }
  rmSync(EVAL_LEADS_FILE, { force: true });

  const passed = results.filter((r) => r.passed).length;
  printTable(results);
  console.log(`\nScore: ${passed}/${results.length} (agent: ${label})`);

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
