"use client";

import type {
  RebalanceMigrationReport,
  ShardLoadMetric,
} from "@/types/telemetry";

interface ShardThermalDeckProps {
  perShard: ShardLoadMetric[];
  skewRatio: number;
  epsilon: number;
  latency: { p50: number; p95: number; p99: number };
  stats: {
    totalRequests: number;
    spilloverRedirects: number;
    hotKeyRequests: number;
    maxObservedShardConcurrency: number;
  };
  migration: RebalanceMigrationReport | null;
}

export function ShardThermalDeck({
  perShard,
  skewRatio,
  epsilon,
  latency,
  stats,
  migration,
}: ShardThermalDeckProps) {
  const idealShare =
    perShard.length > 0 ? Number((100 / perShard.length).toFixed(1)) : 25;
  const boundedCeilingPct = Math.min(
    100,
    Number((idealShare * (1 + epsilon)).toFixed(1))
  );

  return (
    <section className="sonar-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#38BDF8]/15 pb-3">
        <div>
          <span className="font-mono-coord text-[10px] font-semibold uppercase tracking-widest text-[#00E5A8]">
            TELEMETRY DECK // SHARD THERMAL &amp; SKEW DISTRIBUTION
          </span>
          <h2 className="font-display text-lg font-bold text-[#E6F1F8]">
            Per-Shard Traffic Share vs. Bounded Ceiling (1 + ε = {(1 + epsilon).toFixed(2)}x)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono-coord text-xs">
          <span className="rounded-full border border-[#38BDF8]/20 bg-[#060D14] px-3 py-1 text-[#9FB6C9]">
            p50 <strong className="text-[#E6F1F8]">{latency.p50}ms</strong>
          </span>
          <span className="rounded-full border border-[#38BDF8]/20 bg-[#060D14] px-3 py-1 text-[#9FB6C9]">
            p95 <strong className="text-[#38BDF8]">{latency.p95}ms</strong>
          </span>
          <span className="rounded-full border border-[#38BDF8]/20 bg-[#060D14] px-3 py-1 text-[#9FB6C9]">
            p99{" "}
            <strong
              className={
                latency.p99 > 90 ? "text-[#FF5A5F]" : "text-[#00E5A8]"
              }
            >
              {latency.p99}ms
            </strong>
          </span>
        </div>
      </div>

      {/* Shard Load Bars */}
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
        {perShard.map((shard) => {
          const isOverCeiling = shard.sharePct > boundedCeilingPct + 3;
          return (
            <div key={shard.nodeId} className="sonar-subcard p-3.5">
              <div className="flex items-center justify-between font-mono-coord text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: shard.color }}
                  />
                  <span className="font-semibold text-[#E6F1F8]">
                    {shard.nodeId}
                  </span>
                </div>
                <span className="text-[10px] uppercase text-[#6F899E]">
                  {shard.region}
                </span>
              </div>

              <div className="mt-2.5 flex items-baseline justify-between font-mono-coord">
                <span
                  className={`text-2xl font-bold ${
                    isOverCeiling ? "text-[#FF5A5F]" : "text-[#E6F1F8]"
                  }`}
                >
                  {shard.sharePct}%
                </span>
                <span className="text-[11px] text-[#7C96AB]">
                  {shard.totalHits.toLocaleString()} reqs · active{" "}
                  <strong className="text-[#38BDF8]">{shard.activeLoad}</strong>
                </span>
              </div>

              {/* Progress Gauge with Bounded Ceiling Marker */}
              <div className="relative mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#132536]">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, shard.sharePct)}%`,
                    backgroundColor: isOverCeiling ? "#FF5A5F" : shard.color,
                  }}
                />
                <div
                  title={`Bounded Ceiling (${boundedCeilingPct}%)`}
                  className="absolute top-0 bottom-0 w-0.5 bg-[#FBBF24]"
                  style={{ left: `${boundedCeilingPct}%` }}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-between font-mono-coord text-[10px] text-[#6F899E]">
                <span>IDEAL: {idealShare}%</span>
                <span className="text-[#FBBF24]">CAP: {boundedCeilingPct}%</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Summary Strip + Zero-Downtime Rebalance Telemetry */}
      <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#38BDF8]/15 pt-4 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-7">
          <div className="sonar-subcard px-3 py-2">
            <div className="font-mono-coord text-[10px] uppercase text-[#6F899E]">
              PEAK / AVG SKEW
            </div>
            <div
              className={`font-mono-coord text-lg font-bold ${
                skewRatio <= 1.35 ? "text-[#00E5A8]" : "text-[#FF5A5F]"
              }`}
            >
              {skewRatio.toFixed(2)}x
            </div>
          </div>
          <div className="sonar-subcard px-3 py-2">
            <div className="font-mono-coord text-[10px] uppercase text-[#6F899E]">
              LUA SPILLOVERS
            </div>
            <div className="font-mono-coord text-lg font-bold text-[#FF5A5F]">
              {stats.spilloverRedirects.toLocaleString()}
            </div>
          </div>
          <div className="sonar-subcard px-3 py-2">
            <div className="font-mono-coord text-[10px] uppercase text-[#6F899E]">
              HOT-KEY HITS
            </div>
            <div className="font-mono-coord text-lg font-bold text-[#FBBF24]">
              {stats.hotKeyRequests.toLocaleString()}
            </div>
          </div>
          <div className="sonar-subcard px-3 py-2">
            <div className="font-mono-coord text-[10px] uppercase text-[#6F899E]">
              TOTAL ROUTED
            </div>
            <div className="font-mono-coord text-lg font-bold text-[#38BDF8]">
              {stats.totalRequests.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="sonar-subcard flex items-center justify-between px-4 py-2.5 lg:col-span-5">
          {migration ? (
            <div className="font-mono-coord text-xs">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#00E5A8]">
                LAST REBALANCE // {migration.action} ({migration.targetNodeId})
              </div>
              <div className="mt-0.5 text-[#E6F1F8]">
                Ring moved{" "}
                <strong className="text-[#00E5A8]">
                  {migration.migratedPct}%
                </strong>{" "}
                of keys vs.{" "}
                <span className="text-[#FF5A5F] line-through">
                  {migration.moduloBaselinePct}% Modulo-N churn
                </span>
              </div>
            </div>
          ) : (
            <div className="font-mono-coord text-[11px] text-[#7C96AB]">
              Click <strong className="text-[#00E5A8]">+ Add Shard</strong> or{" "}
              <strong className="text-[#FF5A5F]">− Kill Shard</strong> to
              measure live vnode key migration vs. Modulo-N churn.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}