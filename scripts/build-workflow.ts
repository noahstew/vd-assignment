// npm run workflow: builds client/src/workflow.json for the /workflow page from the real
// build log, decisions, git history and eval results. The output is committed because the
// host may clone without full git history; rerun it before each deploy.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WorkflowData, WorkflowEvalRun } from "../client/src/workflowTypes.js";
import {
  GIT_FIELD,
  GIT_RECORD,
  assignEvalFeatures,
  buildFeatures,
  parseBuildLog,
  parseDecisions,
  parseFeatureTable,
  parseGitLog,
  summarizeEvalRun,
} from "./workflowData.js";

const REPO_URL = "https://github.com/noahstew/vd-assignment";
const RESULTS_DIR = "evals/results";
const OUTPUT = "client/src/workflow.json";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
const readText = (file: string) => readFileSync(file, "utf8");

const rows = parseFeatureTable(readText("docs/features.md"));
const featureIds = rows.map((row) => row.id);

const tagDates: Record<string, string> = {};
for (const id of featureIds) {
  const tag = `${id}-done`;
  if (git("tag", "--list", tag).trim() === tag) tagDates[id] = git("log", "-1", "--format=%cI", tag).trim();
}

const commits = parseGitLog(git("log", "--reverse", `--format=%H${GIT_FIELD}%cI${GIT_FIELD}%s${GIT_FIELD}%b${GIT_RECORD}`));

const runs: WorkflowEvalRun[] = [];
for (const file of readdirSync(RESULTS_DIR).filter((name) => name.endsWith(".json"))) {
  const run = summarizeEvalRun(path.basename(file, ".json"), JSON.parse(readText(path.join(RESULTS_DIR, file))));
  if (run) runs.push(run);
  else console.warn(`Skipped ${file}: not an eval result`);
}

const data: WorkflowData = {
  generatedAt: new Date().toISOString(),
  repoUrl: REPO_URL,
  features: buildFeatures(
    rows,
    parseBuildLog(readText("docs/build-log.md")),
    tagDates,
    new Set(commits.flatMap((commit) => (commit.feature ? [commit.feature] : []))),
  ),
  commits,
  decisions: parseDecisions(readText("docs/decisions.md")),
  evalRuns: assignEvalFeatures(runs, featureIds, tagDates),
};

writeFileSync(OUTPUT, `${JSON.stringify(data, null, 2)}\n`);
console.log(
  `Wrote ${OUTPUT}: ${data.features.length} features, ${data.commits.length} commits, ${data.decisions.length} decisions, ${data.evalRuns.length} eval runs`,
);
