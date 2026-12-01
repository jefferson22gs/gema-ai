import { env } from "@/lib/env";

/**
 * Central de Integrações (V5 §10): teste de conexão REAL e somente leitura por provedor, com as credenciais do
 * ambiente do servidor. Nunca devolve segredo nem corpo de resposta do provedor — só status e diagnóstico curto.
 */
export interface IntegrationCheck {
  key: string;
  purpose: string;
  environment: string;
  result: "ok" | "falhou" | "nao_configurado";
  detail: string;
  instructions: string;
  checkedAt: Date;
}

const timeout = () => AbortSignal.timeout(8000);

async function probe(fn: () => Promise<Response>, okDetail: string): Promise<{ result: IntegrationCheck["result"]; detail: string }> {
  try {
    const r = await fn();
    if (r.ok) return { result: "ok", detail: okDetail };
    return { result: "falhou", detail: r.status === 401 || r.status === 403 ? `credencial recusada (HTTP ${r.status})` : `HTTP ${r.status}` };
  } catch (e) {
    return { result: "falhou", detail: e instanceof Error && e.name === "TimeoutError" ? "sem resposta em 8 s" : "erro de rede" };
  }
}

export async function runIntegrationChecks(now = new Date()): Promise<IntegrationCheck[]> {
  const out: IntegrationCheck[] = [];
  const add = (key: string, purpose: string, environment: string, instructions: string, r: { result: IntegrationCheck["result"]; detail: string }) =>
    out.push({ key, purpose, environment, instructions, checkedAt: now, ...r });
  const missing = { result: "nao_configurado" as const, detail: "variáveis ausentes no ambiente do servidor" };

  const resend = env.resendApiKey();
  add("Resend", "E-mails transacionais (confirmação, senha, avisos)", "produção",
    "Chave em resend.com/api-keys (permissão Sending) + domínio verificado com DKIM/SPF. Variáveis RESEND_API_KEY e EMAIL_FROM.",
    resend ? await probe(() => fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${resend}` }, signal: timeout() }), "chave aceita") : missing);

  const gemini = env.geminiApiKey();
  add("Gemini", "Assistente, transcrição, extração de documentos", "produção",
    "Chave no Google AI Studio com teto de gasto. Variável GEMINI_API_KEY.",
    gemini ? await probe(() => fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": gemini }, signal: timeout() }), "chave aceita") : missing);

  const wh = { url: env.whaileysApiUrl(), inst: env.whaileysInstance(), token: env.whaileysToken() };
  add("WhatsApp (Whaileys)", "Número único do App Assessor", "host persistente próprio",
    "Motor Whaileys em servidor persistente; WHAILEYS_API_URL/INSTANCE/TOKEN/WEBHOOK_SECRET; pareamento pelo Super Admin → WhatsApp → Conexão.",
    wh.url && wh.inst && wh.token
      ? await probe(() => fetch(`${wh.url!.replace(/\/+$/, "")}/sessions/${encodeURIComponent(wh.inst!)}`, { headers: { "x-api-key": wh.token! }, signal: timeout() }), "motor respondeu")
      : missing);

  const meta = { id: env.metaPhoneNumberId(), token: env.metaAccessToken() };
  add("WhatsApp Cloud API (Meta)", "Alternativa oficial ao número central", "produção",
    "Conta Business verificada, número e token permanente. META_* no ambiente.",
    meta.id && meta.token ? await probe(() => fetch(`https://graph.facebook.com/v21.0/${meta.id}`, { headers: { Authorization: `Bearer ${meta.token}` }, signal: timeout() }), "token aceito") : missing);

  const pluggy = { id: env.pluggyClientId(), secret: env.pluggyClientSecret() };
  add("Pluggy", "Open Finance (somente leitura)", "sandbox até contrato",
    "Conta em dashboard.pluggy.ai; PLUGGY_CLIENT_ID/SECRET/WEBHOOK_SECRET.",
    pluggy.id && pluggy.secret
      ? await probe(() => fetch("https://api.pluggy.ai/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientId: pluggy.id, clientSecret: pluggy.secret }), signal: timeout() }), "autenticou")
      : missing);

  const asaas = process.env.ASAAS_API_KEY?.trim();
  const asaasEnv = process.env.ASAAS_ENV?.trim() === "production" ? "production" : "sandbox";
  add("Asaas", "Assinatura do SaaS e cobranças PIX/boleto", asaasEnv,
    "Chave da conta Asaas (sandbox primeiro) + token do webhook. ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN, ASAAS_ENV.",
    asaas ? await probe(() => fetch(`https://${asaasEnv === "production" ? "api" : "api-sandbox"}.asaas.com/v3/myAccount/status`, { headers: { access_token: asaas }, signal: timeout() }), "chave aceita") : missing);

  const google = env.googleClientId();
  add("Google OAuth", "Agenda, Contatos, Gmail, Drive", "produção",
    "Projeto no Google Cloud, tela de consentimento e verificação para escopos sensíveis. GOOGLE_CLIENT_ID/SECRET e redirect.",
    google ? { result: "ok", detail: "client id definido (validação real acontece no primeiro login)" } : missing);

  return out;
}
