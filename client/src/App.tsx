import { Suspense, lazy, useEffect } from "react";
import { HEALTH_URL } from "./api";
import { About } from "./About";
import { Demo } from "./Demo";
import { PageLink } from "./links";
import type { PageRoute, Route } from "./router";
import { useRoute } from "./useRoute";
import { useServerStatus } from "./useServerStatus";

// workflow.json is ~200 kB, so the Workflow page loads as its own chunk.
const Workflow = lazy(() => import("./Workflow").then((module) => ({ default: module.Workflow })));

const TABS: { route: PageRoute; label: string }[] = [
  { route: "about", label: "About" },
  { route: "demo", label: "Demo" },
  { route: "workflow", label: "Workflow" },
];

const TITLES: Record<Route, string> = {
  about: "Trade-in Agent · About",
  demo: "Trade-in Agent · Demo",
  workflow: "Trade-in Agent · Workflow",
  not_found: "Trade-in Agent · Not found",
};

export function App() {
  const { route, navigate } = useRoute();
  // Started on every page so the free-tier API is awake by the time the visitor opens Demo.
  const server = useServerStatus(HEALTH_URL);

  useEffect(() => {
    document.title = TITLES[route];
  }, [route]);

  return (
    <div className="site">
      <nav className="navbar" aria-label="Main">
        <div className="navbar-inner">
          <PageLink to="about" navigate={navigate} className="brand">
            Trade-in Agent <span className="brand-sub">case study</span>
          </PageLink>
          <ul className="tabs">
            {TABS.map((tab) => (
              <li key={tab.route}>
                <PageLink to={tab.route} navigate={navigate} className="tab" current={route === tab.route}>
                  {tab.label}
                </PageLink>
              </li>
            ))}
          </ul>
          <span className={`server-pill ${server.phase === "waiting" ? "server-pill-waiting" : "server-pill-ready"}`}>
            {server.phase === "waiting" ? "Demo server waking up…" : "Demo server ready"}
          </span>
        </div>
      </nav>

      {/* The chat stays mounted on other tabs so switching away doesn't lose the conversation. */}
      <div hidden={route !== "demo"} className="page page-demo">
        <Demo server={server} visible={route === "demo"} />
      </div>

      {route === "about" && (
        <main className="page">
          <About navigate={navigate} />
        </main>
      )}

      {route === "workflow" && (
        <main className="page">
          <Suspense fallback={<p className="muted">Loading the build history…</p>}>
            <Workflow />
          </Suspense>
        </main>
      )}

      {route === "not_found" && (
        <main className="page">
          <h1>Page not found</h1>
          <p>
            There's nothing at this address. <PageLink to="about" navigate={navigate}>Go to the About page</PageLink>.
          </p>
        </main>
      )}
    </div>
  );
}
