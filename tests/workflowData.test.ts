import { describe, expect, it } from "vitest";
import {
  assignEvalFeatures,
  buildFeatures,
  parseBuildLog,
  parseDecisions,
  parseFeatureTable,
  parseGitLog,
  summarizeEvalRun,
} from "../scripts/workflowData.js";

const FEATURES_MD = `# Features

| ID  | Feature                                           | Depends on |
| --- | ------------------------------------------------- | ---------- |
| F1  | Project setup, data generator, \`search_inventory\` | none       |
| F2  | Eval cases + eval runner                          | F1         |
| F3  | Agent loop                                        | F2         |

## F1: Project setup
| not | a feature | row |
`;

const BUILD_LOG_MD = `# Build log

Intro text.

## F1: Project setup
- Status: Done
- Completed: 2026-12-03 20:00
- Built: Scaffold and data.
  Continued on a second line.
- Known issues: None.

## F2: Eval cases + eval runner
- Status: Done
- Evals: 2026-12-03T20-14: 3/10
`;

const DECISIONS_MD = `# Decisions

## D1: One root package.json
- Date: 2026-12-03
- Feature: F1
- Decision: One package.json.
- Rejected: Workspaces.
- Why: Simpler.

## D2: Seeded generator
- Date: 2026-12-03
- Feature: F1
- Decision: Fixed seed.
- Rejected: Math.random().
- Why: Reproducible.
`;

const FIELD = "\x1f";
const RECORD = "\x1e";
function gitRecord(hash: string, date: string, subject: string, body: string) {
  return [hash, date, subject, body].join(FIELD) + RECORD;
}

describe("parseFeatureTable", () => {
  it("reads feature ids and names from the overview table only", () => {
    expect(parseFeatureTable(FEATURES_MD)).toEqual([
      { id: "F1", name: "Project setup, data generator, `search_inventory`" },
      { id: "F2", name: "Eval cases + eval runner" },
      { id: "F3", name: "Agent loop" },
    ]);
  });
});

describe("parseBuildLog", () => {
  it("returns each entry's fields in order, joining continuation lines", () => {
    const entries = parseBuildLog(BUILD_LOG_MD);
    expect(entries.map((entry) => entry.feature)).toEqual(["F1", "F2"]);
    expect(entries[0]?.fields).toEqual([
      { label: "Status", text: "Done" },
      { label: "Completed", text: "2026-12-03 20:00" },
      { label: "Built", text: "Scaffold and data. Continued on a second line." },
      { label: "Known issues", text: "None." },
    ]);
    expect(entries[1]?.fields).toContainEqual({ label: "Evals", text: "2026-12-03T20-14: 3/10" });
  });

  it("keeps a colon inside the text", () => {
    const [entry] = parseBuildLog("## F1: X\n- Evals: 2026-12-03T20-14: 3/10 (was 0/10)\n");
    expect(entry?.fields).toEqual([{ label: "Evals", text: "2026-12-03T20-14: 3/10 (was 0/10)" }]);
  });
});

describe("parseDecisions", () => {
  it("parses every decision with all fields", () => {
    const decisions = parseDecisions(DECISIONS_MD);
    expect(decisions).toHaveLength(2);
    expect(decisions[0]).toEqual({
      id: "D1",
      title: "One root package.json",
      date: "2026-12-03",
      feature: "F1",
      decision: "One package.json.",
      rejected: "Workspaces.",
      why: "Simpler.",
    });
    expect(decisions[1]?.id).toBe("D2");
  });
});

describe("parseGitLog", () => {
  it("parses conventional commits with feature, type, references and no trailers", () => {
    const raw =
      gitRecord(
        "aaa111",
        "2026-12-03T20:00:00-08:00",
        "feat(F4): adjust comparables for mileage",
        "Why it matters.\nDecision: D5, D6\nEval: 2026-12-03T21-17\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n",
      ) + gitRecord("bbb222", "2026-12-03T19:00:00-08:00", "Init agent controller and planning docs", "");
    const [first, second] = parseGitLog(raw);
    expect(first).toEqual({
      hash: "aaa111",
      date: "2026-12-03T20:00:00-08:00",
      type: "feat",
      feature: "F4",
      summary: "adjust comparables for mileage",
      body: "Why it matters.\nDecision: D5, D6\nEval: 2026-12-03T21-17",
      decisions: ["D5", "D6"],
      evals: ["2026-12-03T21-17"],
    });
    expect(second).toMatchObject({ type: "other", feature: null, summary: "Init agent controller and planning docs", body: "" });
  });

  it("maps an unknown type to other but keeps the feature", () => {
    const [commit] = parseGitLog(gitRecord("c", "2026-12-03T20:00:00Z", "perf(F2): faster", ""));
    expect(commit).toMatchObject({ type: "other", feature: "F2", summary: "faster" });
  });

  it("ignores leading newlines git puts between records", () => {
    const raw = gitRecord("a", "2026-12-03T20:00:00Z", "docs(F1): one", "") + "\n" + gitRecord("b", "2026-12-03T20:01:00Z", "docs(F1): two", "");
    expect(parseGitLog(raw).map((commit) => commit.hash)).toEqual(["a", "b"]);
  });
});

describe("summarizeEvalRun", () => {
  const run = {
    runAt: "2026-12-04T05:50:00.000Z",
    agent: "model-x",
    score: { passed: 1, total: 2 },
    cases: [
      { id: 1, name: "Happy path", passed: true, assertions: [{ type: "a", passed: true, message: "ok" }] },
      {
        id: 2,
        name: "Missing km",
        passed: false,
        assertions: [
          { type: "a", passed: true, message: "fine" },
          { type: "b", passed: false, message: "reply does not ask about km" },
        ],
      },
    ],
  };

  it("keeps the score and only the failed assertion messages", () => {
    expect(summarizeEvalRun("2026-12-03T21-50", run)).toEqual({
      id: "2026-12-03T21-50",
      runAt: "2026-12-04T05:50:00.000Z",
      agent: "model-x",
      passed: 1,
      total: 2,
      feature: null,
      cases: [
        { id: 1, name: "Happy path", passed: true, failures: [] },
        { id: 2, name: "Missing km", passed: false, failures: ["reply does not ask about km"] },
      ],
    });
  });

  it("returns null for a file that isn't an eval result", () => {
    expect(summarizeEvalRun("x", { hello: "world" })).toBeNull();
  });
});

describe("assignEvalFeatures", () => {
  const tagDates = { F1: "2026-12-03T20:00:00-08:00", F2: "2026-12-03T21:00:00-08:00" };
  const run = (id: string, runAt: string) => ({ id, runAt, agent: "m", passed: 0, total: 1, feature: null, cases: [] });

  it("assigns each run to the first feature tagged at or after it, and later runs to the next untagged feature", () => {
    const runs = [
      run("a", "2026-12-04T03:30:00Z"), // 19:30 local: before F1-done
      run("b", "2026-12-04T04:00:00Z"), // exactly F1-done
      run("c", "2026-12-04T04:30:00Z"), // between F1 and F2
      run("d", "2026-12-04T06:00:00Z"), // after the last tag
    ];
    const assigned = assignEvalFeatures(runs, ["F1", "F2", "F3"], tagDates);
    expect(assigned.map((r) => r.feature)).toEqual(["F1", "F1", "F2", "F3"]);
  });

  it("sorts runs by time", () => {
    const assigned = assignEvalFeatures([run("late", "2026-12-04T05:00:00Z"), run("early", "2026-12-04T03:00:00Z")], ["F1"], {});
    expect(assigned.map((r) => r.id)).toEqual(["early", "late"]);
  });
});

describe("buildFeatures", () => {
  it("marks a feature done only with a Done build log entry and a tag", () => {
    const features = buildFeatures(
      [
        { id: "F1", name: "One" },
        { id: "F2", name: "Two" },
        { id: "F3", name: "Three" },
        { id: "F4", name: "Four" },
      ],
      parseBuildLog(BUILD_LOG_MD),
      { F1: "2026-12-03T20:00:00-08:00" },
      new Set(["F1", "F2", "F3"]),
    );
    expect(features.map((feature) => [feature.id, feature.status, feature.tag])).toEqual([
      ["F1", "done", "F1-done"],
      ["F2", "in_progress", null],
      ["F3", "in_progress", null],
      ["F4", "not_started", null],
    ]);
    expect(features[0]?.buildLog?.[0]).toEqual({ label: "Status", text: "Done" });
    expect(features[3]?.buildLog).toBeNull();
  });
});
