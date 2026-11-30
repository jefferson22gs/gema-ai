"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell, Briefcase, Calendar, ChartColumn, CheckSquare, CreditCard, FileText, Folder, HelpCircle, Home, Lightbulb, Menu, MessagesSquare, Plane, Plug, Repeat, Settings, ShieldCheck, ShoppingCart, Sparkles, Sunrise, Users, Wallet, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { APP_NAV, APP_NAV_SECONDARY, MOBILE_NAV } from "./nav-items";

const ICONS = {
  home: Home, sparkles: Sparkles, calendar: Calendar, wallet: Wallet, check: CheckSquare, folder: Folder, users: Users, file: FileText,
  sunrise: Sunrise, zap: Zap, plug: Plug, bell: Bell, settings: Settings, credit: CreditCard, help: HelpCircle, shield: ShieldCheck, menu: Menu, messages: MessagesSquare,
  cart: ShoppingCart, repeat: Repeat, briefcase: Briefcase, chart: ChartColumn, plane: Plane, lightbulb: Lightbulb,
};

function isActive(path: string, href: string) {
  return href === "/app" ? path === "/app" : path === href || path.startsWith(`${href}/`);
}

export function SidebarNav() {
  return <SidebarLinks path={usePathname()} />;
}

/** Fallback do Suspense (pré-renderização sem pathname): mesmos links, sem destaque de item ativo. */
export function SidebarNavFallback() {
  return <SidebarLinks path={null} />;
}

function SidebarLinks({ path }: { path: string | null }) {
  const render = (items: readonly { href: string; label: string; icon: keyof typeof ICONS }[]) =>
    items.map((item) => {
      const Icon = ICONS[item.icon];
      const active = path !== null && isActive(path, item.href);
      return (
        <Link
          key={item.href}
          href={item.href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
            active ? "bg-gold-soft font-medium text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          <Icon className={cn("size-4", active ? "text-gold" : "")} aria-hidden />
          {item.label}
        </Link>
      );
    });
  return (
    <nav aria-label="Painel" className="flex flex-1 flex-col gap-0.5">
      {render(APP_NAV)}
      <div className="hairline my-3" />
      {render(APP_NAV_SECONDARY)}
    </nav>
  );
}

export function MobileTabBar() {
  const path = usePathname();
  return (
    <nav aria-label="Navegação rápida" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <ul className="grid grid-cols-5 items-end">
        {MOBILE_NAV.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(path, item.href);
          if ("primary" in item && item.primary) {
            return (
              <li key={item.href} className="flex justify-center">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className="-mt-5 flex flex-col items-center gap-1 text-[11px] font-medium text-gold"
                >
                  <span className="grid size-14 place-items-center rounded-full bg-gold text-on-gold shadow-card ring-4 ring-bg">
                    <Icon className="size-6" aria-hidden />
                  </span>
                  {item.label}
                </Link>
              </li>
            );
          }
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={cn("flex flex-col items-center gap-1 py-2.5 text-[11px]", active ? "text-gold" : "text-muted")}>
                <Icon className="size-5" aria-hidden />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
