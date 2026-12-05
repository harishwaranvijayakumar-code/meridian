"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Compass, Radio } from "lucide-react";

export function Navbar() {
  const pathname = usePathname();
  const [storage, setStorage] = useState<"upstash-redis" | "memory-fallback">(
    "memory-fallback"
  );

  useEffect(() => {
    const apiBase =
      typeof window !== "undefined" && window.location.port === "3000"
        ? "http://localhost:4000"
        : "";

    fetch(`${apiBase}/health`)
      .then((res) => res.json())
      .then((data) => {
        if (data?.storage) setStorage(data.storage);
      })
      .catch(() => {
        // Offline static preview fallback
      });
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-[#38BDF8]/15 bg-[#060D14]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="group flex items-center gap-3">
          <div className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#00E5A8]/45 bg-[#0B1622] text-[#00E5A8] transition-colors group-hover:border-[#00E5A8]">
            <Compass className="h-4 w-4" />
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#00E5A8]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-lg font-bold tracking-wider text-[#E6F1F8]">
                MERIDIAN
              </span>
              <span className="rounded-full border border-[#38BDF8]/25 bg-[#0B1622] px-2 py-0.5 font-mono-coord text-[10px] font-semibold uppercase tracking-widest text-[#38BDF8]">
                32-BIT RING
              </span>
            </div>
            <p className="font-mono-coord text-[10px] tracking-wider text-[#7C96AB]">
              Bounded-Load Consistent Hashing &amp; Lua Spillover
            </p>
          </div>
        </Link>

        <nav className="flex items-center gap-2 rounded-full border border-[#38BDF8]/20 bg-[#0B1622] p-1">
          <Link
            href="/"
            className={`rounded-full px-3.5 py-1.5 font-mono-coord text-xs font-medium transition-colors ${
              pathname === "/"
                ? "bg-[#38BDF8]/15 text-[#38BDF8]"
                : "text-[#8BA3B8] hover:text-[#E6F1F8]"
            }`}
          >
            Ring Spec
          </Link>
          <Link
            href="/control-room"
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono-coord text-xs font-medium transition-colors ${
              pathname === "/control-room"
                ? "bg-[#00E5A8]/15 text-[#00E5A8]"
                : "text-[#8BA3B8] hover:text-[#E6F1F8]"
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            Polar Radar
          </Link>
        </nav>

        <div className="hidden items-center gap-2 rounded-full border border-[#38BDF8]/20 bg-[#0B1622] px-3 py-1 font-mono-coord text-[11px] md:flex">
          <span
            className={`h-2 w-2 rounded-full ${
              storage === "upstash-redis" ? "bg-[#00E5A8]" : "bg-[#38BDF8]"
            }`}
          />
          <span className="uppercase tracking-wider text-[#B6CADB]">
            {storage === "upstash-redis" ? "UPSTASH LUA" : "LOCAL RING"}
          </span>
        </div>
      </div>
    </header>
  );
}