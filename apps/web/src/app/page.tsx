import Link from "next/link";
import { ArrowRight, Compass, Cpu, GitBranch } from "lucide-react";
import { HeroRingDuel } from "@/components/HeroRingDuel";

export default function HomePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 py-10 sm:px-6 lg:py-14">
      {/* Split Cartographic Hero */}
      <section className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#00E5A8]/35 bg-[#0B1622] px-3.5 py-1 font-mono-coord text-xs font-medium text-[#00E5A8]">
            <span className="h-2 w-2 rounded-full bg-[#00E5A8]" />
            STATEFUL PARTITIONING // BOUNDED-LOAD HASH RING
          </div>

          <h1 className="font-display text-4xl font-bold leading-[1.1] tracking-tight text-[#E6F1F8] sm:text-5xl">
            Uniform ring balance.
            <br />
            Zero hot-shard meltdowns.
            <br />
            <span className="text-[#00E5A8]">1/N Key Migration.</span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-[#9FB6C9] sm:text-lg">
            Naive <code className="font-mono-coord text-[#E6F1F8]">hash % N</code>{" "}
            partitioning reshuffles nearly 100% of keys during scaling, while
            standard consistent hashing still collapses when a single viral key
            floods one shard. <strong>Meridian</strong> pairs a{" "}
            <strong>32-bit MurmurHash3 virtual-node ring</strong> with{" "}
            <strong>atomic Redis Lua (1 + ε) bounded-load spillover</strong>.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/control-room"
              className="sonar-pill inline-flex items-center gap-2 bg-[#00E5A8] px-5 py-3 font-mono-coord text-xs font-bold uppercase tracking-wider text-[#060D14] hover:bg-[#00E5A8]"
            >
              Launch Polar Radar
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#mechanics"
              className="sonar-pill inline-flex items-center gap-2 bg-[#0B1622] px-5 py-3 font-mono-coord text-xs font-semibold uppercase tracking-wider text-[#E6F1F8]"
            >
              Ring Mechanics
            </a>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="sonar-subcard p-3.5">
              <div className="font-mono-coord text-xl font-bold text-[#00E5A8]">
                1 + ε
              </div>
              <div className="font-mono-coord text-[10px] uppercase tracking-wider text-[#6F899E]">
                BOUNDED SHARD CEILING
              </div>
            </div>
            <div className="sonar-subcard p-3.5">
              <div className="font-mono-coord text-xl font-bold text-[#38BDF8]">
                O(log V)
              </div>
              <div className="font-mono-coord text-[10px] uppercase tracking-wider text-[#6F899E]">
                BINARY SEARCH RING LOOKUP
              </div>
            </div>
            <div className="sonar-subcard p-3.5">
              <div className="font-mono-coord text-xl font-bold text-[#FBBF24]">
                ~1/N
              </div>
              <div className="font-mono-coord text-[10px] uppercase tracking-wider text-[#6F899E]">
                MINIMAL REBALANCE CHURN
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <HeroRingDuel />
        </div>
      </section>

      {/* Core Algorithmic Pillars */}
      <section id="mechanics" className="space-y-4">
        <div className="flex items-center justify-between border-b border-[#38BDF8]/15 pb-2 font-mono-coord text-xs">
          <span className="uppercase tracking-widest text-[#38BDF8]">
            SYSTEM MECHANICS // THREE GUARANTEES
          </span>
          <span className="text-[#6F899E]">MURMURHASH3 + REDIS LUA EVAL</span>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div className="sonar-panel p-5">
            <div className="flex items-center justify-between">
              <span className="rounded-full border border-[#00E5A8]/35 bg-[#00E5A8]/10 px-2.5 py-0.5 font-mono-coord text-[10px] font-semibold text-[#00E5A8]">
                01 // RING PLACEMENT
              </span>
              <Compass className="h-4 w-4 text-[#00E5A8]" />
            </div>
            <h3 className="mt-3 font-display text-lg font-bold text-[#E6F1F8]">
              32-Bit Vnode Hash Ring
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#9FB6C9]">
              Projects each physical shard across 32 deterministic{" "}
              <code className="font-mono-coord text-[#E6F1F8]">MurmurHash3</code>{" "}
              points on a{" "}
              <code className="font-mono-coord text-[#E6F1F8]">0..2³²−1</code>{" "}
              circle, ensuring uniform angular key ownership and{" "}
              <code className="font-mono-coord text-[#E6F1F8]">O(log V)</code>{" "}
              binary-search resolution.
            </p>
          </div>

          <div className="sonar-panel p-5">
            <div className="flex items-center justify-between">
              <span className="rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2.5 py-0.5 font-mono-coord text-[10px] font-semibold text-[#38BDF8]">
                02 // HOT-KEY DEFLECTION
              </span>
              <Cpu className="h-4 w-4 text-[#38BDF8]" />
            </div>
            <h3 className="mt-3 font-display text-lg font-bold text-[#E6F1F8]">
              Atomic Lua Bounded Loads
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#9FB6C9]">
              An atomic Redis <code className="font-mono-coord text-[#E6F1F8]">EVAL</code>{" "}
              script enforces{" "}
              <code className="font-mono-coord text-[#E6F1F8]">
                ceil((1 + ε) · load / N)
              </code>{" "}
              per shard. When a celebrity key saturates its primary node, excess
              requests step clockwise to the next healthy shard.
            </p>
          </div>

          <div className="sonar-panel p-5">
            <div className="flex items-center justify-between">
              <span className="rounded-full border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-2.5 py-0.5 font-mono-coord text-[10px] font-semibold text-[#FBBF24]">
                03 // ELASTIC SCALING
              </span>
              <GitBranch className="h-4 w-4 text-[#FBBF24]" />
            </div>
            <h3 className="mt-3 font-display text-lg font-bold text-[#E6F1F8]">
              Zero-Downtime Rebalancing
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#9FB6C9]">
              Adding or removing shards only remaps contiguous vnode slices
              bordering the changed node—migrating{" "}
              <code className="font-mono-coord text-[#E6F1F8]">~1/N</code> of
              keys instead of invalidating the entire cluster cache.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}