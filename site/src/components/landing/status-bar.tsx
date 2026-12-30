"use client";

import { useEffect, useRef, useState } from "react";

import { STATUS_SECTIONS } from "../../lib/landing/content";
import { useReducedMotion } from "../../lib/landing/reduced-motion";
import { resolveActiveSection } from "../../lib/landing/room-math";

export function LandingStatusBar() {
  const [activeId, setActiveId] = useState(
    STATUS_SECTIONS[0]?.id ?? "fd-sec-hero",
  );
  const reducedMotion = useReducedMotion();
  const jumpLockUntilRef = useRef(0);
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const hasMountedRef = useRef(false);
  const scheduleSyncRef = useRef<() => void>(() => {});

  useEffect(() => {
    function syncStatusBar() {
      const focusY = Math.min(280, window.innerHeight * 0.36);
      const entries = STATUS_SECTIONS.flatMap((sec) => {
        const el = document.getElementById(sec.id);
        return el ? [{ id: sec.id, top: el.getBoundingClientRect().top }] : [];
      });
      if (entries.length > 0) {
        setActiveId(resolveActiveSection(entries, focusY));
      }
    }

    function scheduleSync() {
      if (performance.now() < jumpLockUntilRef.current) return;
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        syncStatusBar();
      });
    }

    scheduleSyncRef.current = scheduleSync;
    window.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", scheduleSync, { passive: true });
    scheduleSync();

    return () => {
      window.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      if (jumpTimerRef.current !== null) {
        clearTimeout(jumpTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    const activeTab = navRef.current?.querySelector<HTMLElement>(
      `[data-fd-jump="${activeId}"]`,
    );
    activeTab?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, [activeId, reducedMotion]);

  const activeSection =
    STATUS_SECTIONS.find((sec) => sec.id === activeId) ?? STATUS_SECTIONS[0];

  function handleJump(e: React.MouseEvent<HTMLAnchorElement>, id: string) {
    e.preventDefault();
    jumpLockUntilRef.current = performance.now() + 900;
    if (jumpTimerRef.current !== null) {
      clearTimeout(jumpTimerRef.current);
    }
    jumpTimerRef.current = setTimeout(() => {
      jumpTimerRef.current = null;
      scheduleSyncRef.current();
    }, 910);
    setActiveId(id);
    const el = document.getElementById(id);
    if (!el) return;
    const top = Math.max(
      0,
      el.getBoundingClientRect().top + window.scrollY - 56,
    );
    window.scrollTo({ top, behavior: reducedMotion ? "auto" : "smooth" });
  }

  return (
    <aside
      className="fd-statusbar"
      aria-label="Section status and quick navigation"
    >
      <div className="fd-status-left">
        <span className="fd-status-dot" aria-hidden="true">
          ●
        </span>
        <span id="fd-status-txt">{activeSection?.statusText}</span>
      </div>
      <nav ref={navRef} className="fd-st-tabs" aria-label="Page sections">
        {STATUS_SECTIONS.map((sec) => {
          const isActive = sec.id === activeId;
          return (
            <a
              key={sec.id}
              href={`#${sec.id}`}
              className={`fd-st-tab${isActive ? " is-active" : ""}`}
              data-fd-jump={sec.id}
              aria-current={isActive ? "location" : undefined}
              onClick={(e) => {
                handleJump(e, sec.id);
              }}
            >
              {sec.label}
            </a>
          );
        })}
      </nav>
    </aside>
  );
}
