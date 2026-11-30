import { describe, expect, it } from "vitest";
import { parseDueDate, parseMeetingMinutes } from "@/server/meetings/minutes";

// 2026-11-30 é uma segunda-feira.
const TODAY = "2026-11-30";

describe("ata de reunião → decisões e ações (AG-03)", () => {
  it("prazos explícitos em português, relativos ao dia do titular", () => {
    expect(parseDueDate("enviar hoje", TODAY)).toBe("2026-11-30");
    expect(parseDueDate("revisar amanhã", TODAY)).toBe("2026-12-01");
    expect(parseDueDate("até sexta", TODAY)).toBe("2026-12-04");
    expect(parseDueDate("até segunda", TODAY)).toBe("2026-12-07"); // hoje é segunda ⇒ próxima
    expect(parseDueDate("até 15/12", TODAY)).toBe("2026-12-15");
    expect(parseDueDate("até 10/01", TODAY)).toBe("2027-01-10"); // já passou neste ano ⇒ próximo
    expect(parseDueDate("prazo: 05/03/2027", TODAY)).toBe("2027-03-05");
    expect(parseDueDate("até 31/02", TODAY)).toBeNull();
    expect(parseDueDate("quando der", TODAY)).toBeNull();
  });

  it("extrai decisões e ações com responsável e prazo; ignora o resto da conversa", () => {
    const ata = [
      "Reunião de planejamento — 30/11",
      "Participantes: Ana, Bruno",
      "Falamos sobre o orçamento do trimestre e a campanha.",
      "Decisão: adiar o lançamento para janeiro",
      "Decidido: contratar um designer freelancer",
      "- [ ] Enviar proposta revisada ao cliente (@Ana) até sexta",
      "Ação: levantar 3 orçamentos de gráfica — Responsável: Bruno",
      "* [] Atualizar planilha de custos amanhã",
      "TODO: agendar retrospectiva até 15/12",
      "Ação:",
      "O Bruno comentou que talvez veja isso depois.",
    ].join("\n");
    const r = parseMeetingMinutes(ata, TODAY);
    expect(r.decisions.map((d) => d.text)).toEqual(["adiar o lançamento para janeiro", "contratar um designer freelancer"]);
    expect(r.actions).toEqual([
      { title: "Enviar proposta revisada ao cliente", owner: "Ana", dueDate: "2026-12-04", line: 6 },
      { title: "levantar 3 orçamentos de gráfica", owner: "Bruno", dueDate: null, line: 7 },
      { title: "Atualizar planilha de custos", owner: null, dueDate: "2026-12-01", line: 8 },
      { title: "agendar retrospectiva", owner: null, dueDate: "2026-12-15", line: 9 },
    ]);
    // Marcador vazio aparece para revisão; conversa solta ("talvez veja isso") não vira tarefa inventada.
    expect(r.ignored).toEqual([{ line: 10, reason: "item de ação sem descrição" }]);
  });

  it("palavras acentuadas no fim e no meio (\\b do JS não vê letras acentuadas)", () => {
    const r = parseMeetingMinutes([
      "- [ ] Revisar contrato até terça",
      "- [ ] Pagar fornecedor até sábado",
      "- [ ] Rever ação até sexta",
      "- [ ] Atualizar planilha amanhã",
    ].join("\n"), TODAY);
    expect(r.actions.map((a) => [a.title, a.dueDate])).toEqual([
      ["Revisar contrato", "2026-12-01"],
      ["Pagar fornecedor", "2026-12-05"],
      ["Rever ação", "2026-12-04"],
      ["Atualizar planilha", "2026-12-01"],
    ]);
  });

  it("texto sem marcadores não gera nada (não inventa)", () => {
    expect(parseMeetingMinutes("Conversamos bastante e ficou de alguém ver.", TODAY)).toEqual({ decisions: [], actions: [], ignored: [] });
  });
});
