import { useState } from "react";
import rawData from "./workflow.json";
import { evalChartLayout, type ChartBox } from "./evalChart";
import { ExternalLink } from "./links";
import type { CommitType, WorkflowCommit, WorkflowData, WorkflowDecision, WorkflowEvalRun, WorkflowFeature } from "./workflowTypes";

// workflow.json is written by scripts/build-workflow.ts against these types.
const data = rawData as unknown as WorkflowData;

const GROUPS: { type: CommitType; label: string }[] = [
  { type: "test", label: "Tests" },
  { type: "feat", label: "Implementation" },
  { type: "fix", label: "Fixes" },
  { type: "eval", label: "Evals" },
  { type: "docs", label: "Docs" },
  { type: "refactor", label: "Refactors" },
  { type: "chore", label: "Chores" },
  { type: "other", label: "Other" },
];

/** Build log fields shown in the feature body, in this order. Status, Commits and Decisions are shown elsewhere. */
const LOG_FIELDS = ["Built", "Tests", "Evals", "Review", "Known issues", "Handoff", "Completed"];

const STATUS_LABEL: Record<WorkflowFeature["status"], string> = {
  done: "Done",
  in_progress: "In progress",
  not_started: "Not started",
};

/** Renders `backtick` spans as <code>; everything else stays plain text. */
function withCode(text: string) {
  return text.split(/`([^`]+)`/g).map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
}

const commitUrl = (hash: string) => `${data.repoUrl}/commit/${hash}`;
const score = (run: WorkflowEvalRun) => `${run.passed}/${run.total}`;
const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function EvalRunDetail({ run }: { run: WorkflowEvalRun }) {
  return (
    <div className="eval-detail">
      <p>
        <strong>Run {run.id}</strong> ({run.feature ?? "no feature"}): {score(run)} passed with <code>{run.agent}</code>
      </p>
      <ul className="case-list">
        {run.cases.map((evalCase) => (
          <li key={evalCase.id} className={evalCase.passed ? "case-pass" : "case-fail"}>
            <span className="case-mark" aria-hidden="true">
              {evalCase.passed ? "✓" : "✗"}
            </span>
            <span className="visually-hidden">{evalCase.passed ? "Passed:" : "Failed:"}</span> #{evalCase.id} {evalCase.name}
            {evalCase.failures.length > 0 && (
              <ul className="case-failures">
                {evalCase.failures.map((failure, index) => (
                  <li key={index}>{failure}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const BOX: ChartBox = { width: 800, height: 240, padTop: 28, padRight: 16, padBottom: 28, padLeft: 44 };

function EvalChart({ runs }: { runs: WorkflowEvalRun[] }) {
  const [selectedId, setSelectedId] = useState<string>();
  const [hoveredId, setHoveredId] = useState<string>();
  const layout = evalChartLayout(runs, BOX);
  const selected = runs.find((run) => run.id === selectedId);
  const readout = runs.find((run) => run.id === (hoveredId ?? selectedId));
  const yFor = (fraction: number) => BOX.height - BOX.padBottom - (BOX.height - BOX.padBottom - BOX.padTop) * fraction;
  const line = layout.points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");

  return (
    <figure className="eval-chart">
      <figcaption>
        <strong>Eval score across runs</strong>: share of cases passing, in run order. The suite grew from 10 to 20 cases in F7.
        Select a point to see which cases passed.
      </figcaption>
      <p className="chart-readout" aria-live="polite">
        {readout ? `${readout.id} · ${readout.feature ?? ""} · ${score(readout)} passed` : " "}
      </p>
      <svg viewBox={`0 0 ${BOX.width} ${BOX.height}`} className="chart-svg" role="group" aria-label="Eval score per run">
        {[0, 0.5, 1].map((fraction) => (
          <g key={fraction}>
            <line x1={BOX.padLeft} x2={BOX.width - BOX.padRight} y1={yFor(fraction)} y2={yFor(fraction)} className="chart-grid" />
            <text x={BOX.padLeft - 8} y={yFor(fraction)} className="chart-axis" textAnchor="end" dominantBaseline="middle">
              {fraction * 100}%
            </text>
          </g>
        ))}
        {layout.boundaries.map((x) => (
          <line key={x} x1={x} x2={x} y1={BOX.padTop - 12} y2={BOX.height - BOX.padBottom} className="chart-boundary" />
        ))}
        {layout.segments.map((segment) => (
          <text key={`${segment.feature}-${segment.x}`} x={segment.x} y={BOX.padTop - 14} className="chart-axis" textAnchor="middle">
            {segment.feature}
          </text>
        ))}
        <path d={line} className="chart-line" />
        {layout.points.map(({ x, y, run }) => (
          <g
            key={run.id}
            role="button"
            tabIndex={0}
            aria-label={`Run ${run.id}, ${run.feature ?? ""}: ${score(run)} passed`}
            aria-pressed={run.id === selectedId}
            className="chart-point"
            onClick={() => setSelectedId(run.id === selectedId ? undefined : run.id)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              setSelectedId(run.id === selectedId ? undefined : run.id);
            }}
            onMouseEnter={() => setHoveredId(run.id)}
            onMouseLeave={() => setHoveredId(undefined)}
            onFocus={() => setHoveredId(run.id)}
            onBlur={() => setHoveredId(undefined)}
          >
            {/* A larger invisible target than the visible marker. */}
            <circle cx={x} cy={y} r={12} className="chart-hit" />
            <circle cx={x} cy={y} r={run.id === selectedId ? 7 : 5} className="chart-marker" />
          </g>
        ))}
      </svg>
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table className="about-table">
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col">Feature</th>
              <th scope="col">Passed</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id}>
                <td>{run.id}</td>
                <td>{run.feature}</td>
                <td>{score(run)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {selected && <EvalRunDetail run={selected} />}
    </figure>
  );
}

function DecisionChips({ decisions }: { decisions: WorkflowDecision[] }) {
  const [openId, setOpenId] = useState<string>();
  const open = decisions.find((decision) => decision.id === openId);
  return (
    <div>
      <div className="chips">
        {decisions.map((decision) => (
          <button
            type="button"
            key={decision.id}
            className="chip"
            aria-expanded={decision.id === openId}
            onClick={() => setOpenId(decision.id === openId ? undefined : decision.id)}
          >
            <strong>{decision.id}</strong> {withCode(decision.title)}
          </button>
        ))}
      </div>
      {open && (
        <dl className="decision">
          <dt>Decision</dt>
          <dd>{withCode(open.decision)}</dd>
          <dt>Rejected</dt>
          <dd>{withCode(open.rejected)}</dd>
          <dt>Why</dt>
          <dd>{withCode(open.why)}</dd>
          <dt>Date</dt>
          <dd>{open.date}</dd>
        </dl>
      )}
    </div>
  );
}

function CommitGroups({ commits }: { commits: WorkflowCommit[] }) {
  return (
    <div className="commit-groups">
      {GROUPS.map(({ type, label }) => {
        const group = commits.filter((commit) => commit.type === type);
        if (group.length === 0) return null;
        return (
          <div key={type}>
            <h4>
              {label} <span className="muted">({group.length})</span>
            </h4>
            <ul className="commit-list">
              {group.map((commit) => (
                <li key={commit.hash}>
                  <ExternalLink href={commitUrl(commit.hash)}>
                    <code>{commit.hash.slice(0, 7)}</code>
                  </ExternalLink>{" "}
                  {withCode(commit.summary)}
                  {commit.body && <p className="commit-body">{commit.body}</p>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function EvalRunButtons({ runs }: { runs: WorkflowEvalRun[] }) {
  const [openId, setOpenId] = useState<string>();
  const open = runs.find((run) => run.id === openId);
  return (
    <div>
      <div className="chips">
        {runs.map((run) => (
          <button
            type="button"
            key={run.id}
            className="chip"
            aria-expanded={run.id === openId}
            onClick={() => setOpenId(run.id === openId ? undefined : run.id)}
          >
            {run.id.slice(11).replace("-", ":")} · <strong>{score(run)}</strong>
          </button>
        ))}
      </div>
      {open && <EvalRunDetail run={open} />}
    </div>
  );
}

function FeatureItem({ feature }: { feature: WorkflowFeature }) {
  const commits = data.commits.filter((commit) => commit.feature === feature.id);
  const decisions = data.decisions.filter((decision) => decision.feature === feature.id);
  const runs = data.evalRuns.filter((run) => run.feature === feature.id);
  const lastRun = runs.at(-1);
  const field = (label: string) => feature.buildLog?.find((entry) => entry.label === label)?.text;

  return (
    <details className="feature">
      <summary>
        <span className="feature-id">{feature.id}</span>
        <span className="feature-name">{withCode(feature.name)}</span>
        <span className="feature-meta">
          <span className={`status status-${feature.status}`}>{STATUS_LABEL[feature.status]}</span>
          <span>{commits.length} commits</span>
          {lastRun && <span>eval {score(lastRun)}</span>}
        </span>
      </summary>
      <div className="feature-body">
        {feature.buildLog ? (
          <dl className="log">
            {LOG_FIELDS.map((label) => {
              const text = field(label);
              return text ? (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{withCode(text)}</dd>
                </div>
              ) : null;
            })}
          </dl>
        ) : (
          <p className="muted">No build log entry yet: this feature is still being built.</p>
        )}
        {decisions.length > 0 && (
          <section>
            <h3>Decisions</h3>
            <DecisionChips decisions={decisions} />
          </section>
        )}
        {runs.length > 0 && (
          <section>
            <h3>Eval runs</h3>
            <EvalRunButtons runs={runs} />
          </section>
        )}
        <section>
          <h3>
            Commits{" "}
            {feature.tag && (
              <span className="muted">
                · tag <code>{feature.tag}</code>
              </span>
            )}
          </h3>
          <CommitGroups commits={commits} />
        </section>
      </div>
    </details>
  );
}

export function Workflow() {
  const preFeature = data.commits.filter((commit) => commit.feature === null);
  const done = data.features.filter((feature) => feature.status === "done").length;

  return (
    <article className="workflow">
      <header>
        <h1>How it was built</h1>
        <p className="lede">
          Nine features, built in order, one Claude Code session each. Every feature followed the same cycle: plan, tests first,
          small commits, a review gate (tests, typecheck, evals, own diff review and a fresh reviewer subagent), then a build log
          entry and a tag. This page is generated from the repo itself: the build log, the decision log, git history and every saved
          eval run.
        </p>
        <p className="workflow-stats">
          {done}/{data.features.length} features done · {data.commits.length} commits · {data.decisions.length} decisions ·{" "}
          {data.evalRuns.length} eval runs · generated {formatDate(data.generatedAt)} ·{" "}
          <ExternalLink href={data.repoUrl}>GitHub repo</ExternalLink>
        </p>
      </header>

      <EvalChart runs={data.evalRuns} />

      <h2>Features</h2>
      {preFeature.length > 0 && (
        <p className="muted">
          Before F1:{" "}
          {preFeature.map((commit) => (
            <span key={commit.hash}>
              <ExternalLink href={commitUrl(commit.hash)}>
                <code>{commit.hash.slice(0, 7)}</code>
              </ExternalLink>{" "}
              {commit.summary}
            </span>
          ))}
        </p>
      )}
      <div className="accordion">
        {data.features.map((feature) => (
          <FeatureItem key={feature.id} feature={feature} />
        ))}
      </div>
    </article>
  );
}
