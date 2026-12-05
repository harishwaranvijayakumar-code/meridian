import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  acquireBoundedSlot,
  getActiveLoadSnapshot,
  releaseBoundedSlot,
  resetBoundedLoadStore,
} from "./balancer.js";

describe("Atomic Bounded-Load (1 + epsilon) Spillover Regulator", () => {
  const candidates = ["shard-a", "shard-b", "shard-c", "shard-d"];

  beforeEach(async () => {
    await resetBoundedLoadStore();
  });

  it("spills excess concurrent hot-key traffic clockwise once primary shard hits ceil((1 + e) * load / N)", async () => {
    const epsilon = 0.25;

    // Req 1: total=0 -> cap=ceil(1.25 * 1 / 4)=1 -> claims shard-a (load 1)
    const r1 = await acquireBoundedSlot(candidates, epsilon, true);
    assert.equal(r1.selectedNodeId, "shard-a");
    assert.equal(r1.spilledOver, false);
    assert.equal(r1.hops, 0);

    // Req 2: total=1 -> cap=ceil(1.25 * 2 / 4)=1 -> shard-a full (1), spills to shard-b
    const r2 = await acquireBoundedSlot(candidates, epsilon, true);
    assert.equal(r2.selectedNodeId, "shard-b");
    assert.equal(r2.spilledOver, true);
    assert.equal(r2.hops, 1);

    // Req 3: total=2 -> cap=ceil(1.25 * 3 / 4)=1 -> spills to shard-c
    const r3 = await acquireBoundedSlot(candidates, epsilon, true);
    assert.equal(r3.selectedNodeId, "shard-c");
    assert.equal(r3.spilledOver, true);
    assert.equal(r3.hops, 2);

    // Req 4: total=3 -> cap=ceil(1.25 * 4 / 4)=2 -> shard-a (1 < 2) accepts directly
    const r4 = await acquireBoundedSlot(candidates, epsilon, true);
    assert.equal(r4.selectedNodeId, "shard-a");
    assert.equal(r4.spilledOver, false);
    assert.equal(r4.shardLoad, 2);

    // Req 5: total=4 -> cap=ceil(1.25 * 5 / 4)=2 -> shard-a at ceiling (2), spills to shard-b
    const r5 = await acquireBoundedSlot(candidates, epsilon, true);
    assert.equal(r5.selectedNodeId, "shard-b");
    assert.equal(r5.spilledOver, true);
    assert.equal(r5.hops, 1);
  });

  it("releases active shard counters cleanly upon request completion", async () => {
    const slot = await acquireBoundedSlot(candidates, 0.25, true);
    assert.equal(getActiveLoadSnapshot(candidates)[slot.selectedNodeId], 1);

    await releaseBoundedSlot(slot.selectedNodeId, true);
    assert.equal(getActiveLoadSnapshot(candidates)[slot.selectedNodeId], 0);
  });

  it("pins all identical keys onto the primary shard when bounded mode is disabled", async () => {
    const results = await Promise.all([
      acquireBoundedSlot(candidates, 0.25, false),
      acquireBoundedSlot(candidates, 0.25, false),
      acquireBoundedSlot(candidates, 0.25, false),
    ]);

    for (const r of results) {
      assert.equal(r.selectedNodeId, "shard-a");
      assert.equal(r.spilledOver, false);
      assert.equal(r.hops, 0);
    }
  });
});