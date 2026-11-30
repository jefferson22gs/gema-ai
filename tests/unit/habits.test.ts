import { describe, expect, it } from "vitest";
import { habitStats } from "@/server/habits/streak";

const daily = { frequency: "daily" as const, targetPerPeriod: 1 };

describe("hábitos: sequência (TSK-02)", () => {
  it("diário: conta dias seguidos até hoje; hoje ainda aberto não quebra a sequência", () => {
    const logs = ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"];
    expect(habitStats(daily, logs, "2026-11-28")).toMatchObject({ current: 4, best: 4, doneToday: true });
    expect(habitStats(daily, logs, "2026-11-29")).toMatchObject({ current: 4, doneToday: false }); // ainda dá tempo hoje
    expect(habitStats(daily, logs, "2026-11-30")).toMatchObject({ current: 0, best: 4 }); // perdeu ontem
  });

  it("melhor sequência histórica e duplicatas no mesmo dia contam uma vez", () => {
    const logs = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-03", "2026-11-10", "2026-11-11"];
    expect(habitStats(daily, logs, "2026-11-11")).toMatchObject({ current: 2, best: 3 });
  });

  it("semanal com meta: semana (seg–dom) só conta se atingir a meta", () => {
    const weekly = { frequency: "weekly" as const, targetPerPeriod: 3 };
    // Semanas: 16–22/11 (3 registros ✓), 23–29/11 (2 até agora — em andamento).
    const logs = ["2026-11-16", "2026-11-18", "2026-11-20", "2026-11-23", "2026-11-25"];
    expect(habitStats(weekly, logs, "2026-11-26")).toMatchObject({ current: 1, best: 1, periodCount: 2, periodTarget: 3 });
    expect(habitStats(weekly, [...logs, "2026-11-26"], "2026-11-26")).toMatchObject({ current: 2, doneToday: true });
    expect(habitStats(weekly, logs, "2026-12-01")).toMatchObject({ current: 0 }); // semana anterior não bateu a meta
  });

  it("taxa dos últimos 30 dias e sem registros", () => {
    expect(habitStats(daily, [], "2026-11-29")).toEqual({ current: 0, best: 0, doneToday: false, periodCount: 0, periodTarget: 1, last30Rate: 0 });
    const logs = Array.from({ length: 15 }, (_, i) => `2026-11-${String(15 + i).padStart(2, "0")}`);
    expect(habitStats(daily, logs, "2026-11-29").last30Rate).toBe(50);
  });

  it("registros futuros são ignorados", () => {
    expect(habitStats(daily, ["2026-11-29", "2026-12-05"], "2026-11-29")).toMatchObject({ current: 1, best: 1 });
  });
});
