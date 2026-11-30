import { BrandMark } from "@/components/brand";

/** Carregamento do painel: marca discreta + esqueleto (sem spinner piscando). */
export default function AppLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6 py-2">
      <div className="flex items-center gap-3">
        <BrandMark className="size-6 animate-pulse" />
        <span className="sr-only">Carregando…</span>
        <div className="skeleton h-6 w-48" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton h-28" />)}
      </div>
      <div className="skeleton h-64" />
    </div>
  );
}
