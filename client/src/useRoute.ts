import { useCallback, useEffect, useState } from "react";
import { pathForRoute, routeFromPath, type PageRoute, type Route } from "./router";

/** The current page, kept in sync with back/forward; navigate() pushes a history entry. */
export function useRoute(): { route: Route; navigate: (route: PageRoute) => void } {
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => setRoute(routeFromPath(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((next: PageRoute) => {
    const path = pathForRoute(next);
    // Compare routes, not paths, so /demo/ -> Demo doesn't push a duplicate entry.
    if (routeFromPath(window.location.pathname) !== next) window.history.pushState(null, "", path);
    setRoute(next);
    window.scrollTo(0, 0);
  }, []);

  return { route, navigate };
}
