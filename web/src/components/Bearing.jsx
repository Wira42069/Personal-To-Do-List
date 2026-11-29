import { useLayoutEffect, useRef, useState } from "react";
import { starPath } from "./ui.jsx";
import { fmtMin, visionOf } from "../lib.js";

/**
 * The day's bearing: a line from morning to your North Star. Each finished task drops a mark
 * in the colour of the desire it served, and the vessel moves toward the star.
 */
export default function Bearing({ tasks, goals, focusMin }) {
  const ref = useRef(null);
  const [w, setW] = useState(640);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([entry]) => setW(Math.max(200, entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const y = 20;
  const x0 = 6;
  const x1 = w - 30;
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === "done").sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
  const p = total ? done.length / total : 0;
  const plannedMin = tasks.reduce((a, t) => a + (t.estimateMin || 0), 0);
  const ticks = [];
  for (let i = 1; i < 8; i++) {
    const x = x0 + ((x1 - x0) * i) / 8;
    ticks.push(<line key={i} className="tick" x1={x} x2={x} y1={y - (i % 2 ? 3 : 5)} y2={y + (i % 2 ? 3 : 5)} />);
  }
  const label = total ? `${done.length} of ${total} done` : "Nothing planned yet";

  return (
    <div className="bearing" ref={ref}>
      <svg height="40" role="img" aria-label={`${label}. The line runs from the start of your day to your North Star.`}>
        <line className="base" x1={x0} y1={y} x2={x1} y2={y} />
        {ticks}
        <rect
          className="wake"
          x={x0}
          y={y - 1}
          width={x1 - x0}
          height="2"
          rx="1"
          style={{ transformBox: "fill-box", transformOrigin: "left center", transform: `scaleX(${p})`, transition: "transform .6s ease", fill: "var(--deep)" }}
        />
        {done.map((t, i) => {
          const v = visionOf(goals, t.goalId);
          return (
            <circle key={t.id} className="mark" cx={x0 + ((x1 - x0) * (i + 1)) / total} cy={y} r="4.5" style={{ fill: v?.color || "var(--faint)" }}>
              <title>{`${t.title}${v ? `, toward ${v.title}` : ""}`}</title>
            </circle>
          );
        })}
        <g className="vessel" style={{ transform: `translate(${x0 + (x1 - x0) * p}px, ${y}px)` }}>
          <path d="M-8,-6 L6,0 L-8,6 L-4.5,0 Z" />
        </g>
        <g transform={`translate(${w - 13}, ${y})`}>
          <circle className="star-halo" r="12" />
          <path className="star" d={starPath(9)} />
        </g>
      </svg>
      <div className="bearing-caption">
        <span>
          {label}
          {focusMin ? `, ${fmtMin(focusMin)} of focus` : ""}
        </span>
        <span>{plannedMin ? `${fmtMin(plannedMin)} planned` : ""}</span>
      </div>
    </div>
  );
}
