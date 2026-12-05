import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { resetBoundedLoadStore } from "./balancer.js";
import { ConsistentHashRing } from "./ring.js";
import { MeridianRouterEngine } from "./router.js";

describe("MeridianRouterEngine Hot-Key Skew & Latency Protection", () => {
  let ring: ConsistentHashRing;
  let router: MeridianRouterEngine;

  beforeEach(async () => {
    await resetBoundedLoadStore();
    ring = new ConsistentHashRing();
    router = new MeridianRouterEngine(ring);
    router.chaos.baseLatencyMs = 4;
    router.chaos.epsilon = 0.25;
  });

  it("piles 100% of identical celebrity keys onto a single shard in UNBOUNDED_RING mode", async () => {
    const hotKey = "viral:drop:sneaker-001";

    await Promise.all(
      Array.from({ length: 16 }, () =>
        router.routeKeyRequest(hotKey, "UNBOUNDED_RING")
      )
    );

    const skew = router.getLoadSkewMetrics();
    assert.equal(skew.skewRatio, 4.0);
    assert.equal(router.stats.spilloverRedirects, 0);
  });

  it("spreads concurrent celebrity-key bursts across shards and cuts p99 latency in BOUNDED_RING mode", async () => {
    const hotKey = "viral:drop:sneaker-001";

    await Promise.all(
      Array.from({ length: 16 }, () =>
        router.routeKeyRequest(hotKey, "BOUNDED_RING")
      )
    );

    const skew = router.getLoadSkewMetrics();
    const latency = router.getLatencyPercentiles();

    assert.ok(
      skew.skewRatio <= 1.5,
      `Expected bounded skew <= 1.50x, got ${skew.skewRatio}x`
    );
    assert.ok(
      router.stats.spilloverRedirects >= 8,
      `Expected clockwise spillover redirects, got ${router.stats.spilloverRedirects}`
    );
    assert.ok(
      latency.p99 < 120,
      `Expected bounded p99 < 120ms, got ${latency.p99}ms`
    );
  });

  it("records per-shard share percentages summing to 100%", async () => {
    for (let i = 0; i < 20; i++) {
      await router.routeKeyRequest(`session:user:${i}`, "BOUNDED_RING");
    }

    const skew = router.getLoadSkewMetrics();
    const sumPct = skew.perShard.reduce((acc, s) => acc + s.sharePct, 0);
    assert.ok(Math.abs(sumPct - 100) <= 0.3);
  });
});