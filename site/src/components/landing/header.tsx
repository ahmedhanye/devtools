"use client";

import { useSearchContext } from "fumadocs-ui/contexts/search";
import { useTheme } from "next-themes";
import Link from "next/link";
import { flushSync } from "react-dom";

import { DOCS_URL, GITHUB_REPO_URL } from "../../lib/landing/content";
import { DevToolsBrandMark } from "../brand-mark";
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

function StrokeIcon({
  size,
  className,
  children,
}: {
  readonly size: number;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function LandingHeader({ onOpenSearch }: LandingHeaderProps) {
  const openSearch = useSafeSearchOpen(onOpenSearch);
  const { resolvedTheme, setTheme } = useTheme();

  function handleToggleTheme() {
    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
    if (
      typeof document !== "undefined" &&
      typeof document.startViewTransition === "function"
    ) {
      document.startViewTransition(() => {
        flushSync(() => {
          setTheme(nextTheme);
        });
      });
    } else {
      setTheme(nextTheme);
    }
  }

  return (
    <nav className="fd-nav" aria-label="Primary navigation">
      <div className="fd-nav-inner">
        <div className="fd-nav-left">
          <a href="#fd-sec-hero" className="fd-brand">
            <DevToolsBrandMark />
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
            onClick={openSearch}
          >
            <StrokeIcon size={15} className="fd-search-ico">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </StrokeIcon>
            <span className="fd-search-label" aria-hidden="true">
              Search
            </span>
            <span className="sr-only">Search documentation</span>
            <span className="mono" aria-hidden="true">
              Ctrl K
            </span>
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
            <StrokeIcon size={16} className="ico-sun">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2" />
              <path d="M12 20v2" />
              <path d="m4.93 4.93 1.41 1.41" />
              <path d="m17.66 17.66 1.41 1.41" />
              <path d="M2 12h2" />
              <path d="M20 12h2" />
              <path d="m6.34 17.66-1.41 1.41" />
              <path d="m19.07 4.93-1.41 1.41" />
            </StrokeIcon>
            <StrokeIcon size={16} className="ico-moon">
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </StrokeIcon>
          </button>
        </div>
      </div>
    </nav>
  );
}
