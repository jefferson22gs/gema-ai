import { describe, expect, it } from "vitest";
import { splitHeadline } from "@/lib/marketing/headline";

describe("headline do site (CMS)", () => {
  it("separa no primeiro ponto final seguido de espaço, sem perder letras", () => {
    expect(splitHeadline("Sua vida mais leve. Sua rotina sob controle.")).toEqual(["Sua vida mais leve.", "Sua rotina sob controle."]);
    expect(splitHeadline("Organização total para sua semana")).toEqual(["Organização total para sua semana", null]);
    expect(splitHeadline("Pagamentos com R$ 21.90 inclusos")).toEqual(["Pagamentos com R$ 21.90 inclusos", null]);
    expect(splitHeadline("  A. B. C.  ")).toEqual(["A.", "B. C."]);
  });
});
