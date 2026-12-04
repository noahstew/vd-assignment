// Pure parsers for the /workflow page data. scripts/build-workflow.ts does the file and git I/O.
import { z } from "zod";
import {
  COMMIT_TYPES,
  type CommitType,
  type LabelledText,
  type WorkflowCommit,
  type WorkflowDecision,
  type WorkflowEvalRun,
  type WorkflowFeature,
} from "../client/src/workflowTypes.js";

export const GIT_FIELD = "\x1f";
export const GIT_RECORD = "\x1e";

export interface FeatureRow {
  id: string;
  name: string;
}

export interface BuildLogEntry {
  feature: string;
  fields: LabelledText[];
}

const lines = (markdown: string) => markdown.replace(/\r\n?/g, "\n").split("\n");

/** Splits markdown into "## <heading>" sections, keeping only headings that match. */
function sections(markdown: string, heading: RegExp) {
  const found: { match: RegExpMatchArray; body: string[] }[] = [];
  let current: (typeof found)[number] | null = null;
  for (const line of lines(markdown)) {
    if (line.startsWith("#")) {
      // Any heading ends the current section; only matching "## " headings start a new one.
      const match = line.startsWith("## ") ? line.slice(3).match(heading) : null;
      current = match ? { match, body: [] } : null;
      if (current) found.push(current);
      continue;
    }
    current?.body.push(line);
  }
  return found;
}

/** "- Label: text" bullets, with indented continuation lines joined on. */
function bulletFields(body: string[]): LabelledText[] {
  const fields: LabelledText[] = [];
  for (const line of body) {
    const bullet = line.match(/^- ([^:]+):\s*(.*)$/);
    if (bullet?.[1] !== undefined && bullet[2] !== undefined) {
      fields.push({ label: bullet[1].trim(), text: bullet[2].trim() });
    } else if (line.trim() !== "" && fields.length > 0) {
      const last = fields[fields.length - 1]!;
      last.text = `${last.text} ${line.trim()}`;
    }
  }
  return fields;
}

/** Feature ids and names from the overview table in docs/features.md (the first table only). */
export function parseFeatureTable(markdown: string): FeatureRow[] {
  const rows: FeatureRow[] = [];
  for (const line of lines(markdown)) {
    if (line.startsWith("## ")) break;
    const cells = line.split("|").map((cell) => cell.trim());
    const id = cells[1];
    const name = cells[2];
    if (id && name && /^F\d+$/.test(id)) rows.push({ id, name });
  }
  return rows;
}

export function parseBuildLog(markdown: string): BuildLogEntry[] {
  return sections(markdown, /^(F\d+):/).map(({ match, body }) => ({ feature: match[1]!, fields: bulletFields(body) }));
}

export function parseDecisions(markdown: string): WorkflowDecision[] {
  return sections(markdown, /^(D\d+):\s*(.*)$/).map(({ match, body }) => {
    const fields = bulletFields(body);
    const field = (label: string) => fields.find((entry) => entry.label === label)?.text ?? "";
    return {
      id: match[1]!,
      title: match[2]!.trim(),
      date: field("Date"),
      feature: field("Feature"),
      decision: field("Decision"),
      rejected: field("Rejected"),
      why: field("Why"),
    };
  });
}

const isCommitType = (value: string): value is CommitType => (COMMIT_TYPES as readonly string[]).includes(value);

/** Parses `git log --format=%H%x1f%cI%x1f%s%x1f%b%x1e` output. */
export function parseGitLog(raw: string): WorkflowCommit[] {
  return raw
    .split(GIT_RECORD)
    .map((record) => record.replace(/^\n+/, ""))
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [hash = "", date = "", subject = "", rawBody = ""] = record.split(GIT_FIELD);
      const conventional = subject.match(/^(\w+)\((F\d+)\):\s*(.*)$/);
      const type = conventional?.[1];
      const bodyLines = rawBody
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .filter((line) => !/^Co-Authored-By:/i.test(line));
      const body = bodyLines.join("\n").trim();
      const references = (label: RegExp, item: RegExp) =>
        bodyLines.filter((line) => label.test(line)).flatMap((line) => line.replace(label, "").match(item) ?? []);
      return {
        hash,
        date,
        type: type && isCommitType(type) ? type : "other",
        feature: conventional?.[2] ?? null,
        summary: conventional?.[3] ?? subject,
        body,
        decisions: references(/^Decisions?:/, /\bD\d+\b/g),
        evals: references(/^Evals?:/, /\d{4}-\d{2}-\d{2}T\d{2}-\d{2}/g),
      };
    });
}

const evalResultSchema = z.object({
  runAt: z.string(),
  agent: z.string(),
  score: z.object({ passed: z.number(), total: z.number() }),
  cases: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      passed: z.boolean(),
      assertions: z.array(z.object({ passed: z.boolean(), message: z.string() })),
    }),
  ),
});

/** Keeps what the page shows from an evals/results file, or null if the file isn't one. */
export function summarizeEvalRun(id: string, json: unknown): WorkflowEvalRun | null {
  const parsed = evalResultSchema.safeParse(json);
  if (!parsed.success) return null;
  const result = parsed.data;
  return {
    id,
    runAt: result.runAt,
    agent: result.agent,
    passed: result.score.passed,
    total: result.score.total,
    feature: null,
    cases: result.cases.map((evalCase) => ({
      id: evalCase.id,
      name: evalCase.name,
      passed: evalCase.passed,
      failures: evalCase.assertions.filter((assertion) => !assertion.passed).map((assertion) => assertion.message),
    })),
  };
}

/**
 * Sorts runs by time and assigns each to the feature being built when it ran: the first feature
 * (in build order) whose done tag is at or after the run, or else the first feature with no tag.
 */
export function assignEvalFeatures(runs: WorkflowEvalRun[], featureOrder: string[], tagDates: Record<string, string>): WorkflowEvalRun[] {
  const tagged = featureOrder.filter((id) => tagDates[id] !== undefined).map((id) => ({ id, time: Date.parse(tagDates[id]!) }));
  const nextUntagged = featureOrder.find((id) => tagDates[id] === undefined) ?? null;
  return [...runs]
    .sort((a, b) => Date.parse(a.runAt) - Date.parse(b.runAt))
    .map((run) => ({ ...run, feature: tagged.find((tag) => tag.time >= Date.parse(run.runAt))?.id ?? nextUntagged }));
}

export function buildFeatures(
  rows: FeatureRow[],
  buildLog: BuildLogEntry[],
  tagDates: Record<string, string>,
  featuresWithCommits: Set<string>,
): WorkflowFeature[] {
  return rows.map(({ id, name }) => {
    const entry = buildLog.find((candidate) => candidate.feature === id);
    const tag = tagDates[id] !== undefined ? `${id}-done` : null;
    const loggedDone = entry?.fields.some((field) => field.label === "Status" && field.text === "Done") ?? false;
    const status = loggedDone && tag ? "done" : entry || tag || featuresWithCommits.has(id) ? "in_progress" : "not_started";
    return { id, name, status, tag, buildLog: entry?.fields ?? null };
  });
}
