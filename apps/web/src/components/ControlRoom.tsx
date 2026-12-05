"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Flame,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  ZapOff,
} from "lucide-react";
import {
  INITIAL_TELEMETRY,
  type ClusterChaosConfig,
  type PolarLookupProbe,
  type TelemetryPayload,
} from "@/types/telemetry";
import { PolarHashRing } from "./PolarHashRing";
import { ShardThermalDeck } from "./ShardThermalDeck";

type ProbeFilter = "ALL" | "SPILLOVER" | "DIRECT" | "HOT_KEY";

export function ControlRoom() {
  const [data, setData] = useState<TelemetryPayload>(INITIAL_TELEMETRY);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState<ProbeFilter>("ALL");
  const [selectedProbe, setSelectedProbe] = useState<PolarLookupProbe | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  const apiBase =
    typeof window !== "undefined" && window.location.port === "3000"
      ? "http://localhost:4000"
      : "";

  useEffect(() => {
    const es = new EventSource(`${apiBase}/events`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.addEventListener("telemetry", (ev) => {
      if (paused) return;
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as TelemetryPayload;
        setData(parsed);
      } catch {
        // Ignore malformed frame
      }
    });

    return () => {
      es.close();
    };
  }, [apiBase, paused]);

  const updateChaos = useCallback(
    async (patch: Partial<ClusterChaosConfig>) => {
      await fetch(`${apiBase}/admin/chaos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    },
    [apiBase]
  );

  async function setTraffic(rps: number) {
    await fetch(`${apiBase}/admin/traffic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rps, durationSec: 45 }),
    });
  }

  async function applyScenario(
    scenario: "BALANCED" | "VIRAL_STORM" | "UNBOUNDED_COLLAPSE"
  ) {
    setBusy(true);
    try {
      if (scenario === "BALANCED") {
        await updateChaos({
          boundedEnabled: true,
          epsilon: 0.25,
          hotKeySkewProb: 0.15,
        });
        await setTraffic(35);
      } else if (scenario === "VIRAL_STORM") {
        await updateChaos({
          boundedEnabled: true,
          epsilon: 0.2,
          hotKeySkewProb: 0.75,
        });
        await setTraffic(85);
      } else if (scenario === "UNBOUNDED_COLLAPSE") {
        await updateChaos({
          boundedEnabled: false,
          hotKeySkewProb: 0.75,
        });
        await setTraffic(85);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleScaleShard(action: "ADD" | "REMOVE") {
    setBusy(true);
    try {
      const url =
        action === "ADD"
          ? `${apiBase}/admin/nodes/add`
          : `${apiBase}/admin/nodes/remove`;
      await fetch(url, { method: "POST" });
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setBusy(true);
    setSelectedProbe(null);
    try {
      await fetch(`${apiBase}/admin/reset`, { method: "POST" });
    } finally {
      setBusy(false);
    }
  }

  const filteredProbes = data.probes.filter((p) => {
    if (filter === "ALL") return true;
    if (filter === "SPILLOVER") return p.spilledOver;
    if (filter === "DIRECT") return !p.spilledOver;
    return p.isHotKey;
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      {/* Header & Scenario Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#38BDF8]/15 pb-4">
        <div>
          <div className="flex items-center gap-2 font-mono-coord text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-[#00E5A8]" : "bg-[#FF5A5F]"
              }`}
            />
            <span className="uppercase tracking-wider text-[#7C96AB]">
              {connected ? "SONAR SSE LOCKED (250MS)" : "CONNECTING..."} ·{" "}
              {data.instanceId}
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#E6F1F8] sm:text-3xl">
            Polar Hash Ring &amp; Bounded-Load Control Deck
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyScenario("BALANCED")}
            className="sonar-pill flex items-center gap-1.5 bg-[#0B1622] px-3.5 py-2 font-mono-coord text-xs font-medium text-[#E6F1F8]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#00E5A8]" />
            Balanced Ring
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyScenario("VIRAL_STORM")}
            className="sonar-pill flex items-center gap-1.5 bg-[#00E5A8]/15 px-3.5 py-2 font-mono-coord text-xs font-semibold text-[#00E5A8]"
          >
            <Flame className="h-3.5 w-3.5" />
            Viral Storm (Bounded)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyScenario("UNBOUNDED_COLLAPSE")}
            className="sonar-pill flex items-center gap-1.5 bg-[#FF5A5F]/15 px-3.5 py-2 font-mono-coord text-xs font-semibold text-[#FF5A5F]"
          >
            <ZapOff className="h-3.5 w-3.5" />
            Unbounded Collapse
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReset()}
            className="sonar-pill flex items-center gap-1.5 bg-[#0B1622] px-3.5 py-2 font-mono-coord text-xs text-[#9FB6C9]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Main Split: 360° Polar Radar Ring + Cluster & Bounded-Load Controls */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Polar Ring Visualizer */}
        <section className="sonar-panel p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#38BDF8]/15 pb-3">
            <div>
              <span className="font-mono-coord text-[10px] font-semibold uppercase tracking-widest text-[#38BDF8]">
                360° MURMURHASH3 VNODE TOPOLOGY ({data.nodes.length} SHARDS ·{" "}
                {data.nodes.length * 32} VNODES)
              </span>
              <h2 className="font-display text-lg font-bold text-[#E6F1F8]">
                Live Radial Lookup &amp; Clockwise Spillover Radar
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || data.nodes.length >= 8}
                onClick={() => void handleScaleShard("ADD")}
                className="sonar-pill flex items-center gap-1 bg-[#00E5A8]/15 px-3 py-1.5 font-mono-coord text-xs font-semibold text-[#00E5A8] disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Shard
              </button>
              <button
                type="button"
                disabled={busy || data.nodes.length <= 2}
                onClick={() => void handleScaleShard("REMOVE")}
                className="sonar-pill flex items-center gap-1 bg-[#FF5A5F]/15 px-3 py-1.5 font-mono-coord text-xs font-semibold text-[#FF5A5F] disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Kill Shard
              </button>
            </div>
          </div>

          <div className="mt-2">
            <PolarHashRing
              nodes={data.nodes}
              arcs={data.arcs}
              probes={data.probes}
              perShard={data.skew.perShard}
              skewRatio={data.skew.skewRatio}
              boundedEnabled={data.chaos.boundedEnabled}
            />
          </div>
        </section>

        {/* Precision Parameter & Bounded-Load Regulator */}
        <section className="sonar-panel flex flex-col justify-between p-5 lg:col-span-5">
          <div className="space-y-5">
            <div className="border-b border-[#38BDF8]/15 pb-3">
              <span className="font-mono-coord text-[10px] font-semibold uppercase tracking-widest text-[#00E5A8]">
                LUA LOAD REGULATOR // PARAMETER SELECTORS
              </span>
              <h2 className="font-display text-lg font-bold text-[#E6F1F8]">
                Bounded-Load Slack &amp; Skew Controls
              </h2>
            </div>

            {/* Bounded-Load Regulator Mode */}
            <div>
              <div className="mb-2 flex items-center justify-between font-mono-coord text-xs">
                <span className="text-[#9FB6C9]">SPILLOVER PROTECTION</span>
                <span
                  className={
                    data.chaos.boundedEnabled
                      ? "font-semibold text-[#00E5A8]"
                      : "font-semibold text-[#FF5A5F]"
                  }
                >
                  {data.chaos.boundedEnabled
                    ? `ACTIVE (1 + ${data.chaos.epsilon.toFixed(2)})`
                    : "DISABLED (PURE RING)"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void updateChaos({ boundedEnabled: true })}
                  className={`rounded-lg border py-2 font-mono-coord text-xs font-semibold transition-colors ${
                    data.chaos.boundedEnabled
                      ? "border-[#00E5A8] bg-[#00E5A8]/15 text-[#00E5A8]"
                      : "border-[#38BDF8]/20 bg-[#060D14] text-[#7C96AB]"
                  }`}
                >
                  BOUNDED (1 + ε)
                </button>
                <button
                  type="button"
                  onClick={() => void updateChaos({ boundedEnabled: false })}
                  className={`rounded-lg border py-2 font-mono-coord text-xs font-semibold transition-colors ${
                    !data.chaos.boundedEnabled
                      ? "border-[#FF5A5F] bg-[#FF5A5F]/15 text-[#FF5A5F]"
                      : "border-[#38BDF8]/20 bg-[#060D14] text-[#7C96AB]"
                  }`}
                >
                  UNBOUNDED RING
                </button>
              </div>
            </div>

            {/* Epsilon Slack Selector */}
            <div>
              <div className="mb-2 flex items-center justify-between font-mono-coord text-xs">
                <span className="text-[#9FB6C9]">SLACK FACTOR (ε)</span>
                <span className="text-[#FBBF24]">
                  CEILING = {(1 + data.chaos.epsilon).toFixed(2)}x AVG
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[0.1, 0.25, 0.5, 1.0].map((eps) => (
                  <button
                    key={eps}
                    type="button"
                    onClick={() => void updateChaos({ epsilon: eps })}
                    className={`rounded-lg border py-2 font-mono-coord text-xs font-semibold transition-colors ${
                      Math.abs(data.chaos.epsilon - eps) < 0.03
                        ? "border-[#FBBF24] bg-[#FBBF24]/15 text-[#FBBF24]"
                        : "border-[#38BDF8]/20 bg-[#060D14] text-[#8BA3B8]"
                    }`}
                  >
                    ε={eps.toFixed(2)}
                  </button>
                ))}
              </div>
            </div>

            {/* Viral Hot-Key Skew Selector */}
            <div>
              <div className="mb-2 flex items-center justify-between font-mono-coord text-xs">
                <span className="text-[#9FB6C9]">CELEBRITY KEY SKEW</span>
                <span className="text-[#FF5A5F]">
                  {Math.round(data.chaos.hotKeySkewProb * 100)}% SINGLE-KEY
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[0.1, 0.35, 0.65, 0.85].map((skew) => (
                  <button
                    key={skew}
                    type="button"
                    onClick={() => void updateChaos({ hotKeySkewProb: skew })}
                    className={`rounded-lg border py-2 font-mono-coord text-xs font-semibold transition-colors ${
                      Math.abs(data.chaos.hotKeySkewProb - skew) < 0.04
                        ? "border-[#FF5A5F] bg-[#FF5A5F]/15 text-[#FF5A5F]"
                        : "border-[#38BDF8]/20 bg-[#060D14] text-[#8BA3B8]"
                    }`}
                  >
                    {Math.round(skew * 100)}%
                  </button>
                ))}
              </div>
            </div>

            {/* Traffic Rate Selector */}
            <div>
              <div className="mb-2 flex items-center justify-between font-mono-coord text-xs">
                <span className="text-[#9FB6C9]">WORKLOAD GENERATOR</span>
                <span className="text-[#38BDF8]">
                  {data.traffic.rps > 0
                    ? `${data.traffic.rps} RPS (${data.traffic.remainingSec}s)`
                    : "IDLE"}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[0, 25, 65, 110].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => void setTraffic(rate)}
                    className={`rounded-lg border py-2 font-mono-coord text-xs font-semibold transition-colors ${
                      data.traffic.rps === rate
                        ? "border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]"
                        : "border-[#38BDF8]/20 bg-[#060D14] text-[#8BA3B8]"
                    }`}
                  >
                    {rate === 0 ? "STOP" : `${rate} RPS`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-lg border border-[#38BDF8]/15 bg-[#060D14]/90 p-3 font-mono-coord text-[11px] text-[#7C96AB]">
            Hot Key Pin:{" "}
            <span className="text-[#FBBF24]">{data.chaos.hotKeyName}</span> ·
            When a primary shard hits{" "}
            <code className="text-[#E6F1F8]">ceil((1+ε)·load/N)</code>, Lua
            walks clockwise to the next available vnode.
          </div>
        </section>
      </div>

      {/* Per-Shard Thermal Distribution & Migration Telemetry */}
      <ShardThermalDeck
        perShard={data.skew.perShard}
        skewRatio={data.skew.skewRatio}
        epsilon={data.chaos.epsilon}
        latency={data.latency}
        stats={data.stats}
        migration={data.migration}
      />

      {/* Live Polar Coordinate & Spillover Log */}
      <section className="sonar-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#38BDF8]/15 pb-3">
          <div>
            <span className="font-mono-coord text-[10px] font-semibold uppercase tracking-widest text-[#38BDF8]">
              WIRE DIAGNOSTICS // POLAR COORDINATE &amp; HOP STREAM
            </span>
            <h2 className="font-display text-lg font-bold text-[#E6F1F8]">
              Live Key Lookup &amp; Spillover Trace
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["ALL", "SPILLOVER", "DIRECT", "HOT_KEY"] as ProbeFilter[]).map(
              (tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`rounded-full border px-3 py-1 font-mono-coord text-[11px] font-medium ${
                    filter === tab
                      ? "border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]"
                      : "border-[#38BDF8]/15 bg-[#060D14] text-[#7C96AB]"
                  }`}
                >
                  {tab.replace("_", " ")}
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="sonar-pill flex items-center gap-1.5 bg-[#060D14] px-3 py-1 font-mono-coord text-[11px] text-[#E6F1F8]"
            >
              {paused ? (
                <>
                  <Play className="h-3 w-3 text-[#00E5A8]" /> Resume
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3 text-[#FBBF24]" /> Freeze
                </>
              )}
            </button>
          </div>
        </div>

        {selectedProbe && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#00E5A8]/40 bg-[#00E5A8]/10 px-3.5 py-2.5 font-mono-coord text-xs">
            <div>
              <span className="font-bold text-[#00E5A8]">
                X-MERIDIAN-INSPECT //
              </span>{" "}
              Key: <strong>{selectedProbe.key}</strong> · Angle:{" "}
              <strong>{selectedProbe.keyAngleDeg.toFixed(2)}°</strong> ·
              Primary: <strong>{selectedProbe.primaryNodeId}</strong> → Target:{" "}
              <strong>{selectedProbe.targetNodeId}</strong> · Hops:{" "}
              <strong>{selectedProbe.hops}</strong>
            </div>
            <button
              type="button"
              onClick={() => setSelectedProbe(null)}
              className="rounded-full border border-[#38BDF8]/30 bg-[#060D14] px-2.5 py-0.5 text-[11px]"
            >
              Close
            </button>
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left font-mono-coord text-xs">
            <thead>
              <tr className="border-b border-[#38BDF8]/15 text-[10px] uppercase tracking-wider text-[#6F899E]">
                <th className="px-3 py-2">Key</th>
                <th className="px-3 py-2">Ring Angle</th>
                <th className="px-3 py-2">Primary Shard</th>
                <th className="px-3 py-2">Routed Target</th>
                <th className="px-3 py-2">Decision</th>
                <th className="px-3 py-2">Load / Cap</th>
                <th className="px-3 py-2 text-right">RTT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#38BDF8]/10">
              {filteredProbes.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-3 py-8 text-center text-[#6F899E]"
                  >
                    No probes captured yet. Trigger &ldquo;Viral Storm
                    (Bounded)&rdquo; or &ldquo;Balanced Ring&rdquo; above.
                  </td>
                </tr>
              ) : (
                filteredProbes.slice(0, 18).map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedProbe(p)}
                    className="cursor-pointer transition-colors hover:bg-[#38BDF8]/5"
                  >
                    <td className="px-3 py-2 font-medium text-[#E6F1F8]">
                      {p.key}
                    </td>
                    <td className="px-3 py-2 text-[#38BDF8]">
                      {p.keyAngleDeg.toFixed(2)}°
                    </td>
                    <td className="px-3 py-2 text-[#9FB6C9]">
                      {p.primaryNodeId}
                    </td>
                    <td className="px-3 py-2 font-semibold text-[#E6F1F8]">
                      {p.targetNodeId}
                    </td>
                    <td className="px-3 py-2">
                      {p.spilledOver ? (
                        <span className="rounded-full border border-[#FF5A5F]/40 bg-[#FF5A5F]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FF5A5F]">
                          SPILLOVER (+{p.hops} HOP)
                        </span>
                      ) : (
                        <span className="rounded-full border border-[#00E5A8]/35 bg-[#00E5A8]/10 px-2 py-0.5 text-[10px] font-semibold text-[#00E5A8]">
                          DIRECT HIT
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[#9FB6C9]">
                      {p.shardLoad} / {p.capacityCeiling ?? "∞"}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-[#E6F1F8]">
                      {p.latencyMs}ms
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}