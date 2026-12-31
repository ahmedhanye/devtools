"use client";

import { useTheme } from "next-themes";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  AGENT_LOOP_STEPS,
  type AgentLoopStep,
} from "../../lib/landing/content";
import { useReducedMotion } from "../../lib/landing/reduced-motion";
import {
  computeConnectorGeometry,
  type ConnectorGeometry,
} from "../../lib/landing/room-math";

export interface AgentLoopSectionProps {
  readonly autoIntervalMs?: number;
}

function AgentLoopConnectorSvg({
  connector,
  lineCol,
  socketFill,
  pathRef,
  dotRef,
}: {
  readonly connector: ConnectorGeometry | null;
  readonly lineCol: string;
  readonly socketFill: string;
  readonly pathRef: RefObject<SVGPathElement | null>;
  readonly dotRef: RefObject<SVGCircleElement | null>;
}) {
  return (
    <svg
      className="fa-svg-overlay"
      id="tb-svg"
      aria-hidden="true"
      viewBox={connector?.viewBox}
    >
      {connector ? (
        <>
          <path
            ref={pathRef}
            id="tb-svg-active"
            d={connector.pathD}
            stroke={lineCol}
            strokeWidth="1.8"
            fill="none"
          />
          <rect
            x={connector.sx - 3}
            y={connector.sy - 3}
            width="6"
            height="6"
            fill={socketFill}
            stroke={lineCol}
            strokeWidth="1.2"
          />
          <rect
            x={connector.tx - 4}
            y={connector.ty - 5}
            width="8"
            height="10"
            fill={socketFill}
            stroke={lineCol}
            strokeWidth="1.4"
          />
          <circle
            ref={dotRef}
            id="tb-svg-dot"
            r="3.5"
            fill={lineCol}
            cx={connector.sx}
            cy={connector.sy}
          />
        </>
      ) : null}
    </svg>
  );
}

function AgentLoopTelemetryWindow({
  step,
  previewWinRef,
}: {
  readonly step: AgentLoopStep;
  readonly previewWinRef: RefObject<HTMLDivElement | null>;
}) {
  const cells = [
    { key: "Performance", val: step.perf, cls: step.perfCls, id: "tb-m-perf" },
    { key: "LCP", val: step.lcp, cls: step.lcpCls, id: "tb-m-lcp" },
    { key: "CLS", val: step.cls, cls: step.clsCls, id: "tb-m-cls" },
    {
      key: "Issues / Gate",
      val: step.gate,
      cls: step.gateCls,
      id: "tb-m-gate",
    },
  ];

  return (
    <div className="fa-right">
      <div className="fd-win" id="tb-preview-win" ref={previewWinRef}>
        <div className="fd-win-bar">
          <span className="fd-win-sq" />
          <span className="fd-win-title" id="tb-preview-title">
            {step.title}
          </span>
          <span className="fd-win-sq" />
        </div>
        <div className="tb-telem">
          {cells.map((cell) => (
            <div key={cell.id} className="tb-cell">
              <div className="tb-cell-k">{cell.key}</div>
              <div className={`tb-cell-v ${cell.cls}`} id={cell.id}>
                {cell.val}
              </div>
            </div>
          ))}
        </div>
        <pre className="tb-body" id="tb-preview-body">
          {step.lines.map((line) => (
            <span key={line.id} className={`t-line ${line.c}`}>
              {line.t || " "}
            </span>
          ))}
        </pre>
      </div>
    </div>
  );
}

function AgentLoopRail({
  activeIdx,
  autoAdvance,
  onToggleAuto,
  onSelectStep,
  stepRefs,
}: {
  readonly activeIdx: number;
  readonly autoAdvance: boolean;
  readonly onToggleAuto: () => void;
  readonly onSelectStep: (idx: number) => void;
  readonly stepRefs: RefObject<Array<HTMLButtonElement | null>>;
}) {
  return (
    <div className="tb-left">
      <div className="fc-source-box">
        <div>
          <div className="t-yellow" style={{ fontWeight: 700 }}>
            agent fix loop
          </div>
          <div className="t-dim" style={{ fontSize: "12px" }}>
            a41c902b → c7a03058
          </div>
        </div>
        <button
          type="button"
          className="replay-btn"
          id="tb-auto-btn"
          aria-pressed={autoAdvance}
          onClick={onToggleAuto}
        >
          {`auto: ${autoAdvance ? "ON" : "OFF"}`}
        </button>
      </div>

      <div className="tb-rail" id="tb-rail">
        {AGENT_LOOP_STEPS.map((item, idx) => {
          const active = idx === activeIdx;
          const statusCls =
            item.statusKind === "fail"
              ? " is-fail"
              : item.statusKind === "pass"
                ? " is-pass"
                : "";
          return (
            <button
              key={item.num}
              ref={(el) => {
                stepRefs.current[idx] = el;
              }}
              type="button"
              className={`tb-step${statusCls}${active ? " is-active" : ""}`}
              data-tb-idx={idx}
              aria-pressed={active}
              onClick={() => {
                onSelectStep(idx);
              }}
            >
              <span className="tb-dot">{item.num}</span>
              <span className="tb-step-main">
                <span className="tb-step-title">{item.label}</span>
                <span className="tb-step-sub">{item.sub}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function advanceDotOnPath(
  pathEl: SVGPathElement | null,
  dotEl: SVGCircleElement | null,
  dotT: number,
): void {
  if (!pathEl || !dotEl || typeof pathEl.getTotalLength !== "function") return;
  const len = pathEl.getTotalLength();
  if (len <= 0) return;
  const pt = pathEl.getPointAtLength(dotT * len);
  dotEl.setAttribute("cx", String(pt.x));
  dotEl.setAttribute("cy", String(pt.y));
}

function useConnectorMeasure(
  activeIdx: number,
  gridRef: RefObject<HTMLDivElement | null>,
  previewWinRef: RefObject<HTMLDivElement | null>,
  stepRefs: RefObject<Array<HTMLButtonElement | null>>,
): ConnectorGeometry | null {
  const [connector, setConnector] = useState<ConnectorGeometry | null>(null);

  const measureConnector = useCallback(() => {
    if (typeof window === "undefined" || window.innerWidth <= 980) {
      setConnector(null);
      return;
    }
    const grid = gridRef.current;
    const target = previewWinRef.current;
    const activeBtn = stepRefs.current[activeIdx];
    if (grid && target && activeBtn) {
      setConnector(
        computeConnectorGeometry(
          grid.getBoundingClientRect(),
          activeBtn.getBoundingClientRect(),
          target.getBoundingClientRect(),
        ),
      );
    }
  }, [activeIdx, gridRef, previewWinRef, stepRefs]);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      measureConnector();
    });
    const grid = gridRef.current;
    const observer =
      typeof ResizeObserver !== "undefined" && grid
        ? new ResizeObserver(() => {
            measureConnector();
          })
        : null;
    if (observer && grid) observer.observe(grid);
    window.addEventListener("resize", measureConnector);
    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", measureConnector);
    };
  }, [gridRef, measureConnector]);

  return connector;
}

function useConnectorDotAnimation(
  reducedMotion: boolean,
  gridRef: RefObject<HTMLDivElement | null>,
  pathRef: RefObject<SVGPathElement | null>,
  dotRef: RefObject<SVGCircleElement | null>,
): void {
  useEffect(() => {
    if (reducedMotion) return undefined;
    let dotT = 0;
    let rafId: number | null = null;
    const hasIo = typeof IntersectionObserver !== "undefined";
    let isVisible = !hasIo;

    function tick() {
      dotT = (dotT + 0.022) % 1;
      advanceDotOnPath(pathRef.current, dotRef.current, dotT);
      rafId = requestAnimationFrame(tick);
    }

    const grid = gridRef.current;
    const observer =
      hasIo && grid
        ? new IntersectionObserver(
            (entries) => {
              isVisible = entries.some((e) => e.isIntersecting);
              if (isVisible && rafId === null) {
                rafId = requestAnimationFrame(tick);
              } else if (!isVisible && rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
              }
            },
            { threshold: 0.02 },
          )
        : null;

    if (observer && grid) {
      observer.observe(grid);
    } else {
      isVisible = true;
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      observer?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [dotRef, gridRef, pathRef, reducedMotion]);
}

function useAgentAutoAdvance(
  autoAdvance: boolean,
  autoIntervalMs: number,
  reducedMotion: boolean,
  setActiveIdx: React.Dispatch<React.SetStateAction<number>>,
) {
  useEffect(() => {
    if (!autoAdvance || reducedMotion) return undefined;
    const intervalId = setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % AGENT_LOOP_STEPS.length);
    }, autoIntervalMs);
    return () => {
      clearInterval(intervalId);
    };
  }, [autoAdvance, autoIntervalMs, reducedMotion, setActiveIdx]);
}

interface AgentLoopStageProps {
  readonly activeIdx: number;
  readonly autoAdvance: boolean;
  readonly isLight: boolean;
  readonly connector: ConnectorGeometry | null;
  readonly gridRef: RefObject<HTMLDivElement | null>;
  readonly previewWinRef: RefObject<HTMLDivElement | null>;
  readonly stepRefs: RefObject<Array<HTMLButtonElement | null>>;
  readonly pathRef: RefObject<SVGPathElement | null>;
  readonly dotRef: RefObject<SVGCircleElement | null>;
  readonly onToggleAuto: () => void;
  readonly onSelectStep: (idx: number) => void;
}

function AgentLoopStage(props: AgentLoopStageProps) {
  const step = AGENT_LOOP_STEPS[props.activeIdx] ?? AGENT_LOOP_STEPS[0];
  return (
    <div className="tb-grid" id="tb-grid" ref={props.gridRef}>
      <AgentLoopConnectorSvg
        connector={props.connector}
        lineCol={props.isLight ? "#8f5b10" : "#e2b86b"}
        socketFill={props.isLight ? "#faf8f4" : "#0c0b0a"}
        pathRef={props.pathRef}
        dotRef={props.dotRef}
      />
      <AgentLoopRail
        activeIdx={props.activeIdx}
        autoAdvance={props.autoAdvance}
        onToggleAuto={props.onToggleAuto}
        onSelectStep={props.onSelectStep}
        stepRefs={props.stepRefs}
      />
      {step ? (
        <AgentLoopTelemetryWindow
          step={step}
          previewWinRef={props.previewWinRef}
        />
      ) : null}
    </div>
  );
}

export function AgentLoopSection({
  autoIntervalMs = 3200,
}: AgentLoopSectionProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const reducedMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();

  const gridRef = useRef<HTMLDivElement | null>(null);
  const previewWinRef = useRef<HTMLDivElement | null>(null);
  const stepRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pathRef = useRef<SVGPathElement | null>(null);
  const dotRef = useRef<SVGCircleElement | null>(null);

  const connector = useConnectorMeasure(
    activeIdx,
    gridRef,
    previewWinRef,
    stepRefs,
  );
  useConnectorDotAnimation(reducedMotion, gridRef, pathRef, dotRef);
  useAgentAutoAdvance(autoAdvance, autoIntervalMs, reducedMotion, setActiveIdx);

  return (
    <section
      className="fd-sec"
      id="sec-agent-loop"
      data-fd-status="Agents · Measure, patch, re-audit, and verify every fix"
    >
      <div className="sec-badge">
        <span className="sec-badge-dot" />
        <span>Built for coding agents.</span>
      </div>
      <h2 className="sec-h2" style={{ marginBottom: "34px" }}>
        Give your agent <span className="or">real numbers</span>,
        <br />
        let it <span className="or">fix and verify</span>.
      </h2>

      <AgentLoopStage
        activeIdx={activeIdx}
        autoAdvance={autoAdvance}
        isLight={resolvedTheme === "light"}
        connector={connector}
        gridRef={gridRef}
        previewWinRef={previewWinRef}
        stepRefs={stepRefs}
        pathRef={pathRef}
        dotRef={dotRef}
        onToggleAuto={() => {
          setAutoAdvance((prev) => !prev);
        }}
        onSelectStep={(idx) => {
          setAutoAdvance(false);
          setActiveIdx(idx);
        }}
      />
    </section>
  );
}
