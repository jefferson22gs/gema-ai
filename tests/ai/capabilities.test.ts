import { describe, expect, it } from "vitest";
import { AGENTS, routeAgent, toolsForAgent } from "@/server/ai/agents";
import { TRACKS, tracksWithAgents } from "@/server/ai/capabilities";
import { TOOLS } from "@/server/ai/tools";

describe("central 'O que posso pedir' ligada às ferramentas reais (UX-05)", () => {
  it.each(TRACKS.flatMap((t) => t.examples.map((e) => [t.agent, e.tool, e.say] as const)))("%s · %s · “%s”", (agent, tool) => {
    expect(TOOLS.has(tool)).toBe(true);
    // A ferramenta precisa estar ao alcance do agente da trilha (ou do orquestrador, que tem todas).
    expect(toolsForAgent(agent).has(tool) || toolsForAgent("orchestrator").has(tool)).toBe(true);
  });

  it("cada trilha corresponde a um agente existente e nenhum exemplo some na montagem", () => {
    for (const t of TRACKS) expect(AGENTS.some((a) => a.key === t.agent)).toBe(true);
    expect(tracksWithAgents().flatMap((t) => t.examples)).toHaveLength(TRACKS.flatMap((t) => t.examples).length);
  });

  it("ferramenta de risco 4 nunca aparece como exemplo", () => {
    for (const e of TRACKS.flatMap((t) => t.examples)) expect(TOOLS.get(e.tool)!.risk).toBeLessThan(4);
  });

  it("exemplos de patrimônio roteiam para o agente certo", () => {
    expect(routeAgent("qual é o meu patrimônio?").key).toBe("wealth");
  });
});
