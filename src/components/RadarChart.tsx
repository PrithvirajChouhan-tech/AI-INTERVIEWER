/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useMemo } from "react";

interface RadarChartProps {
  scores: {
    confidence: number;
    clarity: number;
    accuracy: number;
    tone: number;
    speed: number;
    posture?: number; // Optional dynamic 6th dimension!
  };
  size?: number;
}

export default function RadarChart({ scores, size = 320 }: RadarChartProps) {
  const metrics = useMemo(() => {
    const list = [
      { key: "confidence", label: "Confidence", color: "stroke-sky-500 fill-sky-500" },
      { key: "clarity", label: "Clarity", color: "stroke-teal-500 fill-teal-500" },
      { key: "accuracy", label: "Accuracy", color: "stroke-indigo-500 fill-indigo-500" },
      { key: "tone", label: "Tone", color: "stroke-purple-500 fill-purple-500" },
      { key: "speed", label: "Speed", color: "stroke-amber-500 fill-amber-500" },
    ];
    if (scores.posture !== undefined) {
      list.push({ key: "posture", label: "Body Gestures", color: "stroke-pink-500 fill-pink-500" });
    }
    return list;
  }, [scores.posture]);

  const padding = 55;
  const cx = size / 2;
  const cy = size / 2;
  const maxRadius = cx - padding;
  const numAxes = metrics.length;

  // Angles for the dynamic vertices: 360 / numAxes
  const angles = useMemo(() => {
    const result = [];
    for (let i = 0; i < numAxes; i++) {
      result.push(i * (2 * Math.PI) / numAxes - Math.PI / 2);
    }
    return result;
  }, [numAxes]);

  // Calculate coordinates for grid lines (polygons at levels 2, 4, 6, 8, 10)
  const gridLevels = [2, 4, 6, 8, 10];
  const grids = useMemo(() => {
    return gridLevels.map((level) => {
      const radius = (level / 10) * maxRadius;
      const points = angles.map((angle) => {
        const x = cx + radius * Math.cos(angle);
        const y = cy + radius * Math.sin(angle);
        return `${x},${y}`;
      });
      return {
        level,
        pointsPath: points.join(" "),
      };
    });
  }, [angles, maxRadius, cx, cy]);

  // Coordinates for the actual performance scores polygon
  const scorePolygon = useMemo(() => {
    const scoresArray = [
      scores.confidence || 0,
      scores.clarity || 0,
      scores.accuracy || 0,
      scores.tone || 0,
      scores.speed || 0,
    ];
    if (scores.posture !== undefined) {
      scoresArray.push(scores.posture);
    }

    const points = angles.map((angle, idx) => {
      // Limit to max score 10
      const score = Math.max(0, Math.min(10, scoresArray[idx]));
      const radius = (score / 10) * maxRadius;
      const x = cx + radius * Math.cos(angle);
      const y = cy + radius * Math.sin(angle);
      return { x, y, score };
    });

    const pathString = points.map(p => `${p.x},${p.y}`).join(" ");
    return {
      points,
      pathString,
    };
  }, [scores, angles, maxRadius, cx, cy]);

  // Labels positioning
  const labels = useMemo(() => {
    return metrics.map((metric, idx) => {
      const angle = angles[idx];
      // Push labels slightly outside the maximum radius
      const labelRadius = maxRadius + 18;
      const x = cx + labelRadius * Math.cos(angle);
      const y = cy + labelRadius * Math.sin(angle);

      // Label alignment adjustments based on angle
      let textAnchor = "middle";
      if (Math.cos(angle) > 0.1) textAnchor = "start";
      else if (Math.cos(angle) < -0.1) textAnchor = "end";

      let dy = "0.33em";
      if (Math.sin(angle) < -0.9) dy = "-0.2em"; // top label
      else if (Math.sin(angle) > 0.9) dy = "1em"; // bottom labels

      return {
        label: metric.label,
        key: metric.key,
        x,
        y,
        textAnchor,
        dy,
      };
    });
  }, [metrics, angles, maxRadius, cx, cy]);

  return (
    <div className="flex flex-col items-center justify-center p-4 bg-white rounded-2xl border border-neutral-100 shadow-sm" id="radar-component">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        {/* Definition for gradients */}
        <defs>
          <radialGradient id="radar-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.01" />
          </radialGradient>
          <linearGradient id="poly-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0284c7" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.3" />
          </linearGradient>
        </defs>

        {/* Ambient radial glow background */}
        <circle cx={cx} cy={cy} r={maxRadius} fill="url(#radar-glow)" />

        {/* Draw concentric polygons grids */}
        {grids.map((grid) => (
          <polygon
            key={`grid-${grid.level}`}
            points={grid.pointsPath}
            fill="none"
            className="stroke-neutral-200"
            strokeWidth={grid.level === 10 ? "1.5" : "1"}
            strokeDasharray={grid.level !== 10 ? "3 3" : undefined}
          />
        ))}

        {/* Draw axis lines from center to outer bounds */}
        {angles.map((angle, idx) => {
          const x = cx + maxRadius * Math.cos(angle);
          const y = cy + maxRadius * Math.sin(angle);
          return (
            <line
              key={`axis-${idx}`}
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              className="stroke-neutral-200"
              strokeWidth="1"
            />
          );
        })}

        {/* Draw performance shape */}
        {scorePolygon.pathString && (
          <polygon
            points={scorePolygon.pathString}
            fill="url(#poly-gradient)"
            className="stroke-sky-500"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        )}

        {/* Draw nodes on points of performance shape */}
        {scorePolygon.points.map((pt, idx) => (
          <g key={`pt-${idx}`}>
            <circle
              cx={pt.x}
              cy={pt.y}
              r="5.5"
              className="fill-sky-600 stroke-white"
              strokeWidth="1.5"
            />
            {/* Value indicator tooltip text */}
            <text
              x={pt.x}
              y={pt.y - 12}
              textAnchor="middle"
              className="font-mono text-[9px] font-bold fill-neutral-700 bg-white"
            >
              {pt.score}
            </text>
          </g>
        ))}

        {/* Draw outer metrics labels */}
        {labels.map((item) => (
          <text
            key={`lbl-${item.key}`}
            x={item.x}
            y={item.y}
            textAnchor={item.textAnchor}
            dy={item.dy}
            className="font-display text-[10px] font-semibold fill-neutral-600 font-sans"
          >
            {item.label}
          </text>
        ))}
      </svg>
      <div className="flex gap-4 mt-2 justify-center flex-wrap text-[10px] text-neutral-500 font-medium font-display px-2">
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-500"></span> Confidence</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-teal-500"></span> Clarity</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-indigo-500"></span> Accuracy</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-purple-500"></span> Tone</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500"></span> Speed</span>
        {scores.posture !== undefined && (
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-pink-500"></span> Gestures / Posture</span>
        )}
      </div>
    </div>
  );
}
