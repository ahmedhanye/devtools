"use client";

import Link from "next/link";
import { useTheme } from "next-themes";
import { useSearchContext } from "fumadocs-ui/contexts/search";
import { DOCS_URL, GITHUB_REPO_URL } from "../../lib/landing/content";
import { GithubIcon } from "../icons";

export interface LandingHeaderProps {
  readonly onOpenSearch?: () => void;
}

function useSafeSearchOpen(onOpenSearch?: () => void): () => void {
  const ctx = useSearchContext();
  if (onOpenSearch) {
    return onOpenSearch;
  }
  return () => {
    ctx.setOpenSearch(true);
  };
}

export function LandingHeader({ onOpenSearch }: LandingHeaderProps) {
  const openSearch = useSafeSearchOpen(onOpenSearch);
  const { resolvedTheme, setTheme } = useTheme();

  function handleToggleTheme() {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  }

  return (
    <nav className="fd-nav" aria-label="Primary navigation">
      <div className="fd-nav-inner">
        <div className="fd-nav-left">
          <a href="#fd-sec-hero" className="fd-brand">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <rect x="0" y="0" width="24" height="24" rx="3" fill="#eab308" />
              <rect x="0" y="0" width="24" height="21" rx="3" fill="#fde68a" />
              <path
                d="M6 7.5L10.5 10.8L6 14.2M12.5 14.2H18"
                stroke="#0a0a0a"
                strokeWidth="2.2"
                strokeLinecap="square"
              />
            </svg>
            <span>devtools</span>
          </a>
          <div className="fd-nav-links">
            <Link href={DOCS_URL}>Docs</Link>
          </div>
        </div>

        <div className="fd-nav-right">
          <button
            type="button"
            className="fd-search-pill"
            data-action="search"
            aria-label="Open documentation search"
            onClick={openSearch}
          >
            <span>Search</span>
            <span className="mono">Ctrl K</span>
          </button>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="fd-gh-icon-btn"
            aria-label="GitHub repository"
          >
            <GithubIcon className="size-4" />
          </a>
          <button
            id="fd-theme-toggle"
            type="button"
            className="fd-gh-icon-btn"
            aria-label="Toggle color theme"
            title="Toggle light/dark theme"
            onClick={handleToggleTheme}
          >
            <svg
              className="ico-sun"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2" />
              <path d="M12 20v2" />
              <path d="m4.93 4.93 1.41 1.41" />
              <path d="m17.66 17.66 1.41 1.41" />
              <path d="M2 12h2" />
              <path d="M20 12h2" />
              <path d="m6.34 17.66-1.41 1.41" />
              <path d="m19.07 4.93-1.41 1.41" />
            </svg>
            <svg
              className="ico-moon"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
          </button>
        </div>
      </div>
    </nav>
  );
}
