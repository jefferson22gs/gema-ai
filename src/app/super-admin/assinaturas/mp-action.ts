"use server";
import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { createTestCheckout } from '@/server/billing/mercadopago';
import { rateLimit } from '@/server/http';
import { integrationOn } from '@/server/admin/switches';
import { requireAdminPermission } from '@/server/session';
export async function startMpTest(form:FormData) {
  const s=await requireAdminPermission('billing.manage');
  if(s.adminRole!=='super_admin' || form.get('confirm')!=='on' || !await integrationOn('mercadopago') || !await rateLimit(`mp-sandbox:${s.userId}`,5,3600)) redirect('/super-admin/assinaturas?mp=indisponivel');
  let url;
  try {url=await createTestCheckout(db,s.userId,s.workspace.id,String(form.get('payer')??''),`${env.appUrl()}/super-admin/assinaturas`);}catch {redirect('/super-admin/assinaturas?mp=indisponivel');}
  redirect(url);
}
