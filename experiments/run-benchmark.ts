import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BENCH_PORT = 4097;
const BASE_URL = `http://127.0.0.1:${BENCH_PORT}`;
const TOTAL_REQUESTS = 200;
const CONCURRENCY = 16;
const HOT_KEY_PROB = 0.75;
const HOT_KEY = "viral:drop:sneaker-001";

interface HotKeyBenchmarkRow {
  strategy: string;
  requests: number;
  peakAvgSkewRatio: number;
  maxShardConcurrency: number;
  spilloverRedirects: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
}

async function waitForServer(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // Server booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for Meridian server at ${url}`);
}

async function runStorm(
  label: string,
  routePrefix: string,
  boundedEnabled: boolean
): Promise<HotKeyBenchmarkRow> {
  await fetch(`${BASE_URL}/admin/reset`, { method: "POST" });
  await fetch(`${BASE_URL}/admin/chaos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      epsilon: 0.25,
      hotKeySkewProb: HOT_KEY_PROB,
      baseLatencyMs: 6,
      boundedEnabled,
    }),
  });

  let cursor = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= TOTAL_REQUESTS) break;

      const isHot = idx % 4 !== 0; // Deterministic 75% celebrity key traffic
      const key = isHot ? HOT_KEY : `acct:session:${idx}`;
      const res = await fetch(
        `${BASE_URL}${routePrefix}/${encodeURIComponent(key)}`
      );
      await res.arrayBuffer();
    }
  });

  await Promise.all(workers);

  const healthRes = await fetch(`${BASE_URL}/health`);
  const health = await healthRes.json();

  return {
    strategy: label,
    requests: health.stats.totalRequests,
    peakAvgSkewRatio: health.skew.skewRatio,
    maxShardConcurrency: health.stats.maxObservedShardConcurrency,
    spilloverRedirects: health.stats.spilloverRedirects,
    p50LatencyMs: health.latency.p50,
    p95LatencyMs: health.latency.p95,
    p99LatencyMs: health.latency.p99,
  };
}

async function main() {
  const proxyEntry = resolve("apps/proxy/src/index.ts");
  const serverProc = spawn(process.execPath, ["--import", "tsx", proxyEntry], {
    env: {
      ...process.env,
      PORT: String(BENCH_PORT),
      INSTANCE_ID: "meridian-bench",
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
    },
    stdio: "ignore",
  });

  try {
    await waitForServer(BASE_URL);

    console.log(
      `\nRunning Phase A: Unbounded Consistent Ring (${TOTAL_REQUESTS} reqs, ${CONCURRENCY} workers, 75% viral hot-key skew)...`
    );
    const unbounded = await runStorm(
      "Unbounded Hash Ring",
      "/unbounded/kv",
      false
    );

    console.log(
      `Running Phase B: Meridian Bounded-Load Ring 1+ε=1.25 (${TOTAL_REQUESTS} reqs, ${CONCURRENCY} workers, 75% viral hot-key skew)...\n`
    );
    const bounded = await runStorm(
      "Meridian Bounded (1+ε)",
      "/api/kv",
      true
    );

    console.log(
      `=== HOT-KEY SKEW & TAIL-LATENCY BENCHMARK (${TOTAL_REQUESTS} Reqs · 4 Shards · 75% Viral Key Skew) ===\n`
    );
    console.table([unbounded, bounded]);

    // Measure 4 -> 5 Shard Scaling Key Movement across 1,000 keys
    await fetch(`${BASE_URL}/admin/reset`, { method: "POST" });
    const scaleRes = await fetch(`${BASE_URL}/admin/nodes/add`, {
      method: "POST",
    });
    const scaleData = await scaleRes.json();
    const migration = scaleData.migration;

    console.log(
      `=== ZERO-DOWNTIME SCALING CHURN (4 -> 5 Shards · ${migration.sampledKeys} Keys) ===\n`
    );
    console.table([
      {
        partitioner: "Naive Modulo-N (hash % N)",
        keysMoved: Math.round(
          (migration.moduloBaselinePct / 100) * migration.sampledKeys
        ),
        keyChurnPct: `${migration.moduloBaselinePct}%`,
      },
      {
        partitioner: "Meridian 32-Vnode Ring",
        keysMoved: migration.migratedKeys,
        keyChurnPct: `${migration.migratedPct}%`,
      },
    ]);

    const p99DropPct =
      unbounded.p99LatencyMs > 0
        ? Math.round(
            ((unbounded.p99LatencyMs - bounded.p99LatencyMs) /
              unbounded.p99LatencyMs) *
              100
          )
        : 0;

    console.log(
      `Summary: Bounded-Load (1 + ε) cut peak/avg shard skew from ${unbounded.peakAvgSkewRatio}x to ${bounded.peakAvgSkewRatio}x and reduced p99 tail latency by ${p99DropPct}% (${unbounded.p99LatencyMs}ms -> ${bounded.p99LatencyMs}ms) via ${bounded.spilloverRedirects} clockwise Lua spillovers. Scaling 4 -> 5 shards migrated only ${migration.migratedPct}% of keys vs. ${migration.moduloBaselinePct}% under Modulo-N.`
    );

    const outPath = resolve("experiments/results.json");
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          config: {
            totalRequests: TOTAL_REQUESTS,
            concurrency: CONCURRENCY,
            hotKeySkewProb: HOT_KEY_PROB,
            epsilon: 0.25,
          },
          unbounded,
          bounded,
          scalingMigration: migration,
        },
        null,
        2
      )
    );
    console.log(`Saved structured report to experiments/results.json\n`);
  } finally {
    serverProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});