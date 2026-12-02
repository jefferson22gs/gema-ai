"use client";

import { PlayCircle } from "lucide-react";
import { startTour } from "./tour";

export function TourLauncher({ id, label, from = 0 }: { id: string; label: string; from?: number }) {
  return (
    <button type="button" onClick={() => startTour(id, from)} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-gold px-3 text-xs font-medium text-on-gold">
      <PlayCircle className="size-3.5" aria-hidden />{label}
    </button>
  );
}
