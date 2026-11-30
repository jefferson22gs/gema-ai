import { randomUUID } from "node:crypto";
import type { Database } from "@/lib/db/types";
import type { AiModel, ModelOutput } from "./model";

/**
 * AI-07: escolha do modelo por agente e tipo de tarefa, com preços por modelo para o custo.
 * Rotas vêm do banco (ai_model_routes, editáveis pelo Super Admin). Precedência:
 * (agente, tarefa) > (agente, *) > (*, tarefa) > (*, *) > padrão do ambiente.
 */
export type TaskKind = "chat" | "multimodal" | "copilot" | "extraction" | "summary";

export interface ModelRoute {
  agent: string;
  task_kind: string;
  model: string;
  input_price_per_mtok: number | null;
  output_price_per_mtok: number | null;
}

export function pickRoute(routes: ModelRoute[], agent: string, task: TaskKind): ModelRoute | null {
  const score = (r: ModelRoute) => (r.agent === agent ? 2 : r.agent === "*" ? 0 : -9) + (r.task_kind === task ? 1 : r.task_kind === "*" ? 0 : -9);
  return routes.map((r) => ({ r, s: score(r) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s)[0]?.r ?? null;
}

/** Preço por milhão de tokens: rota > variáveis de ambiente > referência documentada. */
export function costUsd(usage: ModelOutput["usage"], route?: Pick<ModelRoute, "input_price_per_mtok" | "output_price_per_mtok"> | null): number {
  const inPrice = route?.input_price_per_mtok ?? Number(process.env.GEMINI_PRICE_INPUT_PER_MTOK ?? "0.30");
  const outPrice = route?.output_price_per_mtok ?? Number(process.env.GEMINI_PRICE_OUTPUT_PER_MTOK ?? "2.50");
  return (usage.inputTokens * Number(inPrice) + usage.outputTokens * Number(outPrice)) / 1_000_000;
}

export async function loadRoutes(db: Database): Promise<ModelRoute[]> {
  return db.asService((q) =>
    q.query<ModelRoute>("select agent, task_kind, model, input_price_per_mtok::float8 as input_price_per_mtok, output_price_per_mtok::float8 as output_price_per_mtok from ai_model_routes where active"),
  );
}

/**
 * Resolve o modelo a usar. `factory(name)` cria um cliente para outro modelo (Gemini com a mesma chave);
 * sem fábrica ou sem rota, usa o modelo padrão recebido.
 */
export function resolveModel(base: AiModel, route: ModelRoute | null, factory?: (name: string) => AiModel): AiModel {
  if (!route || route.model === base.name || !factory) return base;
  return factory(route.model);
}

export const newTraceId = () => randomUUID();
