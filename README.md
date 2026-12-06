# Meridian · [Try Meridian](https://meridian-w4en.onrender.com)

[![Meridian CI](https://img.shields.io/github/actions/workflow/status/harishwaranvijayakumar-code/meridian/ci.yml?style=for-the-badge&label=Meridian%20CI)](https://github.com/harishwaranvijayakumar-code/meridian/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Router](https://img.shields.io/badge/Router-Hono-E36002?style=for-the-badge&logo=hono&logoColor=white)](https://hono.dev/)
[![Polar Radar UI](https://img.shields.io/badge/Polar%20Radar%20UI-Next.js%2015-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![State](https://img.shields.io/badge/State-Upstash%20Redis%20Lua-00E9A3?style=for-the-badge&logo=redis&logoColor=black)](https://upstash.com/)

**Meridian** is a bounded-load consistent hashing router and load regulator that prevents both cluster-wide cache stampedes during topology scaling and single-shard queue meltdowns under viral hot-key skew. By pairing a **32-bit `MurmurHash3` virtual-node ring** (`32` vnodes per physical shard) with an **atomic Upstash Redis Lua `(1 + ε)` bounded-load spillover gate** (`ACQUIRE_BOUNDED_SLOT_LUA`), Meridian deflects excess traffic clockwise across healthy shards while keeping key migration near the theoretical $1/N$ optimum.

> **Interactive Polar Radar Deck:** Launch a 28-request celebrity hot-key duel at `https://meridian-w4en.onrender.com/` or inspect live `000°–360°` vnode arcs, radial spillover beams, and dynamic shard scaling at `https://meridian-w4en.onrender.com/control-room`.

---

## 1. Problem Formulation: Scaling Stampedes & Hot-Key Meltdowns

Partitioning stateful caches, session stores, or in-memory key-value shards across a distributed cluster introduces two structural failure modes:

1. **Scaling Cache Stampedes:** Naive `hash % N` partitioning remaps nearly $100\%$ of keys whenever a node joins or leaves the cluster, invalidating warm caches simultaneously and triggering backend database thundering herds.
2. **Celebrity Hot-Key Meltdowns:** Standard consistent hashing limits key churn to $\approx 1/N$ during topology changes, but offers zero protection when a viral "celebrity key" concentrates traffic onto a single shard—saturating its M/M/1 queue while neighboring shards sit underutilized.

Meridian resolves both hazards at the reverse-proxy layer by combining deterministic virtual-node ring placement with atomic distributed concurrency ceilings, routing overflow probes clockwise to the next available shard before tail latency collapses.

---

## 2. Core Mechanisms & Algorithmic Design

### 1. 32-Bit `MurmurHash3` Virtual-Node Ring (`apps/proxy/src/ring.ts`)
* **Uniform Angular Projection:** Each physical shard is projected onto `32` deterministic virtual node positions (`murmurHash3("${nodeId}#vnode-${v}")`) distributed across `000.0°–360.0°` (`0` to $2^{32} - 1$).
* **`O(log V)` Clockwise Candidate Chain:** `lookupClockwiseChain(key)` executes a lower-bound binary search over the sorted virtual-node array and collects distinct physical shards in clockwise encounter order.
* **Elastic Zero-Downtime Scaling:** Adding or removing shards via `/admin/nodes/add` or `/admin/nodes/remove` remaps only contiguous vnode arcs bordering the modified node—migrating $\approx 1/N$ of keys while measuring live churn against a `Modulo-N` baseline.

### 2. Atomic Redis Lua Bounded-Load Regulator (`apps/proxy/src/balancer.ts`)
Grounded in Mirrokni et al.'s *Consistent Hashing with Bounded Loads*, Meridian enforces a per-shard concurrency ceiling inside a single atomic Redis `EVAL` roundtrip (`ACQUIRE_BOUNDED_SLOT_LUA`):

$$\text{cap} = \max\left(1,\ \left\lceil \frac{(1 + \varepsilon) \cdot (\text{totalInFlight} + 1)}{N} \right\rceil\right)$$

* **Clockwise Spillover Probing:** The Lua script walks the clockwise candidate chain, claims the first shard satisfying `activeLoad < cap`, atomically increments `meridian:load:shard:<chosen>` and `meridian:load:total` with `15 s` lease TTLs, and decrements both via `RELEASE_BOUNDED_SLOT_LUA` upon completion.
* **Local Atomic Fallback:** When `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are omitted, Meridian automatically runs an in-memory atomic equivalent (`memory-fallback`) enforcing identical spillover behavior.

### 3. M/M/1 Queue Saturation & Skew Telemetry (`apps/proxy/src/router.ts`)
Tracks real-time **Peak-to-Average Shard Load Skew** (`maxHits / avgHits`), per-shard utilization relative to the $(1 + \varepsilon)$ ceiling, clockwise hop counts, and sliding-window `p50` / `p95` / `p99` tail latencies across `BOUNDED_RING`, `UNBOUNDED_RING`, and `MODULO_N` routing modes.

---

## 3. System Architecture & Repository Layout

Meridian is built as a TypeScript monorepo (`@meridian/proxy` + `@meridian/web`) that compiles into a single Node.js service where Hono serves the `/api/kv/:key` ring router, live cluster scaling endpoints, Server-Sent Events (`/events`), and the statically exported Next.js 15 Polar Radar UI:

```mermaid
flowchart TD
    Client["Incoming KV Reads<br/>(GET /api/kv/:key)"] --> Router["Meridian Ring Router (Hono)<br/>1. 32-Bit MurmurHash3 -> 0 to 360 deg Polar Angle<br/>2. O(log V) Binary Search -> Clockwise Chain"]
    Router <-->|"Atomic EVAL (Acquire / Release)"| Redis[("Upstash Redis Lua Engine<br/>meridian:load:total<br/>meridian:load:shard:&lt;id&gt;")]

    Router -->|"Below Ceiling (0 Hops)"| Primary["Primary Shard<br/>(Direct Hit)"]
    Router -->|"Primary At Ceiling"| Spillover["Clockwise Next Healthy Shard<br/>((1 + eps) Spillover Hop)"]
    Router -->|"Elastic Scale Event"| Rebalance["Vnode Ring Rebalance<br/>(~1/N Key Movement)"]

    Primary --> SSE["Telemetry Ring Buffer<br/>GET /events (250 ms SSE)"]
    Spillover --> SSE
    SSE --> UI["Next.js 15 Polar Radar Deck<br/>(/control-room)"]
```

### Repository Layout

```text
meridian/
├── .github/workflows/ci.yml           # Typecheck, unit/concurrency tests & static UI build
├── apps/
│   ├── proxy/                         # @meridian/proxy — Hono ring router, Lua balancer & node:test suite
│   │   ├── src/
│   │   │   ├── ring.ts                # 32-bit MurmurHash3, vnode ring & key-migration tracker
│   │   │   ├── ring.test.ts           # Hash determinism, clockwise chain & 1/N scaling churn tests
│   │   │   ├── balancer.ts            # Atomic Upstash Redis Lua (1 + ε) bounded-load regulator
│   │   │   ├── balancer.test.ts       # Ceiling spillover, counter release & unbounded mode tests
│   │   │   ├── router.ts              # Polar probe tracer, M/M/1 saturation model & skew metrics
│   │   │   ├── router.test.ts         # Hot-key pileup vs. bounded spillover & p99 latency tests
│   │   │   └── index.ts               # Hono server, SSE polar radar stream & static UI host
│   │   ├── .env.example
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── web/                           # @meridian/web — Next.js 15 static Polar Radar UI
│       ├── src/
│       │   ├── app/
│       │   │   ├── control-room/      # Live Polar Radar Deck route (/control-room)
│       │   │   ├── globals.css        # Bathymetric sonar grid & radial beam pulse animations
│       │   │   ├── layout.tsx         # Plus Jakarta Sans + IBM Plex Mono typography & Navbar
│       │   │   └── page.tsx           # Landing showcase & ring mechanics specification (/)
│       │   ├── components/
│       │   │   ├── ControlRoom.tsx
│       │   │   ├── HeroRingDuel.tsx
│       │   │   ├── Navbar.tsx
│       │   │   ├── PolarHashRing.tsx
│       │   │   └── ShardThermalDeck.tsx
│       │   └── types/telemetry.ts
│       ├── next.config.ts             # Static export (output: "export") for unified hosting
│       └── package.json
├── experiments/
│   ├── run-benchmark.ts               # 200-req hot-key skew & 4->5 shard scaling churn benchmark
│   └── results.json                   # Structured JSON benchmark report
├── package.json                       # Root npm workspaces & orchestration scripts
├── render.yaml                        # Single-service Render deployment blueprint
└── tsconfig.json
```

---

## 4. Controlled Hot-Key Skew & Scaling Benchmarks

`experiments/run-benchmark.ts` launches an isolated Meridian instance on port `4097` and executes two quantitative evaluations:

### 1. Viral Celebrity-Key Storm (`200` Reqs · `16` Concurrent Workers · `4` Shards · `75%` Single-Key Skew · `ε = 0.25`)

| Routing Strategy | Requests | Peak/Avg Skew | Max Shard Concurrency | Clockwise Spillovers | `p50` RTT | `p95` RTT | `p99` RTT |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Unbounded Hash Ring** (`/unbounded/kv/:key`) | `200` | **`3.18x`** | `16` | `0` | `495 ms` | `500 ms` | `504 ms` |
| **Meridian Bounded (`1 + ε = 1.25`)** (`/api/kv/:key`) | **`200`** | **`1.14x`** | **`5`** | **`112`** | **`28 ms`** | **`75 ms`** | **`76 ms`** |

### 2. Zero-Downtime Cluster Scaling Churn (`4 → 5` Shards · `1,000` Sampled Keys)

| Partitioner | Keys Remapped | Key Churn (%) | Theoretical Ideal (`1/N`) |
| :--- | :---: | :---: | :---: |
| **Naive Modulo-N (`hash % N`)** | `800 / 1,000` | **`80.0%`** | — |
| **Meridian 32-Vnode Ring** | **`195 / 1,000`** | **`19.5%`** | `20.0%` |

### Empirical Takeaways
* **85% `p99` Tail Latency Reduction (`504 ms` $\rightarrow$ `76 ms`):** Under a `75%` viral hot-key storm, unbounded consistent hashing piled all `16` concurrent workers onto a single shard (`3.18x` skew, `504 ms` `p99`). Meridian deflected `112` overflow requests clockwise at the Lua gate, capping peak shard concurrency at `5` and flattening skew to `1.14x`.
* **4.1x Lower Rebalancing Key Churn (`80.0%` $\rightarrow$ `19.5%`):** Scaling from `4` to `5` shards migrated `19.5%` of keys—tracking within `0.5%` of the theoretical $1/5 = 20.0\%$ optimum while eliminating the `80.0%` cache invalidation stampede of `Modulo-N`.

---

## 5. HTTP API Reference, Polar Radar UI & Wire Headers

### Polar Radar Control Deck (`apps/web`)
Subscribes to `GET /events` (`250 ms` SSE cadence) and renders four live telemetry views:
* **Celebrity Key Storm Duel (`HeroRingDuel.tsx`):** Runs a 28-request hot-key storm on the landing page comparing **Unbounded Hot-Key Storm** against **Bounded-Load (`1 + ε`) Storm** directly on the 360° Polar Ring.
* **360° Interactive Polar Hash Ring (`PolarHashRing.tsx`):** Plots all $N \times 32$ `MurmurHash3` vnode arc segments around a `000°–360°` compass dial, firing radial lookup beams from `(0, 0)` to each key's hashed angle and drawing dashed coral spillover arcs clockwise whenever a primary shard hits capacity.
* **Shard Thermal & Scaling Deck (`ShardThermalDeck.tsx`):** Displays per-shard traffic share bars against a live $(1 + \varepsilon)$ threshold marker, `p50`/`p95`/`p99` latency pills, and real-time key migration percentages when clicking **+ Add Shard** or **− Kill Shard**.
* **Live Polar Coordinate & Hop Log (`ControlRoom.tsx`):** Filters wire probes by `ALL`, `SPILLOVER`, `DIRECT`, or `HOT KEY`, freezes the SSE stream, and inspects exact polar angles, hop counts, and shard load vs. capacity ceilings.

### HTTP Endpoints

| Method | Endpoint | Semantics |
| :--- | :--- | :--- |
| `ALL` | `/api/kv/:key` | Routes `:key` via the 32-vnode ring with Atomic Lua `(1 + ε)` bounded-load spillover. |
| `ALL` | `/unbounded/kv/:key` | Routes `:key` via standard consistent hashing without bounded-load protection (A/B baseline). |
| `ALL` | `/modulo/kv/:key` | Routes `:key` via naive `hash % N` partitioning. |
| `POST` | `/admin/nodes/add` | Adds a new shard (`32` vnodes) to the ring and returns exact key migration vs. `Modulo-N`. |
| `POST` | `/admin/nodes/remove` | Removes a shard from the ring (`min 2` shards) and returns key migration telemetry. |
| `POST` | `/admin/chaos` | Dynamically updates `epsilon`, `hotKeySkewProb`, `baseLatencyMs`, and `boundedEnabled`. |
| `POST` | `/admin/traffic` | Starts or stops the built-in concurrent KV workload generator (`0–180 req/s`). |
| `POST` | `/admin/reset` | Resets ring topology to `4` default shards, clears Redis/memory counters, and resets stats. |
| `GET` | `/events` | Server-Sent Events (`text/event-stream`) streaming vnode arcs, skew metrics, and radial probes. |
| `GET` | `/health` | Liveness probe returning active shard count, skew ratio, latency percentiles, and storage mode. |
| `GET` | `/ready` | Readiness probe verifying live Upstash Redis connectivity (`PING` round-trip latency). |

### Wire Diagnostic Headers

| Header | Example | Meaning |
| :--- | :--- | :--- |
| `X-Meridian-Primary-Shard` | `shard-boreal` | Primary shard owning the key's hashed angle on the ring |
| `X-Meridian-Target-Shard` | `shard-cygnus` | Final shard serving the request (differs from primary on spillover) |
| `X-Meridian-Spillover` | `true` | `true` when bounded-load `(1 + ε)` deflected the request clockwise |
| `X-Meridian-Angle-Deg` | `142.85` | Deterministic 32-bit `MurmurHash3` angular coordinate (`0°–360°`) |
| `X-Meridian-Hops` | `1` | Number of clockwise shard hops taken to find a node below capacity ceiling |

---

## 6. Local Development & Single-Service Deployment

### Local Setup & Verification

```bash
git clone [https://github.com/harishwaranvijayakumar-code/meridian.git](https://github.com/harishwaranvijayakumar-code/meridian.git)
cd meridian
npm install
```

To run against distributed Upstash Redis Lua scripts locally (optional; defaults to `memory-fallback` when unset), copy `apps/proxy/.env.example` to `apps/proxy/.env`:

```env
PORT=4000
INSTANCE_ID=meridian-local-1
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your-upstash-rest-token
```

Run typechecks, unit/concurrency tests, the skew/scaling benchmark, and the unified server:

```bash
# Typecheck @meridian/proxy and @meridian/web workspaces
npm run typecheck

# Run all 9 unit & concurrency tests (MurmurHash3 Ring, Lua Balancer, Router)
npm test

# Run the 200-req hot-key storm & 4->5 shard scaling churn benchmark
npm run benchmark

# Build Next.js static export into apps/web/out and start unified server on :4000
npm run build
npm start
```

Open `http://localhost:4000/` for the ring mechanics specification or `http://localhost:4000/control-room` for the live Polar Radar Control Deck.

### Single-Service Production Deployment (Render)
Configured via `render.yaml` as a single Render Web Service serving both the Hono ring router and static Next.js frontend:

* **Build Command:** `npm install && npm run build`
* **Start Command:** `npm start`
* **Health Check Path:** `/health`
* **Environment Variables:** `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (when configured, the Navbar status pill transitions from `LOCAL RING` to `UPSTASH LUA`)
