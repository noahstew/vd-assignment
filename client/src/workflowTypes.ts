// Shape of client/src/workflow.json, written by scripts/build-workflow.ts and read by the Workflow page.

export const COMMIT_TYPES = ["test", "feat", "fix", "eval", "docs", "refactor", "chore", "other"] as const;
export type CommitType = (typeof COMMIT_TYPES)[number];

export interface WorkflowCommit {
  hash: string;
  date: string;
  type: CommitType;
  /** "F4", or null for a commit outside the feature convention (e.g. the initial commit). */
  feature: string | null;
  summary: string;
  /** Commit body without Co-Authored-By trailers. */
  body: string;
  decisions: string[];
  evals: string[];
}

export interface LabelledText {
  label: string;
  text: string;
}

export type FeatureStatus = "done" | "in_progress" | "not_started";

export interface WorkflowFeature {
  id: string;
  name: string;
  status: FeatureStatus;
  tag: string | null;
  /** The feature's build log fields in file order, or null if it has no entry yet. */
  buildLog: LabelledText[] | null;
}

export interface WorkflowDecision {
  id: string;
  title: string;
  date: string;
  feature: string;
  decision: string;
  rejected: string;
  why: string;
}

export interface EvalCaseSummary {
  id: number;
  name: string;
  passed: boolean;
  /** Messages of the assertions that failed. */
  failures: string[];
}

export interface WorkflowEvalRun {
  /** The results file name without .json, e.g. "2026-12-03T21-50". */
  id: string;
  runAt: string;
  agent: string;
  passed: number;
  total: number;
  feature: string | null;
  cases: EvalCaseSummary[];
}

export interface WorkflowData {
  generatedAt: string;
  repoUrl: string;
  features: WorkflowFeature[];
  commits: WorkflowCommit[];
  decisions: WorkflowDecision[];
  evalRuns: WorkflowEvalRun[];
}
