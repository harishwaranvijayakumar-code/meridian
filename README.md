# Meridian

**Bounded-Load Consistent Hashing Ring & Atomic Redis Lua Spillover Router**

Partitioning stateful caches or session stores across a cluster introduces two classic failure modes:
1. **Scaling Cache Stampedes:** Naive `hash % N` routing reshuffles nearly `100%` of keys whenever a node is added or removed, invalidating warm caches across the entire cluster.
2. **Celebrity Hot-Key Meltdowns:** Standard consistent hashing solves key churn, but still collapses when a viral "celebrity key" floods a single shard—saturating its queue while neighboring shards sit idle.

**Meridian** solves both problems by pairing a **32-bit `MurmurHash3` virtual-node ring** (`32` vnodes per physical shard) with an **atomic Redis Lua `(1 + ε)` bounded-load spillover regulator** (`ACQUIRE_BOUNDED_SLOT_LUA`) that deterministically deflects excess hot-key traffic clockwise once a primary shard reaches its concurrency ceiling.

---

## Table of Contents

1. [System Architecture](#system-architecture)
2. [Core Mechanisms & Algorithmic Design](#core-mechanisms--algorithmic-design)
3. [Controlled Hot-Key Skew & Scaling Benchmarks](#controlled-hot-key-skew--scaling-benchmarks)
4. [Polar Radar Control Deck UI](#polar-radar-control-deck-ui)
5. [HTTP API Reference & Diagnostic Headers](#http-api-reference--diagnostic-headers)
6. [Repository Structure](#repository-structure)
7. [Local Development, Testing & Verification](#local-development-testing--verification)
8. [Single-Service Production Deployment (Render)](#single-service-production-deployment-render)

---

## System Architecture

Meridian is built as a TypeScript monorepo (`@meridian/proxy` + `@meridian/web`) that compiles into a **single unified Node.js service**. In production, the Hono ring router serves the statically exported Next.js 15 Polar Radar UI alongside `/api/kv/:key` routing, live cluster scaling endpoints, and a `250 ms` Server-Sent Events (`/events`) telemetry stream.

```text
                                  ┌───────────────────────────────────────────────────┐
                                  │             Upstash Redis (Lua Engine)            │
                                  │  • meridian:load:total         (Cluster In-Flight)│
                                  │  • meridian:load:shard:<id>    (Per-Shard Load)   │
                                  └─────────────────────────▲─────────────────────────┘
                                                            │ Atomic EVAL (Acquire / Release)
┌──────────────────────┐          ┌─────────────────────────┴─────────────────────────┐
│   Incoming KV Reads  │          │               Meridian Ring Router                │
│  (GET /api/kv/:key)  ├─────────►│  1. 32-Bit MurmurHash3 -> 0°–360° Polar Angle     │
└──────────────────────┘          │  2. O(log V) Binary Search -> Clockwise Chain     │
                                  │  3. Lua (1 + ε) Ceiling Check & Spillover Hop     │
                                  └───────┬─────────────────┬─────────────────┬───────┘
                                          │                 │                 │
                       Below Ceiling      │                 │                 │  Primary Shard
                       (0 Hops)           │                 │                 │  At Ceiling
                                          ▼                 ▼                 ▼
                                 ┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
                                 │  Primary Shard  │ │ Clockwise Next  │ │  Vnode Rebalance│
                                 │  (Direct Hit)   │ │ Healthy Shard   │ │ (~1/N Key Move) │
                                 └────────┬────────┘ └────────┬────────┘ └─────────────────┘
                                          │                   │
┌──────────────────────┐          ┌───────▼───────────────────▼───────────────────────┐
│  Polar Radar Deck    │◄── SSE ──┤           Telemetry Ring Buffer (/events)         │
│  (Next.js 15 UI)     │  250 ms  │  • 360° vnode arcs, radial beams & skew gauges    │
└──────────────────────┘          └───────────────────────────────────────────────────┘
```

---

## Core Mechanisms & Algorithmic Design

### 1. 32-Bit `MurmurHash3` Vnode Ring (`apps/proxy/src/ring.ts`)
* **Uniform `0..2³² − 1` Angular Placement:** Every physical shard is projected onto `32` deterministic virtual node positions (`murmurHash3("${nodeId}#vnode-${v}")`) mapped across `000.0°–360.0°`.
* **`O(log V)` Clockwise Candidate Chain:** `lookupClockwiseChain(key)` performs a lower-bound binary search over the sorted vnode ring and collects distinct physical shards in clockwise encounter order.
* **Zero-Downtime Elastic Scaling:** Adding or removing shards via `/admin/nodes/add` or `/admin/nodes/remove` only remaps contiguous vnode slices bordering the modified shard—migrating `~1/N` of keys while computing live key movement against a `Modulo-N` baseline.

### 2. Atomic Redis Lua Bounded-Load Regulator (`apps/proxy/src/balancer.ts`)
Inspired by Google's *Consistent Hashing with Bounded Loads* (Mirrokni et al.), Meridian enforces a strict concurrency cap per shard inside a single atomic Redis `EVAL` round-trip (`ACQUIRE_BOUNDED_SLOT_LUA`):
* **Dynamic Capacity Ceiling:**
  $$\text{cap} = \max\left(1,\ \left\lceil \frac{(1 + \varepsilon) \cdot (\text{totalInFlight} + 1)}{N} \right\rceil\right)$$
* **Clockwise Spillover Probing:** The Lua script iterates through the clockwise candidate chain, claims the first shard with `activeLoad < cap`, atomically increments `meridian:load:shard:<chosen>` and `meridian:load:total` with `15s` safety TTLs, and decrements both via `RELEASE_BOUNDED_SLOT_LUA` upon request completion.
* **Zero-Config Local Fallback:** When Upstash Redis credentials are omitted, Meridian automatically runs an in-memory atomic equivalent (`memory-fallback`) with identical spillover math.

### 3. M/M/1 Queue Saturation & Skew Telemetry (`apps/proxy/src/router.ts`)
Tracks real-time **Peak-to-Average Shard Load Skew** (`maxHits / avgHits`), per-shard traffic share against the `(1 + ε)` ceiling, clockwise hop counts, and sliding-window `p50` / `p95` / `p99` tail latencies across `BOUNDED_RING`, `UNBOUNDED_RING`, and `MODULO_N` routing modes.

---

## Controlled Hot-Key Skew & Scaling Benchmarks

The reproducible benchmark harness (`experiments/run-benchmark.ts`) launches an isolated Meridian server on port `4097` and executes two quantitative evaluations:

### 1. Viral Celebrity-Key Storm (`200` Reqs · `16` Concurrent Workers · `4` Shards · `75%` Single-Key Skew · `ε = 0.25`)

| Routing Strategy | Requests | Peak/Avg Shard Skew | Max Shard Concurrency | Clockwise Spillovers | `p50` RTT | `p95` RTT | `p99` RTT |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Unbounded Hash Ring** (`/unbounded/kv/:key`) | 200 | **3.18x** | 16 | 0 | 495 ms | 500 ms | 504 ms |
| **Meridian Bounded (`1 + ε = 1.25`)** (`/api/kv/:key`) | **200** | **1.14x** | **5** | **112** | **28 ms** | **75 ms** | **76 ms** |

### 2. Zero-Downtime Cluster Scaling Churn (`4 → 5` Shards · `1,000` Sampled Keys)

| Partitioner | Keys Remapped | Key Churn (%) | Theoretical Ideal (`1/N`) |
| :--- | :---: | :---: | :---: |
| **Naive Modulo-N (`hash % N`)** | 800 / 1,000 | **80.0%** | — |
| **Meridian 32-Vnode Ring** | **195 / 1,000** | **19.5%** | 20.0% |

### Key Findings
* **85% `p99` Tail Latency Reduction (`504 ms → 76 ms`):** Under a 75% viral hot-key storm, unbounded consistent hashing piled all 16 concurrent workers onto a single shard (`3.18x` skew, `504 ms` `p99`). Meridian deflected `112` overflow requests clockwise at the Lua gate, capping max shard concurrency at `5` and flattening skew to `1.14x`.
* **4.1× Lower Rebalancing Key Churn (`80.0% → 19.5%`):** Scaling from 4 to 5 shards migrated `19.5%` of keys—tracking within `0.5%` of the theoretical `1/5 = 20.0%` optimum while avoiding the `80.0%` cache invalidation storm of `Modulo-N`.

---

## Polar Radar Control Deck UI

The frontend (`apps/web`) features a **Bathymetric Polar Sonar & Cartographic Telemetry** aesthetic (`#060D14` abyssal navigation grid, concentric polar degree reticles, and tabular monospace coordinates) streamed over Server-Sent Events (`/events`, `250 ms` cadence):

1. **Celebrity Key Storm Duel (`HeroRingDuel.tsx`):** One-click 28-request hot-key storm on the landing page comparing **Unbounded Hot-Key Storm** against **Bounded-Load (`1 + ε`) Storm** directly on the 360° Polar Ring.
2. **360° Interactive Polar Hash Ring (`PolarHashRing.tsx`):** Renders all `N × 32` `MurmurHash3` vnode arc segments around a `000°–360°` compass dial, firing radial lookup beams from `(0, 0)` to each key's hashed angle and drawing dashed coral spillover arcs clockwise whenever a hot shard reaches capacity.
3. **Shard Thermal & Scaling Deck (`ShardThermalDeck.tsx`):** Displays per-shard traffic share bars with a live `(1 + ε)` yellow threshold marker, `p50`/`p95`/`p99` latency pills, and real-time key migration percentages whenever you click **+ Add Shard** or **− Kill Shard**.
4. **Live Polar Coordinate & Hop Log (`ControlRoom.tsx`):** Filter wire probes by `ALL`, `SPILLOVER`, `DIRECT`, or `HOT KEY`, freeze the SSE stream, or click any row to inspect exact polar angle, hop count, and shard load vs. capacity ceiling.

---

## HTTP API Reference & Diagnostic Headers

### Routing, Topology Scaling & Telemetry Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `ALL` | `/api/kv/:key` | Routes `:key` via the 32-vnode ring with Atomic Lua `(1 + ε)` bounded-load spillover |
| `ALL` | `/unbounded/kv/:key` | Routes `:key` via standard consistent hashing without bounded-load protection (A/B baseline) |
| `ALL` | `/modulo/kv/:key` | Routes `:key` via naive `hash % N` partitioning |
| `POST` | `/admin/nodes/add` | Adds a new shard (`32` vnodes) to the ring and returns exact key migration vs. Modulo-N |
| `POST` | `/admin/nodes/remove` | Removes a shard from the ring (`min 2` shards) and returns key migration telemetry |
| `POST` | `/admin/chaos` | Dynamically updates `epsilon`, `hotKeySkewProb`, `baseLatencyMs`, and `boundedEnabled` |
| `POST` | `/admin/traffic` | Starts or stops the built-in concurrent KV workload generator (`0–180 req/s`) |
| `POST` | `/admin/reset` | Resets ring topology to 4 default shards, clears Redis/memory counters, and resets stats |
| `GET` | `/events` | Server-Sent Events (`text/event-stream`) streaming vnode arcs, skew metrics, and radial probes |
| `GET` | `/health` | Liveness probe returning active shard count, skew ratio, latency percentiles, and storage mode |
| `GET` | `/ready` | Readiness probe verifying live Upstash Redis connectivity (`PING` round-trip latency) |

### Wire Diagnostic Headers

Every response from `/api/kv/:key` exposes custom routing headers:

| Header | Example Value | Meaning |
| :--- | :--- | :--- |
| `X-Meridian-Primary-Shard` | `shard-boreal` | Primary shard owning the key's hashed angle on the ring |
| `X-Meridian-Target-Shard` | `shard-cygnus` | Final shard serving the request (differs from primary on spillover) |
| `X-Meridian-Spillover` | `true` | `true` when bounded-load `(1 + ε)` deflected the request clockwise |
| `X-Meridian-Angle-Deg` | `142.85` | Deterministic `32-bit` `MurmurHash3` angular coordinate (`0°–360°`) |
| `X-Meridian-Hops` | `1` | Number of clockwise shard hops taken to find a node below capacity ceiling |

---

## Repository Structure

```text
meridian/
├── .github/
│   └── workflows/
│       └── ci.yml                 # Automated typecheck, unit/concurrency tests & static UI build
├── apps/
│   ├── proxy/                     # @meridian/proxy — Hono ring router, Lua balancer & node:test suite
│   │   ├── src/
│   │   │   ├── ring.ts            # 32-bit MurmurHash3, vnode ring & key-migration tracker
│   │   │   ├── ring.test.ts       # Hash determinism, clockwise chain & 1/N scaling churn tests
│   │   │   ├── balancer.ts        # Atomic Upstash Redis Lua (1 + ε) bounded-load regulator
│   │   │   ├── balancer.test.ts   # Ceiling spillover, counter release & unbounded mode tests
│   │   │   ├── router.ts          # Polar probe tracer, M/M/1 saturation model & skew metrics
│   │   │   ├── router.test.ts     # Hot-key pileup vs. bounded spillover & p99 latency tests
│   │   │   └── index.ts           # Hono server, SSE polar radar stream & static UI host
│   │   ├── .env.example           # Environment variable template
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── web/                       # @meridian/web — Next.js 15 static Polar Radar UI
│       ├── src/
│       │   ├── app/
│       │   │   ├── control-room/  # Live Polar Radar Deck route (/control-room)
│       │   │   ├── globals.css    # Bathymetric sonar grid & radial beam pulse animations
│       │   │   ├── layout.tsx     # Plus Jakarta Sans + IBM Plex Mono typography & Navbar
│       │   │   └── page.tsx       # Landing showcase & ring mechanics specification (/)
│       │   ├── components/
│       │   │   ├── ControlRoom.tsx
│       │   │   ├── HeroRingDuel.tsx
│       │   │   ├── Navbar.tsx
│       │   │   ├── PolarHashRing.tsx
│       │   │   └── ShardThermalDeck.tsx
│       │   └── types/
│       │       └── telemetry.ts
│       ├── next.config.ts         # Static export configuration (output: "export")
│       └── package.json
├── experiments/
│   ├── run-benchmark.ts           # 200-req hot-key skew & 4->5 shard scaling churn benchmark
│   └── results.json               # Structured JSON benchmark report
├── package.json                   # Root npm workspaces & orchestration scripts
├── render.yaml                    # Single-service Render deployment blueprint
└── tsconfig.json                  # Root TypeScript configuration for benchmark scripts
```

---

## Local Development, Testing & Verification

### 1. Install Dependencies
```bash
npm install
```

### 2. Optional: Configure Upstash Redis
Meridian works out of the box with an in-memory atomic regulator (`memory-fallback`). To run against distributed Upstash Redis Lua scripts, copy `apps/proxy/.env.example` to `apps/proxy/.env`:

```env
PORT=4000
INSTANCE_ID=meridian-local-1
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your-upstash-rest-token
```

### 3. Run Typechecks, Unit Tests & Skew/Scaling Benchmark
```bash
# Typecheck both @meridian/proxy and @meridian/web workspaces
npm run typecheck

# Run all 9 unit & concurrency tests (MurmurHash3 Ring, Lua Balancer, Router)
npm test

# Run the 200-req hot-key storm & 4->5 shard scaling churn benchmark
npm run benchmark
```

### 4. Build & Launch Unified Server
```bash
# Export Next.js static bundle into apps/web/out
npm run build

# Start Hono ring router + Polar Radar UI on http://localhost:4000
npm start
```
* **Ring Mechanics & 28-Req Celebrity Key Duel:** `http://localhost:4000/`
* **Live Polar Radar Control Deck:** `http://localhost:4000/control-room`

---

## Single-Service Production Deployment (Render)

Meridian deploys as a **single Render Web Service** using `render.yaml`:

1. Create an empty public GitHub repository named `meridian` (without default `README` or `.gitignore`) and push `main`.
2. Verify the **Meridian CI** workflow passes under your GitHub repository's **Actions** tab.
3. In Render, create a **New Web Service** (or **New Blueprint Instance** pointing to `render.yaml`):
   * **Runtime:** `Node`
   * **Build Command:** `npm install && npm run build`
   * **Start Command:** `npm start`
   * **Health Check Path:** `/health`
4. Add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` under **Environment Variables** in the Render dashboard. Once live, the Navbar status pill switches from `LOCAL RING` to `UPSTASH LUA`.