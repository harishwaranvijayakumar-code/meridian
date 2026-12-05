import {
  acquireBoundedSlot,
  getActiveLoadSnapshot,
  releaseBoundedSlot,
} from "./balancer.js";
import type { ConsistentHashRing } from "./ring.js";

export type RoutingStrategy =
  | "BOUNDED_RING"
  | "UNBOUNDED_RING"
  | "MODULO_N";

export interface PolarLookupProbe {
  id: string;
  timestamp: number;
  key: string;
  isHotKey: boolean;
  strategy: RoutingStrategy;
  keyAngleDeg: number;
  primaryNodeId: string;
  targetNodeId: string;
  spilledOver: boolean;
  hops: number;
  shardLoad: number;
  capacityCeiling: number | null;
  latencyMs: number;
}

export interface ClusterChaosConfig {
  epsilon: number; // Bounded-load slack factor (e.g., 0.25 => max 1.25x avg load)
  hotKeySkewProb: number; // 0..0.95 probability an incoming request targets the viral hot key
  hotKeyName: string; // Viral celebrity key pinning a single ring position
  baseLatencyMs: number; // Base shard execution RTT
  boundedEnabled: boolean; // Toggle between Bounded-Load (1+e) and standard Unbounded Ring
}

export class MeridianRouterEngine {
  private readonly ring: ConsistentHashRing;
  private readonly probes: PolarLookupProbe[] = [];
  private readonly cumulativeHits = new Map<string, number>();
  private readonly latencySamples: number[] = [];

  public stats = {
    totalRequests: 0,
    spilloverRedirects: 0,
    hotKeyRequests: 0,
    maxObservedShardConcurrency: 0,
  };

  public chaos: ClusterChaosConfig = {
    epsilon: 0.25,
    hotKeySkewProb: 0.15,
    hotKeyName: "viral:drop:sneaker-001",
    baseLatencyMs: 12,
    boundedEnabled: true,
  };

  constructor(ring: ConsistentHashRing) {
    this.ring = ring;
  }

  private recordProbe(probe: PolarLookupProbe): void {
    this.probes.unshift(probe);
    if (this.probes.length > 60) {
      this.probes.length = 60;
    }

    this.latencySamples.push(probe.latencyMs);
    if (this.latencySamples.length > 250) {
      this.latencySamples.shift();
    }
  }

  getRecentProbes(limit = 35): PolarLookupProbe[] {
    return this.probes.slice(0, limit);
  }

  getLatencyPercentiles(): { p50: number; p95: number; p99: number } {
    if (this.latencySamples.length === 0) {
      return { p50: 0, p95: 0, p99: 0 };
    }
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const pick = (p: number) => {
      const idx = Math.min(
        sorted.length - 1,
        Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
      );
      return Math.round(sorted[idx]);
    };
    return { p50: pick(50), p95: pick(95), p99: pick(99) };
  }

  /**
   * Computes Peak-to-Average Load Skew Ratio across active shards:
   * 1.00x = perfectly balanced; 4.00x = 100% of traffic piled onto 1 of 4 shards.
   */
  getLoadSkewMetrics() {
    const activeNodes = this.ring.getActiveNodes();
    const activeLoadMap = getActiveLoadSnapshot(activeNodes.map((n) => n.id));

    let totalHits = 0;
    let maxHits = 0;
    const perShard = activeNodes.map((node) => {
      const hits = this.cumulativeHits.get(node.id) ?? 0;
      const activeLoad = activeLoadMap[node.id] ?? 0;
      totalHits += hits;
      if (hits > maxHits) maxHits = hits;
      return {
        nodeId: node.id,
        region: node.region,
        color: node.color,
        vnodes: node.vnodes,
        activeLoad,
        totalHits: hits,
        sharePct: 0,
      };
    });

    for (const item of perShard) {
      item.sharePct =
        totalHits > 0 ? Number(((item.totalHits / totalHits) * 100).toFixed(1)) : 0;
    }

    const avgHits = activeNodes.length > 0 ? totalHits / activeNodes.length : 0;
    const skewRatio =
      avgHits > 0 ? Number((maxHits / avgHits).toFixed(2)) : 1.0;

    return {
      skewRatio,
      totalHits,
      perShard,
    };
  }

  /**
   * Routes a key lookup through either:
   * - BOUNDED_RING: Consistent Hashing + Atomic Redis Lua Bounded-Load (1 + epsilon)
   * - UNBOUNDED_RING: Standard Consistent Hashing (no spillover protection)
   * - MODULO_N: Naive `hash % N` partitioning
   */
  async routeKeyRequest(
    key: string,
    modeOverride?: RoutingStrategy
  ): Promise<PolarLookupProbe> {
    const t0 = performance.now();
    const strategy: RoutingStrategy =
      modeOverride ??
      (this.chaos.boundedEnabled ? "BOUNDED_RING" : "UNBOUNDED_RING");

    const isHotKey = key === this.chaos.hotKeyName;
    if (isHotKey) {
      this.stats.hotKeyRequests += 1;
    }

    if (strategy === "MODULO_N") {
      const mod = this.ring.lookupModuloNode(key);
      if (!mod) {
        throw new Error("No active shards available");
      }
      const lease = await acquireBoundedSlot([mod.nodeId], this.chaos.epsilon, false);
      try {
        await this.simulateShardExecution(lease.shardLoad);
      } finally {
        await releaseBoundedSlot(lease.selectedNodeId, false);
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      this.recordCounters(lease.selectedNodeId, lease.shardLoad, false);

      const probe: PolarLookupProbe = {
        id: `prb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        key,
        isHotKey,
        strategy,
        keyAngleDeg: mod.keyAngleDeg,
        primaryNodeId: mod.nodeId,
        targetNodeId: mod.nodeId,
        spilledOver: false,
        hops: 0,
        shardLoad: lease.shardLoad,
        capacityCeiling: null,
        latencyMs,
      };
      this.recordProbe(probe);
      return probe;
    }

    const chain = this.ring.lookupClockwiseChain(key);
    if (chain.length === 0) {
      throw new Error("No active shards available");
    }

    const candidateIds = chain.map((c) => c.nodeId);
    const useBounded = strategy === "BOUNDED_RING";
    const lease = await acquireBoundedSlot(
      candidateIds,
      this.chaos.epsilon,
      useBounded
    );

    try {
      await this.simulateShardExecution(lease.shardLoad);
    } finally {
      await releaseBoundedSlot(lease.selectedNodeId, useBounded);
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    this.recordCounters(
      lease.selectedNodeId,
      lease.shardLoad,
      lease.spilledOver
    );

    const probe: PolarLookupProbe = {
      id: `prb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      key,
      isHotKey,
      strategy,
      keyAngleDeg: chain[0].keyAngleDeg,
      primaryNodeId: lease.primaryNodeId,
      targetNodeId: lease.selectedNodeId,
      spilledOver: lease.spilledOver,
      hops: lease.hops,
      shardLoad: lease.shardLoad,
      capacityCeiling: Number.isFinite(lease.capacityCeiling)
        ? lease.capacityCeiling
        : null,
      latencyMs,
    };

    this.recordProbe(probe);
    return probe;
  }

  private recordCounters(
    nodeId: string,
    shardLoad: number,
    spilledOver: boolean
  ): void {
    this.stats.totalRequests += 1;
    if (spilledOver) {
      this.stats.spilloverRedirects += 1;
    }
    if (shardLoad > this.stats.maxObservedShardConcurrency) {
      this.stats.maxObservedShardConcurrency = shardLoad;
    }
    this.cumulativeHits.set(nodeId, (this.cumulativeHits.get(nodeId) ?? 0) + 1);
  }

  /**
   * Simulates M/M/1 shard queue saturation: healthy concurrency runs near `baseLatencyMs`,
   * whereas piling >3 concurrent hot-key requests onto a single shard induces nonlinear tail spikes.
   */
  private async simulateShardExecution(activeShardLoad: number): Promise<void> {
    const overloadDepth = Math.max(0, activeShardLoad - 3);
    const queuePenaltyMs = Math.min(480, overloadDepth * overloadDepth * 14);
    const jitterMs = Math.floor(Math.random() * 5);
    await new Promise((r) =>
      setTimeout(r, this.chaos.baseLatencyMs + queuePenaltyMs + jitterMs)
    );
  }

  resetStats(): void {
    this.probes.length = 0;
    this.cumulativeHits.clear();
    this.latencySamples.length = 0;
    this.stats = {
      totalRequests: 0,
      spilloverRedirects: 0,
      hotKeyRequests: 0,
      maxObservedShardConcurrency: 0,
    };
    this.chaos = {
      epsilon: 0.25,
      hotKeySkewProb: 0.15,
      hotKeyName: "viral:drop:sneaker-001",
      baseLatencyMs: 12,
      boundedEnabled: true,
    };
  }
}