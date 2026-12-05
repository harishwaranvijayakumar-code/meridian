import "dotenv/config";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import {
  getStorageMode,
  initBoundedLoadStore,
  pingRedis,
  resetBoundedLoadStore,
} from "./balancer.js";
import { ConsistentHashRing } from "./ring.js";
import { MeridianRouterEngine } from "./router.js";

const PORT = Number(process.env.PORT ?? 4000);
const INSTANCE_ID = process.env.INSTANCE_ID ?? `meridian-${PORT}`;

const storageMode = initBoundedLoadStore();
const ring = new ConsistentHashRing();
const router = new MeridianRouterEngine(ring);

let trafficTimer: NodeJS.Timeout | null = null;
let trafficRps = 0;
let trafficEndsAt = 0;
let keySeq = 0;

function stopTrafficGenerator(): void {
  if (trafficTimer) {
    clearInterval(trafficTimer);
    trafficTimer = null;
  }
  trafficRps = 0;
  trafficEndsAt = 0;
}

function startTrafficGenerator(rps: number, durationSec: number): void {
  stopTrafficGenerator();
  if (rps <= 0) return;

  trafficRps = Math.min(180, Math.max(1, rps));
  trafficEndsAt = Date.now() + durationSec * 1000;

  const tickMs = 80;
  const batchSize = Math.max(1, Math.round((trafficRps * tickMs) / 1000));

  trafficTimer = setInterval(() => {
    if (Date.now() >= trafficEndsAt) {
      stopTrafficGenerator();
      return;
    }

    for (let i = 0; i < batchSize; i++) {
      keySeq += 1;
      const isHot = Math.random() < router.chaos.hotKeySkewProb;
      const key = isHot
        ? router.chaos.hotKeyName
        : `acct:session:${keySeq % 400}`;
      void router.routeKeyRequest(key);
    }
  }, tickMs);
}

const app = new Hono();

app.use(
  "*",
  cors({
    origin: "*",
    exposeHeaders: [
      "X-Meridian-Primary-Shard",
      "X-Meridian-Target-Shard",
      "X-Meridian-Spillover",
      "X-Meridian-Angle-Deg",
      "X-Meridian-Hops",
    ],
  })
);

app.get("/health", (c) => {
  return c.json({
    ok: true,
    service: "meridian-ring",
    instanceId: INSTANCE_ID,
    storage: getStorageMode(),
    activeShards: ring.getActiveNodes().length,
    latency: router.getLatencyPercentiles(),
    skew: router.getLoadSkewMetrics(),
    stats: router.stats,
  });
});

app.get("/ready", async (c) => {
  try {
    const ping = await pingRedis();
    return c.json({
      ready: true,
      storage: getStorageMode(),
      redisPingMs: ping.latencyMs,
    });
  } catch (err) {
    return c.json(
      {
        ready: false,
        storage: getStorageMode(),
        error: err instanceof Error ? err.message : "Redis readiness failed",
      },
      503
    );
  }
});

// Primary Bounded-Load Consistent Hashing Endpoint
app.all("/api/kv/:key", async (c) => {
  const key = c.req.param("key");
  const probe = await router.routeKeyRequest(key);

  c.header("X-Meridian-Primary-Shard", probe.primaryNodeId);
  c.header("X-Meridian-Target-Shard", probe.targetNodeId);
  c.header("X-Meridian-Spillover", String(probe.spilledOver));
  c.header("X-Meridian-Angle-Deg", String(probe.keyAngleDeg));
  c.header("X-Meridian-Hops", String(probe.hops));

  return c.json({ ok: true, probe });
});

// Unbounded Consistent Hashing Baseline (for A/B Hot-Key Skew Comparison)
app.all("/unbounded/kv/:key", async (c) => {
  const key = c.req.param("key");
  const probe = await router.routeKeyRequest(key, "UNBOUNDED_RING");

  c.header("X-Meridian-Primary-Shard", probe.primaryNodeId);
  c.header("X-Meridian-Target-Shard", probe.targetNodeId);
  c.header("X-Meridian-Spillover", "false");
  c.header("X-Meridian-Angle-Deg", String(probe.keyAngleDeg));

  return c.json({ ok: true, probe });
});

// Naive Modulo-N Baseline (for Rebalancing Key-Churn Comparison)
app.all("/modulo/kv/:key", async (c) => {
  const key = c.req.param("key");
  const probe = await router.routeKeyRequest(key, "MODULO_N");

  c.header("X-Meridian-Target-Shard", probe.targetNodeId);
  return c.json({ ok: true, probe });
});

// Dynamic Cluster Scaling: Add or Remove Shards with Key-Migration Telemetry
app.post("/admin/nodes/add", (c) => {
  const report = ring.addShard();
  return c.json({
    ok: true,
    migration: report,
    nodes: ring.getAllNodes(),
    arcs: ring.getArcSegments(),
  });
});

app.post("/admin/nodes/remove", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const nodeId = typeof body.nodeId === "string" ? body.nodeId : undefined;
  const report = ring.removeShard(nodeId);

  if (!report) {
    return c.json(
      { ok: false, error: "Minimum of 2 active shards required on ring" },
      400
    );
  }

  return c.json({
    ok: true,
    migration: report,
    nodes: ring.getAllNodes(),
    arcs: ring.getArcSegments(),
  });
});

// Tune Bounded-Load Epsilon, Viral Hot-Key Skew & Mode
app.post("/admin/chaos", async (c) => {
  const body = await c.req.json().catch(() => ({}));

  if (typeof body.epsilon === "number") {
    router.chaos.epsilon = Math.min(2.0, Math.max(0.05, body.epsilon));
  }
  if (typeof body.hotKeySkewProb === "number") {
    router.chaos.hotKeySkewProb = Math.min(
      0.95,
      Math.max(0, body.hotKeySkewProb)
    );
  }
  if (typeof body.baseLatencyMs === "number") {
    router.chaos.baseLatencyMs = Math.min(
      150,
      Math.max(1, body.baseLatencyMs)
    );
  }
  if (typeof body.boundedEnabled === "boolean") {
    router.chaos.boundedEnabled = body.boundedEnabled;
  }

  return c.json({ ok: true, chaos: router.chaos });
});

// Built-In Traffic Generator Control
app.post("/admin/traffic", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const rps = typeof body.rps === "number" ? body.rps : 0;
  const durationSec =
    typeof body.durationSec === "number" ? body.durationSec : 40;

  startTrafficGenerator(rps, durationSec);
  return c.json({
    ok: true,
    traffic: {
      rps: trafficRps,
      remainingSec: Math.max(0, Math.round((trafficEndsAt - Date.now()) / 1000)),
    },
  });
});

// Reset Ring Topology, Load Counters & Telemetry
app.post("/admin/reset", async (c) => {
  stopTrafficGenerator();
  ring.resetTopology();
  router.resetStats();
  await resetBoundedLoadStore();
  return c.json({ ok: true });
});

// Real-Time Server-Sent Events (SSE) Polar Radar Stream
app.get("/events", (c) => {
  return streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => {
      closed = true;
    });

    while (!closed) {
      const payload = {
        timestamp: Date.now(),
        instanceId: INSTANCE_ID,
        storage: getStorageMode(),
        nodes: ring.getAllNodes(),
        arcs: ring.getArcSegments(),
        migration: ring.getLastMigration(),
        skew: router.getLoadSkewMetrics(),
        latency: router.getLatencyPercentiles(),
        stats: router.stats,
        chaos: router.chaos,
        traffic: {
          rps: trafficRps,
          remainingSec: Math.max(
            0,
            Math.round((trafficEndsAt - Date.now()) / 1000)
          ),
        },
        probes: router.getRecentProbes(30),
      };

      await stream.writeSSE({
        event: "telemetry",
        data: JSON.stringify(payload),
      });

      await stream.sleep(250);
    }
  });
});

// Serve Static Next.js 15 Export in Single-Service Production Mode
app.use("/*", serveStatic({ root: "../web/out" }));
app.get("*", serveStatic({ path: "../web/out/index.html" }));

serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(
    `Meridian [${INSTANCE_ID}] listening on http://localhost:${PORT} (${storageMode})`
  );
});