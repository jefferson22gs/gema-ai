import "server-only";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { BrevoProvider, ResendProvider, type EmailProvider } from "./providers";
import { sendEmail, type SendEmailRequest } from "./service";
import { cachedSetting, loadPlatformSettings } from "../admin/settings";
import { integrationOn } from "../admin/switches";

export function configuredEmailProviders(): EmailProvider[] {
  const resend: EmailProvider | null = env.resendApiKey() ? new ResendProvider(env.resendApiKey()!) : null;
  const brevo: EmailProvider | null = env.brevoApiKey() ? new BrevoProvider(env.brevoApiKey()!) : null;
  const primary = cachedSetting("email.primary_provider") ?? env.emailPrimaryProvider();
  const ordered = primary === "brevo" ? [brevo, resend] : [resend, brevo];
  return ordered.filter((p): p is EmailProvider => p !== null);
}

/** Respeita as chaves do Super Admin (Resend/Brevo) e o provedor principal escolhido no painel. */
export async function activeEmailProviders(): Promise<EmailProvider[]> {
  await loadPlatformSettings(db);
  const on = { resend: await integrationOn("resend"), brevo: await integrationOn("brevo") };
  return configuredEmailProviders().filter((p) => on[p.name as "resend" | "brevo"] !== false);
}

export async function sendTransactionalEmail(req: SendEmailRequest) {
  return sendEmail({ db, providers: await activeEmailProviders(), from: env.emailFrom() ?? null, appUrl: env.appUrl() }, req);
}
