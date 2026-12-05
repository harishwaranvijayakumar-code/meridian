"use client";

import { useEffect, useState } from "react";
import { Flame, ShieldCheck } from "lucide-react";
import {
  INITIAL_TELEMETRY,
  type PolarLookupProbe,
  type RingArcSegment,
  type ShardLoadMetric,
  type ShardNode,
} from "@/types/telemetry";
import { PolarHashRing } from "./PolarHashRing";

export function HeroRingDuel() {
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"IDLE" | "UNBOUNDED" | "BOUNDED">("IDLE");
  const [nodes, setNodes] = useState<ShardNode[]>(INITIAL_TELEMETRY.nodes);
  const [arcs, setArcs] = useState<RingArcSegment[]>([]);
  const [probes, setProbes] = useState<PolarLookupProbe[]>([]);
  const [perShard, setPerShard] = useState<ShardLoadMetric[]>([]);
  const [skewRatio, setSkewRatio] = useState(1.0);
  const [p99Ms, setP99Ms] = useState(0);
  const [spillovers, setSpillovers] = useState(0);
  const [caption, setCaption] = useState(
    "Fire 28 concurrent celebrity-key lookups to compare Unbounded Ring vs. Bounded-Load (1 + ε)."
  );

  const apiBase =
    typeof window !== "undefined" && window.location.port === "3000"
      ? "http://localhost:4000"
      : "";

  useEffect(() => {
    fetch(`${apiBase}/admin/nodes/add`)
      .then(() => fetch(`${apiBase}/admin/nodes/remove`, { method: "POST" }))
      .then((r) => r.json())
      .then((d) => {
        if (d?.nodes) setNodes(d.nodes);
        if (d?.arcs) setArcs(d.arcs);
      })
      .catch(() => {});
  }, [apiBase]);

  async function runHotKeyStorm(target: "UNBOUNDED" | "BOUNDED") {
    setBusy(true);
    setMode(target);

    try {
      await fetch(`${apiBase}/admin/reset`, { method: "POST" });
      await fetch(`${apiBase}/admin/chaos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          epsilon: 0.25,
          baseLatencyMs: 12,
          boundedEnabled: target === "BOUNDED",
        }),
      });

      const routePrefix =
        target === "UNBOUNDED" ? "/unbounded/kv" : "/api/kv";

      const batch = Array.from({ length: 28 }, (_, idx) => {
        // 80% hit the exact same celebrity key; 20% hit spread session keys
        const key =
          idx % 5 === 0
            ? `session:user:${idx}`
            : "viral:drop:sneaker-001";
        return fetch(`${apiBase}${routePrefix}/${encodeURIComponent(key)}`).then(
          (r) => r.json()
        );
      });

      const results = await Promise.all(batch);
      const collectedProbes: PolarLookupProbe[] = results
        .map((r) => r.probe)
        .filter(Boolean);

      const healthRes = await fetch(`${apiBase}/health`);
      const health = await healthRes.json();

      setProbes(collectedProbes.slice(0, 10));
      setPerShard(health.skew?.perShard ?? []);
      setSkewRatio(health.skew?.skewRatio ?? 1.0);
      setP99Ms(health.latency?.p99 ?? 0);
      setSpillovers(health.stats?.spilloverRedirects ?? 0);

      if (target === "UNBOUNDED") {
        setCaption(
          `Hot-key pileup: ${health.skew?.skewRatio}x shard skew pushed p99 latency to ${health.latency?.p99}ms on a single overloaded shard.`
        );
      } else {
        setCaption(
          `Bounded-Load (1 + ε) deflected ${health.stats?.spilloverRedirects} overflow requests clockwise — skew dropped to ${health.skew?.skewRatio}x and p99 to ${health.latency?.p99}ms.`
        );
      }
    } catch {
      setCaption("Start @meridian/proxy on port 4000 to fire live polar probes.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sonar-panel p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#38BDF8]/15 pb-3">
        <div>
          <span className="font-mono-coord text-[10px] font-semibold uppercase tracking-widest text-[#38BDF8]">
            POLAR RING INSTRUMENT // CELEBRITY KEY STORM
          </span>
          <h2 className="font-display text-lg font-bold text-[#E6F1F8]">
            Hot-Key Pileup vs. Bounded-Load Ricochet
          </h2>
        </div>

        <div className="flex items-center gap-2 font-mono-coord text-xs">
          <span className="rounded-full border border-[#38BDF8]/25 bg-[#060D14] px-2.5 py-0.5 text-[#B6CADB]">
            p99:{" "}
            <strong
              className={
                mode === "UNBOUNDED" ? "text-[#FF5A5F]" : "text-[#00E5A8]"
              }
            >
              {p99Ms}ms
            </strong>
          </span>
          <span className="rounded-full border border-[#38BDF8]/25 bg-[#060D14] px-2.5 py-0.5 text-[#B6CADB]">
            Spillovers: <strong className="text-[#FF5A5F]">{spillovers}</strong>
          </span>
        </div>
      </div>

      <div className="my-2">
        <PolarHashRing
          nodes={nodes}
          arcs={arcs}
          probes={probes}
          perShard={perShard}
          skewRatio={skewRatio}
          boundedEnabled={mode !== "UNBOUNDED"}
          compact
        />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runHotKeyStorm("UNBOUNDED")}
          className="sonar-pill flex items-center justify-center gap-2 bg-[#FF5A5F]/15 px-4 py-2.5 font-mono-coord text-xs font-semibold text-[#FF5A5F] disabled:opacity-45"
        >
          <Flame className="h-3.5 w-3.5" />
          1. Unbounded Hot-Key Storm
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runHotKeyStorm("BOUNDED")}
          className="sonar-pill flex items-center justify-center gap-2 bg-[#00E5A8]/15 px-4 py-2.5 font-mono-coord text-xs font-semibold text-[#00E5A8] disabled:opacity-45"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          2. Bounded-Load (1 + ε) Storm
        </button>
      </div>

      <p className="mt-3 rounded-lg border border-[#38BDF8]/12 bg-[#060D14]/80 px-3 py-2 font-mono-coord text-[11px] leading-relaxed text-[#9FB6C9]">
        {caption}
      </p>
    </div>
  );
}