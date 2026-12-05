import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ConsistentHashRing, hashToAngleDeg, murmurHash3 } from "./ring.js";

describe("32-Bit MurmurHash3 Consistent-Hashing Ring", () => {
  let ring: ConsistentHashRing;

  beforeEach(() => {
    ring = new ConsistentHashRing();
  });

  it("maps keys deterministically to 32-bit hashes and [0, 360) polar angles", () => {
    const h1 = murmurHash3("viral:drop:sneaker-001");
    const h2 = murmurHash3("viral:drop:sneaker-001");
    assert.equal(h1, h2);
    assert.ok(h1 >= 0 && h1 <= 0xffffffff);

    const angle = hashToAngleDeg(h1);
    assert.ok(angle >= 0 && angle < 360);
  });

  it("returns all active shards in distinct clockwise encounter order", () => {
    const chain = ring.lookupClockwiseChain("acct:session:42");
    assert.equal(chain.length, 4);

    const uniqueShards = new Set(chain.map((c) => c.nodeId));
    assert.equal(uniqueShards.size, 4);
  });

  it("migrates ~1/N keys when adding or removing a shard vs. high Modulo-N churn", () => {
    // Scaling 4 -> 5 shards: ideal theoretical movement is 20.0% vs 80.0% Modulo-N
    const addReport = ring.addShard("shard-echo", 32);
    assert.equal(addReport.activeShards, 5);
    assert.equal(addReport.idealTheoryPct, 20.0);
    assert.equal(addReport.moduloBaselinePct, 80.0);
    assert.ok(
      addReport.migratedPct >= 14 && addReport.migratedPct <= 27,
      `Expected ~20% key migration on 4->5 scale, got ${addReport.migratedPct}%`
    );

    // Scaling 5 -> 4 shards: removing a shard only remaps its ~20% vnode slices
    const removeReport = ring.removeShard("shard-echo");
    assert.ok(removeReport !== null);
    assert.equal(removeReport.activeShards, 4);
    assert.ok(
      removeReport.migratedPct >= 14 && removeReport.migratedPct <= 27,
      `Expected ~20% key migration on 5->4 scale, got ${removeReport.migratedPct}%`
    );
  });
});