import { describe, expect, it } from "vitest";
import { BelvoNotImplementedProvider } from "@/server/open-finance/belvo";
import type { BankProvider } from "@/server/open-finance/types";

describe("adaptador Belvo (OF-05): interface sem implementação", () => {
  const p: BankProvider = new BelvoNotImplementedProvider();

  it("cumpre a interface BankProvider e declara status não implementado", () => {
    expect(p.name).toBe("belvo");
    expect(BelvoNotImplementedProvider.status).toBe("not_implemented");
  });

  it("nunca devolve dados simulados: toda operação falha explicitamente", async () => {
    await expect(p.createConnectToken({ clientUserId: "u" })).rejects.toThrow(/não implementado/);
    await expect(p.listInstitutions({})).rejects.toThrow(/não implementado/);
    await expect(p.listTransactions("a", {})).rejects.toThrow(/não implementado/);
    await expect(p.deleteItem("i")).rejects.toThrow(/não implementado/);
    expect(p.verifyWebhook("{}", new Headers())).toEqual({ ok: false, reason: expect.stringMatching(/não implementado/) });
  });
});
