import type { WorkflowEvalRun } from "./workflowTypes.js";

export interface ChartBox {
  width: number;
  height: number;
  padTop: number;
  padRight: number;
  padBottom: number;
  padLeft: number;
}

export interface ChartLayout {
  points: { x: number; y: number; run: WorkflowEvalRun }[];
  /** x positions of the lines between runs of different features. */
  boundaries: number[];
  /** One label per consecutive run of the same feature, centred over its points. */
  segments: { feature: string; x: number }[];
}

/** Geometry for the eval score chart: pass rate (0-100%) per run, runs evenly spaced in time order. */
export function evalChartLayout(runs: WorkflowEvalRun[], box: ChartBox): ChartLayout {
  const left = box.padLeft;
  const right = box.width - box.padRight;
  const top = box.padTop;
  const bottom = box.height - box.padBottom;
  const xAt = (index: number) => (runs.length === 1 ? (left + right) / 2 : left + ((right - left) * index) / (runs.length - 1));

  const points = runs.map((run, index) => ({
    x: xAt(index),
    y: bottom - (bottom - top) * (run.total === 0 ? 0 : run.passed / run.total),
    run,
  }));

  const boundaries: number[] = [];
  const segments: ChartLayout["segments"] = [];
  let segmentStart = 0;
  points.forEach((point, index) => {
    const next = points[index + 1];
    if (next && next.run.feature === point.run.feature) return;
    const first = points[segmentStart]!;
    segments.push({ feature: point.run.feature ?? "?", x: (first.x + point.x) / 2 });
    if (next) boundaries.push((point.x + next.x) / 2);
    segmentStart = index + 1;
  });

  return { points, boundaries, segments };
}
