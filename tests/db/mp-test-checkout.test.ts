import {describe,it,expect} from 'vitest';
import {createHmac} from 'node:crypto';
import {checkoutUrl,signedInvoice} from '@/server/billing/mercadopago';
import {createTestDb,createUser} from './harness';
import {pgliteDatabase} from '../support/pglite-db';
describe('Mercado Pago: checkout de homologação',()=>{
 it('só aceita o checkout hospedado oficial',()=>{expect(checkoutUrl('https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=ab')).toBeTruthy();expect(checkoutUrl('https://example.test/subscriptions/checkout?preapproval_id=ab')).toBeNull();});
 it('autentica a notificação com o SDK e vincula ao ID da fatura',()=>{const ts=Math.floor(Date.now()/1000),secret='teste-local',sig=createHmac('sha256',secret).update(`id:42;request-id:req;ts:${ts};`).digest('hex');const headers={'x-request-id':'req','x-signature':`ts=${ts},v1=${sig}`};expect(signedInvoice(new Request('https://example.test/?data.id=42',{headers}),secret)).toBe('42');expect(signedInvoice(new Request('https://example.test/?data.id=43',{headers}),secret)).toBeNull();});
 it('não expõe operações de teste nem ativa assinatura de cliente',async()=>{const pg=await createTestDb();try {const a=await createUser(pg,'a@example.test'),b=await createUser(pg,'b@example.test');await pg.query('insert into mp_test_checkouts(workspace_id,owner_id,price_cents) values($1,$2,2190)',[a.personalWorkspaceId,a.id]);const db=pgliteDatabase(pg);for(const id of [a.id,b.id])await expect(db.asUser(id,q=>q.query('select * from mp_test_checkouts'))).rejects.toThrow(/permission denied/);expect((await pg.query('select status from subscriptions where workspace_id=$1',[a.personalWorkspaceId])).rows).toEqual([{status:'trialing'}]);} finally {await pg.close();}});
});
