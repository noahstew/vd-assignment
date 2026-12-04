import { describe, expect, it } from "vitest";
import { pathForRoute, routeFromPath } from "../client/src/router.js";

describe("routeFromPath", () => {
  it.each([
    ["/", "about"],
    ["", "about"],
    ["/demo", "demo"],
    ["/demo/", "demo"],
    ["/workflow", "workflow"],
    ["/Workflow", "workflow"],
    ["/workflow/", "workflow"],
    ["/nope", "not_found"],
    ["/demo/extra", "not_found"],
  ])("%s -> %s", (path, route) => {
    expect(routeFromPath(path)).toBe(route);
  });
});

describe("pathForRoute", () => {
  it("round-trips every page route", () => {
    for (const route of ["about", "demo", "workflow"] as const) {
      expect(routeFromPath(pathForRoute(route))).toBe(route);
    }
  });
});
