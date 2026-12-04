import type { MouseEvent, ReactNode } from "react";
import { pathForRoute, type PageRoute } from "./router";

export const REPO_URL = "https://github.com/noahstew/vd-assignment";

export type Navigate = (route: PageRoute) => void;

/** An in-app link: a plain left click navigates without reloading; modified clicks keep browser behaviour. */
export function PageLink({
  to,
  navigate,
  children,
  className,
  current,
}: {
  to: PageRoute;
  navigate: Navigate;
  children: ReactNode;
  className?: string;
  current?: boolean;
}) {
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  }
  return (
    <a href={pathForRoute(to)} onClick={onClick} className={className} aria-current={current ? "page" : undefined}>
      {children}
    </a>
  );
}

/** A link that leaves the site, opened in a new tab. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
