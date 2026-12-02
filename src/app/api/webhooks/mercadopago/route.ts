import { db } from '@/lib/db';
import { mpSandbox, reconcileTestInvoice, signedInvoice } from '@/server/billing/mercadopago';
import { readRawBody, webhookAllowed, webhookFailed } from '@/server/http';
import { integrationOn } from '@/server/admin/switches';

export async function POST(req:Request) {
  const mp=mpSandbox();
  if(!mp || !await integrationOn('mercadopago')) return new Response(null,{status:503});
  if(!await webhookAllowed(req,'mercadopago')) return new Response(null,{status:429});
  const id=signedInvoice(req,mp.secret);
  if (!id) { await webhookFailed(req,'mercadopago'); return new Response(null,{status:401}); }
  const body=await readRawBody(req,32768);
  if(body===null) return new Response(null,{status:413});
  let event;
  try {event=JSON.parse(body);} catch {return new Response(null,{status:400});}
  if(event?.type!=='subscription_authorized_payment' || event.live_mode!==false || String(event?.data?.id)!==id) return new Response(null,{status:200});
  try {await reconcileTestInvoice(db,mp.client,id);} catch {return new Response(null,{status:503});}
  return new Response(null,{status:200});
}
