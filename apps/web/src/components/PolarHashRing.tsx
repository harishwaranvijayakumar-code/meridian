"use client";

import type {
  PolarLookupProbe,
  RingArcSegment,
  ShardLoadMetric,
  ShardNode,
} from "@/types/telemetry";

interface PolarHashRingProps {
  nodes: ShardNode[];
  arcs: RingArcSegment[];
  probes: PolarLookupProbe[];
  perShard: ShardLoadMetric[];
  skewRatio: number;
  boundedEnabled: boolean;
  compact?: boolean;
}

function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number
): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: Number((cx + radius * Math.cos(rad)).toFixed(2)),
    y: Number((cy + radius * Math.sin(rad)).toFixed(2)),
  };
}

function describeArc(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number
): string {
  const sweep =
    endAngle >= startAngle ? endAngle - startAngle : 360 - startAngle + endAngle;
  if (sweep <= 0.08) return "";

  const start = polarToCartesian(cx, cy, radius, startAngle);
  const end = polarToCartesian(cx, cy, radius, endAngle);
  const largeArc = sweep > 180 ? 1 : 0;

  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

function findClosestClockwiseTargetAngle(
  arcs: RingArcSegment[],
  fromAngle: number,
  targetNodeId: string
): number {
  let bestAngle = (fromAngle + 28) % 360;
  let minDelta = 361;

  for (const arc of arcs) {
    if (arc.nodeId !== targetNodeId) continue;
    const mid =
      arc.endAngle >= arc.startAngle
        ? (arc.startAngle + arc.endAngle) / 2
        : (arc.startAngle + (arc.endAngle + 360)) / 2;
    const normMid = mid % 360;
    const delta = (normMid - fromAngle + 360) % 360;
    if (delta > 1 && delta < minDelta) {
      minDelta = delta;
      bestAngle = normMid;
    }
  }

  return bestAngle;
}

export function PolarHashRing({
  nodes,
  arcs,
  probes,
  perShard,
  skewRatio,
  boundedEnabled,
  compact = false,
}: PolarHashRingProps) {
  const cx = 230;
  const cy = 230;
  const ringRadius = 158;
  const spilloverRadius = 176;

  // Fallback synthetic arcs if SSE hasn't delivered full arc segments yet
  const effectiveArcs: RingArcSegment[] =
    arcs.length > 0
      ? arcs
      : Array.from({ length: 24 }, (_, idx) => {
          const node = nodes[idx % Math.max(1, nodes.length)];
          return {
            nodeId: node?.id ?? "shard-atlas",
            color: node?.color ?? "#10B981",
            startAngle: idx * 15,
            endAngle: (idx + 1) * 15,
            vnodeIndex: idx,
          };
        });

  const visibleProbes = probes.slice(0, compact ? 6 : 12);
  const latestProbe = visibleProbes[0];

  const degreeTicks = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

  return (
    <div className="relative flex flex-col items-center justify-center">
      <svg
        viewBox="0 0 460 460"
        className={compact ? "h-[330px] w-[330px]" : "h-[410px] w-[410px] max-w-full"}
        role="img"
        aria-label="360-Degree Consistent Hashing Polar Ring"
      >
        <defs>
          <radialGradient id="sonarCoreGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#00E5A8" stopOpacity="0.22" />
            <stop offset="70%" stopColor="#38BDF8" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#060D14" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Ambient Sonar Field */}
        <circle cx={cx} cy={cy} r={195} fill="url(#sonarCoreGlow)" />

        {/* Concentric Bathymetric Range Circles */}
        {[55, 108, ringRadius, 194].map((r) => (
          <circle
            key={r}
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="rgba(56, 189, 248, 0.14)"
            strokeWidth={r === ringRadius ? "1.2" : "0.8"}
            strokeDasharray={r === 194 ? "2 4" : undefined}
          />
        ))}

        {/* Crosshair Axis Lines */}
        <line
          x1={cx}
          y1={cy - 196}
          x2={cx}
          y2={cy + 196}
          stroke="rgba(56, 189, 248, 0.12)"
          strokeWidth="0.8"
        />
        <line
          x1={cx - 196}
          y1={cy}
          x2={cx + 196}
          y2={cy}
          stroke="rgba(56, 189, 248, 0.12)"
          strokeWidth="0.8"
        />

        {/* 360° Compass Degree Markings */}
        {degreeTicks.map((deg) => {
          const inner = polarToCartesian(cx, cy, 194, deg);
          const outer = polarToCartesian(cx, cy, 202, deg);
          const labelPos = polarToCartesian(cx, cy, 215, deg);
          return (
            <g key={deg}>
              <line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke="rgba(148, 179, 204, 0.45)"
                strokeWidth="1"
              />
              <text
                x={labelPos.x}
                y={labelPos.y + 3}
                textAnchor="middle"
                className="fill-[#7C96AB] font-mono-coord text-[9px]"
              >
                {String(deg).padStart(3, "0")}°
              </text>
            </g>
          );
        })}

        {/* Segmented Virtual Node Perimeter Arcs */}
        {effectiveArcs.map((seg, idx) => {
          const path = describeArc(
            cx,
            cy,
            ringRadius,
            seg.startAngle,
            seg.endAngle
          );
          if (!path) return null;

          const loadStat = perShard.find((s) => s.nodeId === seg.nodeId);
          const isHotShard = (loadStat?.activeLoad ?? 0) >= 4;

          return (
            <path
              key={`${seg.nodeId}-${seg.vnodeIndex}-${idx}`}
              d={path}
              fill="none"
              stroke={isHotShard ? "#FF5A5F" : seg.color}
              strokeWidth={isHotShard ? "11" : "8"}
              strokeOpacity={isHotShard ? 0.95 : 0.82}
            />
          );
        })}

        {/* Radial Key Lookup Beams & Clockwise Bounded-Load Spillover Ricochets */}
        {visibleProbes.map((probe, idx) => {
          const isNewest = idx === 0;
          const opacity = Math.max(0.18, 1 - idx * 0.11);
          const impact = polarToCartesian(
            cx,
            cy,
            ringRadius - 5,
            probe.keyAngleDeg
          );

          const beamColor = probe.spilledOver
            ? "#FF5A5F"
            : probe.isHotKey
            ? "#FBBF24"
            : "#38BDF8";

          let spilloverPath = "";
          let spillTargetPt: { x: number; y: number } | null = null;

          if (probe.spilledOver) {
            const destAngle = findClosestClockwiseTargetAngle(
              effectiveArcs,
              probe.keyAngleDeg,
              probe.targetNodeId
            );
            spilloverPath = describeArc(
              cx,
              cy,
              spilloverRadius,
              probe.keyAngleDeg,
              destAngle
            );
            spillTargetPt = polarToCartesian(
              cx,
              cy,
              ringRadius,
              destAngle
            );
          }

          return (
            <g key={probe.id} opacity={opacity}>
              {/* Radial Beam from Center Hub to Hashed Key Angle */}
              <line
                x1={cx}
                y1={cy}
                x2={impact.x}
                y2={impact.y}
                stroke={beamColor}
                strokeWidth={isNewest ? "2.2" : "1.1"}
                className={isNewest ? "animate-polar-beam" : undefined}
              />
              <circle
                cx={impact.x}
                cy={impact.y}
                r={isNewest ? 4.5 : 2.5}
                fill={beamColor}
              />

              {/* Clockwise Bounded-Load Spillover Ricochet Arc */}
              {probe.spilledOver && spilloverPath && (
                <>
                  <path
                    d={spilloverPath}
                    fill="none"
                    stroke="#FF5A5F"
                    strokeWidth={isNewest ? "2.5" : "1.3"}
                    strokeDasharray="5 3"
                  />
                  {spillTargetPt && (
                    <circle
                      cx={spillTargetPt.x}
                      cy={spillTargetPt.y}
                      r={isNewest ? 4.5 : 2.5}
                      fill="#00E5A8"
                    />
                  )}
                </>
              )}
            </g>
          );
        })}

        {/* Center Router Hub Readout */}
        <circle
          cx={cx}
          cy={cy}
          r={42}
          fill="#060D14"
          stroke={boundedEnabled ? "#00E5A8" : "#FF5A5F"}
          strokeWidth="1.5"
        />
        <text
          x={cx}
          y={cy - 10}
          textAnchor="middle"
          className="fill-[#7C96AB] font-mono-coord text-[8px] uppercase tracking-widest"
        >
          LOAD SKEW
        </text>
        <text
          x={cx}
          y={cy + 8}
          textAnchor="middle"
          className={`font-mono-coord text-[15px] font-bold ${
            skewRatio <= 1.35 ? "fill-[#00E5A8]" : "fill-[#FF5A5F]"
          }`}
        >
          {skewRatio.toFixed(2)}x
        </text>
        <text
          x={cx}
          y={cy + 22}
          textAnchor="middle"
          className="fill-[#38BDF8] font-mono-coord text-[8px] uppercase"
        >
          {latestProbe ? `${latestProbe.keyAngleDeg.toFixed(1)}°` : "000.0°"}
        </text>
      </svg>

      {/* Shard Legend Bar */}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-3 font-mono-coord text-[11px]">
        {nodes.map((node) => (
          <div
            key={node.id}
            className="flex items-center gap-1.5 rounded-full border border-[#38BDF8]/15 bg-[#060D14]/80 px-2.5 py-0.5"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: node.color }}
            />
            <span className="text-[#D4E4F2]">{node.id.replace("shard-", "")}</span>
            <span className="text-[#6F899E]">{node.vnodes}v</span>
          </div>
        ))}
      </div>
    </div>
  );
}