export type RoutingStrategy =
  | "BOUNDED_RING"
  | "UNBOUNDED_RING"
  | "MODULO_N";

export interface ShardNode {
  id: string;
  region: string;
  color: string;
  vnodes: number;
  healthy: boolean;
}

export interface RingArcSegment {
  nodeId: string;
  color: string;
  startAngle: number;
  endAngle: number;
  vnodeIndex: number;
}

export interface RebalanceMigrationReport {
  action: "ADD_SHARD" | "REMOVE_SHARD" | "RESET_TOPOLOGY";
  targetNodeId: string;
  activeShards: number;
  sampledKeys: number;
  migratedKeys: number;
  migratedPct: number;
  idealTheoryPct: number;
  moduloBaselinePct: number;
}

export interface ShardLoadMetric {
  nodeId: string;
  region: string;
  color: string;
  vnodes: number;
  activeLoad: number;
  totalHits: number;
  sharePct: number;
}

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
  epsilon: number;
  hotKeySkewProb: number;
  hotKeyName: string;
  baseLatencyMs: number;
  boundedEnabled: boolean;
}

export interface TelemetryPayload {
  timestamp: number;
  instanceId: string;
  storage: "upstash-redis" | "memory-fallback";
  nodes: ShardNode[];
  arcs: RingArcSegment[];
  migration: RebalanceMigrationReport | null;
  skew: {
    skewRatio: number;
    totalHits: number;
    perShard: ShardLoadMetric[];
  };
  latency: {
    p50: number;
    p95: number;
    p99: number;
  };
  stats: {
    totalRequests: number;
    spilloverRedirects: number;
    hotKeyRequests: number;
    maxObservedShardConcurrency: number;
  };
  chaos: ClusterChaosConfig;
  traffic: {
    rps: number;
    remainingSec: number;
  };
  probes: PolarLookupProbe[];
}

export const INITIAL_TELEMETRY: TelemetryPayload = {
  timestamp: 0,
  instanceId: "meridian-local-1",
  storage: "memory-fallback",
  nodes: [
    { id: "shard-atlas", region: "us-east", color: "#10B981", vnodes: 32, healthy: true },
    { id: "shard-boreal", region: "eu-west", color: "#06B6D4", vnodes: 32, healthy: true },
    { id: "shard-cygnus", region: "ap-south", color: "#F59E0B", vnodes: 32, healthy: true },
    { id: "shard-draco", region: "us-west", color: "#A78BFA", vnodes: 32, healthy: true },
  ],
  arcs: [],
  migration: null,
  skew: {
    skewRatio: 1.0,
    totalHits: 0,
    perShard: [],
  },
  latency: {
    p50: 0,
    p95: 0,
    p99: 0,
  },
  stats: {
    totalRequests: 0,
    spilloverRedirects: 0,
    hotKeyRequests: 0,
    maxObservedShardConcurrency: 0,
  },
  chaos: {
    epsilon: 0.25,
    hotKeySkewProb: 0.15,
    hotKeyName: "viral:drop:sneaker-001",
    baseLatencyMs: 12,
    boundedEnabled: true,
  },
  traffic: {
    rps: 0,
    remainingSec: 0,
  },
  probes: [],
};