"use client";

import { useEffect, useRef, useState } from "react";

import {
  AUDIT_META,
  AUDIT_OUTPUTS,
  AUDIT_PROGRESS,
  AUDIT_STAGES,
  type AuditMode,
} from "../../lib/landing/content";

const TABS: readonly { readonly mode: AuditMode; readonly label: string }[] = [
  { mode: "human", label: "human" },
  { mode: "agent", label: "--agent" },
  { mode: "json", label: "--json" },
];

export interface CliAuditSectionProps {
  readonly charDelayMs?: number;
  readonly progressDelayMs?: number;
  readonly stdoutDelayMs?: number;
}

function clearTimerList(timers: ReturnType<typeof setTimeout>[]) {
  for (const id of timers) {
    clearTimeout(id);
  }
  timers.splice(0, timers.length);
}

export function CliAuditSection({
  charDelayMs = 18,
  progressDelayMs = 85,
  stdoutDelayMs = 30,
}: CliAuditSectionProps) {
  const [mode, setMode] = useState<AuditMode>("human");
  const [typedCmdLen, setTypedCmdLen] = useState<number>(Infinity);
  const [progressCount, setProgressCount] = useState<number>(
    AUDIT_PROGRESS.length,
  );
  const [outputCount, setOutputCount] = useState<number>(
    AUDIT_OUTPUTS.human.length,
  );
  const [isTyping, setIsTyping] = useState(false);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const bodyRef = useRef<HTMLPreElement | null>(null);

  const flag = mode === "human" ? "" : ` --${mode}`;
  const cmd = `devtools lighthouse http://127.0.0.1:4000/${flag} --fail-under perf:90,lcp:2500`;
  const outputs = AUDIT_OUTPUTS[mode];

  function clearAllTimers() {
    clearTimerList(timersRef.current);
  }

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      clearTimerList(timers);
    };
  }, []);

  function selectMode(nextMode: AuditMode) {
    clearAllTimers();
    setMode(nextMode);
    setTypedCmdLen(Infinity);
    setProgressCount(AUDIT_PROGRESS.length);
    setOutputCount(AUDIT_OUTPUTS[nextMode].length);
    setIsTyping(false);
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }

  function replayTyping() {
    clearAllTimers();
    const reduced =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false;
    if (reduced) {
      selectMode(mode);
      return;
    }

    const activeOutputs = AUDIT_OUTPUTS[mode];
    const activeCmd = `devtools lighthouse http://127.0.0.1:4000/${mode === "human" ? "" : ` --${mode}`} --fail-under perf:90,lcp:2500`;
    setIsTyping(true);
    setTypedCmdLen(0);
    setProgressCount(0);
    setOutputCount(0);

    let charIdx = 0;
    function stepCmd() {
      charIdx += 3;
      setTypedCmdLen(charIdx);
      if (charIdx < activeCmd.length) {
        timersRef.current.push(setTimeout(stepCmd, charDelayMs));
      } else {
        setIsTyping(false);
        stepProgress(0);
      }
    }

    function stepProgress(pIdx: number) {
      if (pIdx >= AUDIT_PROGRESS.length) {
        stepStdout(0);
        return;
      }
      setProgressCount(pIdx + 1);
      timersRef.current.push(
        setTimeout(() => {
          stepProgress(pIdx + 1);
        }, progressDelayMs),
      );
    }

    function stepStdout(oIdx: number) {
      if (oIdx >= activeOutputs.length) {
        return;
      }
      setOutputCount(oIdx + 1);
      timersRef.current.push(
        setTimeout(() => {
          stepStdout(oIdx + 1);
        }, stdoutDelayMs),
      );
    }

    stepCmd();
  }

  const allDone = progressCount >= AUDIT_PROGRESS.length;
  const currentStage =
    progressCount > 0 ? (AUDIT_PROGRESS[progressCount - 1]?.stage ?? 0) : 0;

  return (
    <section
      className="fd-sec"
      id="fd-sec-audit"
      data-fd-status="CLI · Human tables, compact agent Markdown, and JSON output"
    >
      <ul className="fd-bullets">
        <li>
          Real Lighthouse audits in your terminal, with zero external SaaS
          dependencies.
        </li>
        <li>
          Switch cleanly between human tables, ~500-token <code>--agent</code>{" "}
          Markdown, and JSON.
        </li>
        <li>
          Every run persists to local history for instant pairwise diffing.
        </li>
      </ul>

      <div className="qa-grid">
        <div className="qa-term">
          <div className="qa-term-top">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                flexWrap: "wrap",
              }}
            >
              <span className="mono qa-term-title">devtools (my-app)</span>
              <div>
                {TABS.map((tab) => {
                  const active = mode === tab.mode;
                  return (
                    <button
                      key={tab.mode}
                      type="button"
                      className={`z-pl${active ? " is-active" : ""}`}
                      data-qa-tab={tab.mode}
                      aria-pressed={active}
                      onClick={() => {
                        selectMode(tab.mode);
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="button"
              className="replay-btn"
              id="qa-replay"
              onClick={replayTyping}
            >
              [ replay ]
            </button>
          </div>

          <pre className="term-body-420" id="qa-body" ref={bodyRef}>
            <span className="t-line">
              <span className="t-green">~/my-app $</span>{" "}
              <span className="t-white">{cmd.slice(0, typedCmdLen)}</span>
              {isTyping ? <span className="cursor-block" /> : null}
            </span>
            {AUDIT_PROGRESS.slice(0, progressCount).map((p) => (
              <span key={p.text} className="t-line t-dim">
                {p.text}
              </span>
            ))}
            {allDone ? <span className="t-line"> </span> : null}
            {outputs.slice(0, outputCount).map((o) => (
              <span key={o.id} className={`t-line ${o.c}`}>
                {o.t || " "}
              </span>
            ))}
          </pre>

          <div className="qa-term-bot">
            <span id="qa-meta">{AUDIT_META[mode]}</span>
            <span
              className="z-pl is-green"
              style={{ fontSize: "12px", padding: "2px 10px" }}
            >
              exit 0
            </span>
          </div>
        </div>

        <div className="fd-win">
          <div className="fd-win-bar">
            <span className="fd-win-sq" />
            <span className="fd-win-title">
              devtools lighthouse &lt;url&gt;
            </span>
            <span className="fd-win-sq" />
          </div>
          <div className="fd-pipe-wrap" id="qa-pipe">
            {AUDIT_STAGES.map((st, idx) => {
              const isLit = !allDone && st.stage === currentStage;
              const isDone = allDone || st.stage < currentStage;
              return (
                <div key={st.name}>
                  <div
                    className={`fd-pipe-node${isLit ? " is-lit" : ""}${isDone ? " is-done" : ""}`}
                    data-stage={st.stage}
                  >
                    <span>{st.name}</span>
                    <span>{st.detail}</span>
                  </div>
                  {idx < AUDIT_STAGES.length - 1 ? (
                    <div className="fd-pipe-conn" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
