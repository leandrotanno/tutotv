import type { MouseEvent } from "react";
import { toHref, type Route } from "../lib/routes";

interface Props {
  route: Route;
  onNavigate: (path: "/" | "/grade") => void;
}

const LINKS: { path: "/" | "/grade"; label: string }[] = [
  { path: "/", label: "Ao vivo" },
  { path: "/grade", label: "Grade" },
];

export function MainNav({ route, onNavigate }: Props) {
  const click = (path: "/" | "/grade") => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };
  return (
    <nav aria-label="Navegação principal" className="mt-4">
      <ul className="flex gap-3">
        {LINKS.map(({ path, label }) => (
          <li key={path}>
            <a
              href={toHref(path)}
              onClick={click(path)}
              aria-current={route === path ? "page" : undefined}
              className="tv-nav-link"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
