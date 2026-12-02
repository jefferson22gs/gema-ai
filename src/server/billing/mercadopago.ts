import { Invoice, MercadoPagoConfig, Payment, PreApproval, WebhookSignatureValidator } from 'mercadopago';
import type { Database } from '@/lib/db/types';

/** Canal de homologação separado do Asaas: nunca altera assinatura, limite ou fatura real. */
export function mpSandbox() {
  const token = process.env.MP_TEST_ACCESS_TOKEN?.trim();
  const secret = process.env.MP_TEST_WEBHOOK_SECRET?.trim();
  if (process.env.MP_ENV !== 'sandbox' || !token?.startsWith('TEST-') || !secret) return null;
  return { client: new MercadoPagoConfig({ accessToken: token, options: { timeout: 8000 } }), secret };
}

export function checkoutUrl(raw?: string | null) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.origin === 'https://www.mercadopago.com.br' && u.pathname === '/subscriptions/checkout' && !u.username && !u.password && u.searchParams.has('preapproval_id') ? u.href : null;
  } catch { return null; }
}

export async function createTestCheckout(db: Database, actorId: string, workspaceId: string, payer: string, backUrl: string) {
  const mp = mpSandbox();
  if (!mp) throw Error('Sandbox indisponível.');
  // Nunca envie e-mail real de cliente para o sandbox. Use o comprador de teste do painel Mercado Pago.
  if (!/^[\w.+-]+@testuser\.com$/i.test(payer)) throw Error('Comprador de teste inválido.');
  const row = await db.asService(async q => {
    const [plan] = await q.query<{price_cents: number}>(`select p.price_cents from plans p join workspaces w on w.id=$1 and w.deleted_at is null join workspace_members m on m.workspace_id=w.id and m.user_id=$2 and m.role='owner' join platform_admins a on a.user_id=m.user_id and a.status='active' and a.role='super_admin' where p.id='complete' and p.active and p.is_public`, [workspaceId, actorId]);
    if (!plan || !Number.isSafeInteger(Number(plan.price_cents)) || Number(plan.price_cents)<=0) throw Error('Teste não autorizado.');
    const result = await q.query<{id:string;price_cents:number;checkout_url:string|null}>(`insert into mp_test_checkouts(workspace_id,owner_id,price_cents) values($1,$2,$3) on conflict(workspace_id) do nothing returning id,price_cents,checkout_url`,[workspaceId,actorId,plan.price_cents]);
    if (result[0]) return {...result[0], fresh:true};
    const [old] = await q.query<{id:string;price_cents:number;checkout_url:string|null}>('select id,price_cents,checkout_url from mp_test_checkouts where workspace_id=$1 and owner_id=$2',[workspaceId,actorId]);
    if (!old) throw Error('Operação existente em revisão.');
    return {...old,fresh:false};
  });
  if (!row.fresh) { const existing=checkoutUrl(row.checkout_url); if(existing) return existing; throw Error('Operação em revisão; não repetir a cobrança.'); }
  const pre = await new PreApproval(mp.client).create({body:{reason:'Teste de assinatura App Assessor Completo',external_reference:row.id,payer_email:payer,auto_recurring:{frequency:1,frequency_type:'months',currency_id:'BRL',transaction_amount:Number(row.price_cents)/100},back_url:backUrl,status:'pending'},requestOptions:{idempotencyKey:row.id}});
  const url=checkoutUrl(pre.init_point);
  if (!url || !pre.id || new URL(url).searchParams.get('preapproval_id')!==pre.id) throw Error('Resposta do checkout não confirmada.');
  await db.asService(q=>q.query('update mp_test_checkouts set provider_id=$3,checkout_url=$4 where workspace_id=$1 and id=$2',[workspaceId,row.id,pre.id,url]));
  return url;
}

export function signedInvoice(req: Request, secret: string) {
  const id=new URL(req.url).searchParams.get('data.id');
  const requestId=req.headers.get('x-request-id'), signature=req.headers.get('x-signature');
  if (!id || !/^\d{1,32}$/.test(id) || !requestId || !signature) return null;
  try { WebhookSignatureValidator.validate({dataId:id,xRequestId:requestId,xSignature:signature,secret,toleranceSeconds:300});return id; } catch {return null;}
}

export async function reconcileTestInvoice(db:Database,client:MercadoPagoConfig,id:string) {
  const inv=await new Invoice(client).get({id});
  if (String(inv.id)!==id || !inv.preapproval_id || !inv.payment?.id || inv.payment.status!=='approved' || inv.currency_id!=='BRL') return;
  const [op]=await db.asService(q=>q.query<{id:string;workspace_id:string;price_cents:number}>('select id,workspace_id,price_cents from mp_test_checkouts where provider_id=$1',[inv.preapproval_id]));
  if (!op || inv.external_reference!==op.id) return;
  const payment=await new Payment(client).get({id:inv.payment.id});
  const amount=Number(op.price_cents)/100;
  if(payment.live_mode!==false || payment.status!=='approved' || payment.currency_id!=='BRL' || Number(inv.transaction_amount)!==amount || payment.transaction_amount!==amount || String(payment.id)!==String(inv.payment.id)) return;
  await db.asService(q=>q.query('update mp_test_checkouts set verified_payment_id=$3 where workspace_id=$1 and id=$2 and verified_payment_id is null',[op.workspace_id,op.id,String(payment.id)]));
}
