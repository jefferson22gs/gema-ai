import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDb, createUser } from '../db/harness';
import { pgliteDatabase } from '../support/pglite-db';
import { reconcileTestInvoice } from '@/server/billing/mercadopago';

const sdk = vi.hoisted(() => ({ invoice: vi.fn(), payment: vi.fn() }));
vi.mock('mercadopago', async (orig) => ({ ...(await orig<typeof import('mercadopago')>()), Invoice: class { get = sdk.invoice; }, Payment: class { get = sdk.payment; } }));

let pg: PGlite, op: string;
beforeEach(async () => {
  pg = await createTestDb();
  const u = await createUser(pg, 'mp@example.test');
  op = (await pg.query<{ id: string }>("insert into mp_test_checkouts(workspace_id,owner_id,price_cents,provider_id) values($1,$2,2190,'pre-1') returning id", [u.personalWorkspaceId, u.id])).rows[0].id;
  sdk.invoice.mockResolvedValue({ id: '91', preapproval_id: 'pre-1', external_reference: op, currency_id: 'BRL', transaction_amount: 21.9, payment: { id: '77', status: 'approved' } });
  sdk.payment.mockResolvedValue({ id: '77', status: 'approved', currency_id: 'BRL', transaction_amount: 21.9, live_mode: false });
});

describe('Mercado Pago: reconciliação de teste', () => {
  it('confirma uma vez, consultando fatura e pagamento no provedor', async () => {
    const db = pgliteDatabase(pg);
    await reconcileTestInvoice(db, {} as never, '91');
    await reconcileTestInvoice(db, {} as never, '91');
    expect((await pg.query('select verified_payment_id from mp_test_checkouts where id=$1', [op])).rows).toEqual([{ verified_payment_id: '77' }]);
    expect(sdk.invoice).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['valor divergente', { transaction_amount: 1 }],
    ['moeda divergente', { currency_id: 'USD' }],
    ['produção', { live_mode: true }],
  ])('rejeita %s', async (_, patch) => {
    sdk.payment.mockResolvedValue({ id: '77', status: 'approved', currency_id: 'BRL', transaction_amount: 21.9, live_mode: false, ...patch });
    await reconcileTestInvoice(pgliteDatabase(pg), {} as never, '91');
    expect((await pg.query('select verified_payment_id from mp_test_checkouts where id=$1', [op])).rows).toEqual([{ verified_payment_id: null }]);
  });
});
