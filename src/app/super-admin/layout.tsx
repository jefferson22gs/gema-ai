import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { WelcomeDialog } from "@/components/admin/welcome";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { signOut } from "@/app/(auth)/actions";
import { attentionItems } from "@/server/admin/executive";
import { ADMIN_PERMISSIONS, hasAdminPermission } from "@/server/admin/permissions";
import { getAdminPrefs } from "@/server/admin/preferences";
import { requirePlatformAdmin } from "@/server/session";

export const metadata: Metadata = {
  title: { default: "Control Center", template: "%s · Control Center" },
  manifest: "/super-admin/manifest.webmanifest",
  robots: { index: false, follow: false },
};

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Owner", admin: "Administrador", finance: "Financeiro", support: "Suporte", marketing: "Marketing", technical: "Técnico", auditor: "Auditor",
};

/** Sessão é dado de request: o shell inteiro fica atrás do Suspense (Cache Components). */
async function GuardedShell({ children }: { children: React.ReactNode }) {
  const s = await requirePlatformAdmin();
  const role = s.adminRole ?? "auditor";
  const [prefs, attention] = await Promise.all([getAdminPrefs(db, s.userId), attentionItems(db).catch(() => [])]);
  return (
    <AdminShell
      permissions={ADMIN_PERMISSIONS.filter((p) => hasAdminPermission(role, "active", p))}
      roleLabel={ROLE_LABEL[role] ?? role}
      adminName={s.profile.full_name ?? s.email ?? "Administrador"}
      environment={process.env.VERCEL_ENV === "production" ? "produção" : process.env.VERCEL_ENV ?? "local"}
      attentionCount={attention.filter((a) => a.severity !== "info").length}
      signOutAction={signOut}
    >
      {prefs.welcomeSeenAt ? null : <WelcomeDialog />}
      {children}
    </AdminShell>
  );
}

export default function SuperAdminLayout({ children }: LayoutProps<"/super-admin">) {
  return (
    <Suspense fallback={<div className="flex min-h-dvh"><Skeleton className="hidden h-dvh w-[248px] lg:block" /><div className="flex-1 p-6"><Skeleton className="h-96" /></div></div>}>
      <GuardedShell>{children}</GuardedShell>
    </Suspense>
  );
}
