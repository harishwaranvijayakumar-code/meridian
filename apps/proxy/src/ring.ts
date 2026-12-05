export interface ShardNode {
  id: string;
  region: string;
  color: string;
  vnodes: number;
  healthy: boolean;
}

export interface VirtualNodePoint {
  hash: number;
  angleDeg: number;
  nodeId: string;
  vnodeIndex: number;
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

const UINT32_MAX = 4294967296; // 2^32

/**
 * Deterministic 32-bit MurmurHash3 implementation for uniform 0..2^32-1 ring placement.
 */
export function murmurHash3(key: string, seed = 0x9747b28c): number {
  let h1 = seed >>> 0;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const len = key.length;
  const nblocks = len >> 2;

  for (let i = 0; i < nblocks; i++) {
    const i4 = i << 2;
    let k1 =
      (key.charCodeAt(i4) & 0xff) |
      ((key.charCodeAt(i4 + 1) & 0xff) << 8) |
      ((key.charCodeAt(i4 + 2) & 0xff) << 16) |
      ((key.charCodeAt(i4 + 3) & 0xff) << 24);

    k1 = Math.imul(k1, c1);
    k1 = (k1 << 15) | (k1 >>> 17);
    k1 = Math.imul(k1, c2);

    h1 ^= k1;
    h1 = (h1 << 13) | (h1 >>> 19);
    h1 = (Math.imul(h1, 5) + 0xe6546b64) >>> 0;
  }

  const tail = nblocks << 2;
  let k1 = 0;
  switch (len & 3) {
    case 3:
      k1 ^= (key.charCodeAt(tail + 2) & 0xff) << 16;
    // falls through
    case 2:
      k1 ^= (key.charCodeAt(tail + 1) & 0xff) << 8;
    // falls through
    case 1:
      k1 ^= key.charCodeAt(tail) & 0xff;
      k1 = Math.imul(k1, c1);
      k1 = (k1 << 15) | (k1 >>> 17);
      k1 = Math.imul(k1, c2);
      h1 ^= k1;
  }

  h1 ^= len;
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;
  h1 = Math.imul(h1, 0xc2b2ae35);
  h1 ^= h1 >>> 16;

  return h1 >>> 0;
}

export function hashToAngleDeg(hash: number): number {
  return Number((((hash >>> 0) / UINT32_MAX) * 360).toFixed(2));
}

const DEFAULT_SHARDS: ShardNode[] = [
  {
    id: "shard-atlas",
    region: "us-east",
    color: "#10B981", // Phosphor Mint
    vnodes: 32,
    healthy: true,
  },
  {
    id: "shard-boreal",
    region: "eu-west",
    color: "#06B6D4", // Sonar Teal
    vnodes: 32,
    healthy: true,
  },
  {
    id: "shard-cygnus",
    region: "ap-south",
    color: "#F59E0B", // Solar Amber
    vnodes: 32,
    healthy: true,
  },
  {
    id: "shard-draco",
    region: "us-west",
    color: "#A78BFA", // Radar Violet
    vnodes: 32,
    healthy: true,
  },
];

const EXTRA_SHARD_PALETTE = [
  { region: "eu-central", color: "#38BDF8" },
  { region: "ap-northeast", color: "#34D399" },
  { region: "sa-east", color: "#FB7185" },
  { region: "ca-central", color: "#FBBF24" },
];

export class ConsistentHashRing {
  private readonly nodes = new Map<string, ShardNode>();
  private ring: VirtualNodePoint[] = [];
  private lastMigration: RebalanceMigrationReport | null = null;
  private extraCounter = 0;

  // 1,000 deterministic benchmark keys used to measure exact rebalancing key movement
  private readonly probeKeys: string[] = Array.from(
    { length: 1000 },
    (_, idx) => `session:tenant_${idx % 25}:user_${idx}`
  );

  constructor(initialShards: ShardNode[] = DEFAULT_SHARDS) {
    for (const shard of initialShards) {
      this.nodes.set(shard.id, { ...shard });
    }
    this.rebuildRing();
  }

  private rebuildRing(): void {
    const points: VirtualNodePoint[] = [];

    for (const node of this.nodes.values()) {
      if (!node.healthy) continue;
      for (let v = 0; v < node.vnodes; v++) {
        const hash = murmurHash3(`${node.id}#vnode-${v}`);
        points.push({
          hash,
          angleDeg: hashToAngleDeg(hash),
          nodeId: node.id,
          vnodeIndex: v,
        });
      }
    }

    points.sort((a, b) => a.hash - b.hash);
    this.ring = points;
  }

  private captureOwnershipSnapshot(): Map<string, string> {
    const map = new Map<string, string>();
    for (const key of this.probeKeys) {
      const primary = this.lookupClockwiseChain(key)[0];
      if (primary) {
        map.set(key, primary.nodeId);
      }
    }
    return map;
  }

  getActiveNodes(): ShardNode[] {
    return Array.from(this.nodes.values()).filter((n) => n.healthy);
  }

  getAllNodes(): ShardNode[] {
    return Array.from(this.nodes.values()).map((n) => ({ ...n }));
  }

  getLastMigration(): RebalanceMigrationReport | null {
    return this.lastMigration;
  }

  /**
   * Binary-searches the sorted vnode ring for `key` and returns distinct
   * physical shards in clockwise encounter order (for bounded-load spillover).
   */
  lookupClockwiseChain(key: string): {
    nodeId: string;
    keyHash: number;
    keyAngleDeg: number;
    vnodeAngleDeg: number;
  }[] {
    const activeCount = this.getActiveNodes().length;
    if (this.ring.length === 0 || activeCount === 0) {
      return [];
    }

    const keyHash = murmurHash3(key);
    const keyAngleDeg = hashToAngleDeg(keyHash);

    // Lower-bound binary search for first vnode with hash >= keyHash
    let lo = 0;
    let hi = this.ring.length - 1;
    let startIdx = 0;

    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.ring[mid].hash >= keyHash) {
        startIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    const seen = new Set<string>();
    const chain: {
      nodeId: string;
      keyHash: number;
      keyAngleDeg: number;
      vnodeAngleDeg: number;
    }[] = [];

    for (let step = 0; step < this.ring.length; step++) {
      const pt = this.ring[(startIdx + step) % this.ring.length];
      if (!seen.has(pt.nodeId)) {
        seen.add(pt.nodeId);
        chain.push({
          nodeId: pt.nodeId,
          keyHash,
          keyAngleDeg,
          vnodeAngleDeg: pt.angleDeg,
        });
        if (chain.length >= activeCount) break;
      }
    }

    return chain;
  }

  /**
   * Naive Modulo-N lookup (`hash % N`) used as the high-churn baseline during scaling.
   */
  lookupModuloNode(key: string): {
    nodeId: string;
    keyHash: number;
    keyAngleDeg: number;
  } | null {
    const active = this.getActiveNodes();
    if (active.length === 0) return null;
    const keyHash = murmurHash3(key);
    const target = active[keyHash % active.length];
    return {
      nodeId: target.id,
      keyHash,
      keyAngleDeg: hashToAngleDeg(keyHash),
    };
  }

  /**
   * Returns contiguous arc segments around the 360° perimeter for Polar Radar visualization.
   */
  getArcSegments(): RingArcSegment[] {
    if (this.ring.length === 0) return [];
    const segments: RingArcSegment[] = [];

    for (let i = 0; i < this.ring.length; i++) {
      const curr = this.ring[i];
      const next = this.ring[(i + 1) % this.ring.length];
      const node = this.nodes.get(curr.nodeId);
      segments.push({
        nodeId: curr.nodeId,
        color: node?.color ?? "#10B981",
        startAngle: curr.angleDeg,
        endAngle: next.angleDeg,
        vnodeIndex: curr.vnodeIndex,
      });
    }

    return segments;
  }

  addShard(customId?: string, vnodes = 32): RebalanceMigrationReport {
    const before = this.captureOwnershipSnapshot();
    const prevCount = Math.max(1, this.getActiveNodes().length);

    this.extraCounter += 1;
    const palette =
      EXTRA_SHARD_PALETTE[(this.extraCounter - 1) % EXTRA_SHARD_PALETTE.length];
    const id = customId?.trim() || `shard-node-${this.nodes.size + 1}`;

    this.nodes.set(id, {
      id,
      region: palette.region,
      color: palette.color,
      vnodes,
      healthy: true,
    });

    this.rebuildRing();
    const after = this.captureOwnershipSnapshot();
    const newCount = Math.max(1, this.getActiveNodes().length);

    let moved = 0;
    for (const key of this.probeKeys) {
      if (before.get(key) !== after.get(key)) {
        moved += 1;
      }
    }

    const report: RebalanceMigrationReport = {
      action: "ADD_SHARD",
      targetNodeId: id,
      activeShards: newCount,
      sampledKeys: this.probeKeys.length,
      migratedKeys: moved,
      migratedPct: Number(((moved / this.probeKeys.length) * 100).toFixed(1)),
      idealTheoryPct: Number(((1 / newCount) * 100).toFixed(1)),
      moduloBaselinePct: Number((((newCount - 1) / newCount) * 100).toFixed(1)),
    };

    this.lastMigration = report;
    return report;
  }

  removeShard(nodeId?: string): RebalanceMigrationReport | null {
    const active = this.getActiveNodes();
    if (active.length <= 2) {
      return null; // Keep at least 2 shards in the ring
    }

    const target =
      (nodeId && this.nodes.has(nodeId) ? nodeId : active[active.length - 1].id);

    const before = this.captureOwnershipSnapshot();
    const prevCount = active.length;

    this.nodes.delete(target);
    this.rebuildRing();

    const after = this.captureOwnershipSnapshot();
    const newCount = this.getActiveNodes().length;

    let moved = 0;
    for (const key of this.probeKeys) {
      if (before.get(key) !== after.get(key)) {
        moved += 1;
      }
    }

    const report: RebalanceMigrationReport = {
      action: "REMOVE_SHARD",
      targetNodeId: target,
      activeShards: newCount,
      sampledKeys: this.probeKeys.length,
      migratedKeys: moved,
      migratedPct: Number(((moved / this.probeKeys.length) * 100).toFixed(1)),
      idealTheoryPct: Number(((1 / prevCount) * 100).toFixed(1)),
      moduloBaselinePct: Number((((prevCount - 1) / prevCount) * 100).toFixed(1)),
    };

    this.lastMigration = report;
    return report;
  }

  resetTopology(): void {
    this.nodes.clear();
    this.extraCounter = 0;
    this.lastMigration = null;
    for (const shard of DEFAULT_SHARDS) {
      this.nodes.set(shard.id, { ...shard });
    }
    this.rebuildRing();
  }
}