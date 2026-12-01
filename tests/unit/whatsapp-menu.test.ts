import { describe, expect, it } from "vitest";
import { MENU, isMenuRequest, menuText, resolveMenuChoice, staticMenuReply, welcomeAfterLink } from "@/server/messaging/menu";

describe("menu do WhatsApp (V5 §6)", () => {
  it("tem as 15 opções pedidas, numeradas em sequência", () => {
    expect(MENU.map((m) => m.n)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(MENU.map((m) => m.label)).toEqual([
      "Minhas finanças", "Meus bancos", "Registrar despesa", "Registrar receita", "Minha agenda", "Minhas tarefas", "Meus documentos",
      "Minhas metas", "Lista de compras", "Minha família", "Minha empresa", "Automações", "Relatórios", "Configurações", "Ajuda",
    ]);
  });

  it("saudação ou 'menu' abre o menu; frase com pedido não", () => {
    for (const t of ["menu", "Menu", "oi", "Olá!", "bom dia"]) expect(isMenuRequest(t), t).toBe(true);
    for (const t of ["oi, gastei 50 no mercado", "menu do restaurante custou 80", "quais meus compromissos"]) expect(isMenuRequest(t), t).toBe(false);
  });

  it("só número sozinho ou nome exato escolhe item — o menu nunca rouba um pedido", () => {
    expect(resolveMenuChoice("5")?.label).toBe("Minha agenda");
    expect(resolveMenuChoice("15.")?.label).toBe("Ajuda");
    expect(resolveMenuChoice("minhas finanças")?.n).toBe(1);
    expect(resolveMenuChoice("Agenda")?.n).toBe(5);
    expect(resolveMenuChoice("16")).toBeNull();
    expect(resolveMenuChoice("gastei 5 no café")).toBeNull();
    expect(resolveMenuChoice("5 reais de pão")).toBeNull();
  });

  it("itens de consulta viram pedido natural ao assistente; os fixos têm texto sem dados", () => {
    for (const m of MENU) {
      if (m.request) expect(m.request.length).toBeGreaterThan(10);
      else expect(staticMenuReply(m, "https://appassessor.com.br")).not.toMatch(/R\$\s?\d/);
    }
    expect(staticMenuReply(MENU[13], "https://appassessor.com.br/")).toContain("https://appassessor.com.br/app/configuracoes");
  });

  it("texto do menu e boas-vindas usam o primeiro nome e o painel", () => {
    expect(menuText("Ana Souza")).toMatch(/^Olá, Ana!/);
    expect(menuText(null)).toMatch(/^Olá!/);
    const w = welcomeAfterLink("Ana Souza", "https://appassessor.com.br");
    expect(w).toContain("Pronto, Ana!");
    expect(w).toContain("https://appassessor.com.br/app");
    expect(w).toMatch(/tela de início/);
  });
});
