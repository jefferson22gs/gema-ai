import { handleAsaasWebhook } from "@/server/payments/webhook";
export async function POST(req: Request) { return handleAsaasWebhook(req, "payments"); }
