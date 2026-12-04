import { describe, expect, it } from "vitest";
import { evalChartLayout } from "../client/src/evalChart.js";

const box = { width: 200, height: 100, padTop: 10, padRight: 10, padBottom: 20, padLeft: 30 };
const run = (id: string, passed: number, total: number, feature: string | null) => ({ id, runAt: "", agent: "", passed, total, feature, cases: [] });

describe("evalChartLayout", () => {
  it("places 100% at the top of the plot and 0% at the bottom, spread evenly across", () => {
    const layout = evalChartLayout([run("a", 0, 10, "F2"), run("b", 5, 10, "F2"), run("c", 20, 20, "F3")], box);
    expect(layout.points.map((point) => [point.x, point.y])).toEqual([
      [30, 80],
      [110, 45],
      [190, 10],
    ]);
  });

  it("marks a boundary halfway between runs of different features, and labels each segment", () => {
    const layout = evalChartLayout([run("a", 0, 10, "F2"), run("b", 5, 10, "F2"), run("c", 20, 20, "F3")], box);
    expect(layout.boundaries).toEqual([150]);
    expect(layout.segments).toEqual([
      { feature: "F2", x: 70 },
      { feature: "F3", x: 190 },
    ]);
  });

  it("centres a single run", () => {
    const layout = evalChartLayout([run("a", 1, 2, "F2")], box);
    expect(layout.points[0]?.x).toBe(110);
    expect(layout.boundaries).toEqual([]);
  });

  it("handles no runs", () => {
    expect(evalChartLayout([], box)).toEqual({ points: [], boundaries: [], segments: [] });
  });
});
