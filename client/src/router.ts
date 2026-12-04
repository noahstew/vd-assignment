// A three-page router over window.location.pathname; no routing library (see docs/features.md F9).

export type PageRoute = "about" | "demo" | "workflow";
export type Route = PageRoute | "not_found";

const PATHS: Record<PageRoute, string> = { about: "/", demo: "/demo", workflow: "/workflow" };

export function pathForRoute(route: PageRoute): string {
  return PATHS[route];
}

export function routeFromPath(pathname: string): Route {
  const path = pathname.toLowerCase().replace(/\/+$/, "") || "/";
  const match = (Object.keys(PATHS) as PageRoute[]).find((route) => PATHS[route] === path);
  return match ?? "not_found";
}
