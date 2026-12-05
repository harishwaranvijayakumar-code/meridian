import { Redis } from "@upstash/redis";

export interface LeaseAcquisitionResult {
  selectedNodeId: string;
  primaryNodeId: string;
  spilledOver: boolean;
  hops: number;
  shardLoad: number;
  capacityCeiling: number;
  totalClusterLoad: number;
}

const TOTAL_LOAD_KEY = "meridian:load:total";
const SHARD_LOAD_PREFIX = "meridian:load:shard:";
const LOAD_TTL_SEC = 15;

// Atomic Redis Lua Script implementing Consistent Hashing with Bounded Loads (Mirrokni et al.):
// Capacity ceiling c = ceil((1 + epsilon) * (totalInFlight + 1) / numCandidates)
// Walks clockwise through candidate shards and claims the first node strictly below `c`.
const ACQUIRE_BOUNDED_SLOT_LUA = `
local totalKey = KEYS[1]
local shardPrefix = ARGV[1]
local epsilon = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local numShards = tonumber(ARGV[4])

local total = tonumber(redis.call("GET", totalKey) or "0")
if total < 0 then total = 0 end

local cap = math.ceil((1.0 + epsilon) * (total + 1) / math.max(1, numShards))
if cap < 1 then cap = 1 end

local chosen = ARGV[5]
local chosenIdx = 1

for i = 1, numShards do
  local candidate = ARGV[4 + i]
  local load = tonumber(redis.call("GET", shardPrefix .. candidate) or "0")
  if load < 0 then load = 0 end
  if load < cap then
    chosen = candidate
    chosenIdx = i
    break
  end
end

local newShardLoad = redis.call("INCR", shardPrefix .. chosen)
redis.call("EXPIRE", shardPrefix .. chosen, ttl)

local newTotal = redis.call("INCR", totalKey)
redis.call("EXPIRE", totalKey, ttl)

return { chosen, tostring(chosenIdx - 1), tostring(newShardLoad), tostring(cap), tostring(newTotal) }
`;

const RELEASE_BOUNDED_SLOT_LUA = `
local totalKey = KEYS[1]
local shardKey = KEYS[2]

local s = tonumber(redis.call("GET", shardKey) or "0")
if s > 0 then
  redis.call("DECR", shardKey)
end

local t = tonumber(redis.call("GET", totalKey) or "0")
if t > 0 then
  redis.call("DECR", totalKey)
end

return 1
`;

let redisClient: Redis | null = null;
let storageMode: "upstash-redis" | "memory-fallback" = "memory-fallback";

// In-memory atomic fallback state
let memTotalLoad = 0;
const memShardLoads = new Map<string, number>();

export function initBoundedLoadStore(): "upstash-redis" | "memory-fallback" {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (url && token) {
    redisClient = new Redis({ url, token });
    storageMode = "upstash-redis";
  } else {
    redisClient = null;
    storageMode = "memory-fallback";
  }
  return storageMode;
}

export function getStorageMode(): "upstash-redis" | "memory-fallback" {
  return storageMode;
}

export async function pingRedis(): Promise<{ ok: boolean; latencyMs: number }> {
  if (!redisClient) {
    return { ok: true, latencyMs: 0 };
  }
  const t0 = performance.now();
  await redisClient.ping();
  return { ok: true, latencyMs: Math.round(performance.now() - t0) };
}

/**
 * Acquires a bounded-load slot along the clockwise candidate shard chain.
 * If `boundedEnabled` is false, forces routing onto `candidateNodeIds[0]` (standard consistent hash).
 */
export async function acquireBoundedSlot(
  candidateNodeIds: string[],
  epsilon: number,
  boundedEnabled = true
): Promise<LeaseAcquisitionResult> {
  const primaryNodeId = candidateNodeIds[0];

  if (!boundedEnabled || candidateNodeIds.length <= 1) {
    const load = incrementDirectLoad(primaryNodeId);
    return {
      selectedNodeId: primaryNodeId,
      primaryNodeId,
      spilledOver: false,
      hops: 0,
      shardLoad: load,
      capacityCeiling: Number.POSITIVE_INFINITY,
      totalClusterLoad: memTotalLoad,
    };
  }

  if (redisClient) {
    const res = (await redisClient.eval(
      ACQUIRE_BOUNDED_SLOT_LUA,
      [TOTAL_LOAD_KEY],
      [
        SHARD_LOAD_PREFIX,
        String(epsilon),
        String(LOAD_TTL_SEC),
        String(candidateNodeIds.length),
        ...candidateNodeIds,
      ]
    )) as [string, string, string, string, string];

    const selectedNodeId = res[0];
    const hops = Number(res[1]);
    const shardLoad = Number(res[2]);
    const capacityCeiling = Number(res[3]);
    const totalClusterLoad = Number(res[4]);

    // Mirror active load locally for fast telemetry snapshots
    memShardLoads.set(selectedNodeId, shardLoad);
    memTotalLoad = totalClusterLoad;

    return {
      selectedNodeId,
      primaryNodeId,
      spilledOver: selectedNodeId !== primaryNodeId,
      hops,
      shardLoad,
      capacityCeiling,
      totalClusterLoad,
    };
  }

  // In-memory atomic implementation matching Lua semantics
  const numShards = Math.max(1, candidateNodeIds.length);
  const cap = Math.max(
    1,
    Math.ceil(((1 + epsilon) * (memTotalLoad + 1)) / numShards)
  );

  let chosen = primaryNodeId;
  let hops = 0;

  for (let i = 0; i < candidateNodeIds.length; i++) {
    const candidate = candidateNodeIds[i];
    const load = memShardLoads.get(candidate) ?? 0;
    if (load < cap) {
      chosen = candidate;
      hops = i;
      break;
    }
  }

  const nextShardLoad = (memShardLoads.get(chosen) ?? 0) + 1;
  memShardLoads.set(chosen, nextShardLoad);
  memTotalLoad += 1;

  return {
    selectedNodeId: chosen,
    primaryNodeId,
    spilledOver: chosen !== primaryNodeId,
    hops,
    shardLoad: nextShardLoad,
    capacityCeiling: cap,
    totalClusterLoad: memTotalLoad,
  };
}

function incrementDirectLoad(nodeId: string): number {
  const next = (memShardLoads.get(nodeId) ?? 0) + 1;
  memShardLoads.set(nodeId, next);
  memTotalLoad += 1;
  return next;
}

export async function releaseBoundedSlot(
  nodeId: string,
  boundedEnabled = true
): Promise<void> {
  const curr = memShardLoads.get(nodeId) ?? 0;
  memShardLoads.set(nodeId, Math.max(0, curr - 1));
  memTotalLoad = Math.max(0, memTotalLoad - 1);

  if (redisClient && boundedEnabled) {
    await redisClient.eval(
      RELEASE_BOUNDED_SLOT_LUA,
      [TOTAL_LOAD_KEY, `${SHARD_LOAD_PREFIX}${nodeId}`],
      []
    );
  }
}

export function getActiveLoadSnapshot(
  nodeIds: string[]
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of nodeIds) {
    out[id] = memShardLoads.get(id) ?? 0;
  }
  return out;
}

export async function resetBoundedLoadStore(): Promise<void> {
  memTotalLoad = 0;
  memShardLoads.clear();

  if (redisClient) {
    const keys = await redisClient.keys("meridian:*");
    if (keys.length > 0) {
      await redisClient.del(...keys);
    }
  }
}