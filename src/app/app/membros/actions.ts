"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { DomainError } from "@/server/context";
import { sendTransactionalEmail } from "@/server/email";
import { rateLimit } from "@/server/http";
import {
  ROLES, ROLE_LABEL, createInvitation, memberPermissions, removeMember, revokeInvitation, setMemberPermissions, updateMemberRole,
  type PermissionAction, type PermissionModule, type PermissionOverrides,
} from "@/server/services/members";
import { CAPABILITY_KEYS, OWNER_ONLY_CAPABILITY } from "@/server/services/member-capabilities";
import { requireSession } from "@/server/session";
import type { ActionState } from "../actions";

export interface InviteState {
  error?: string;
  link?: string;
  emailStatus?: string;
}

export async function inviteAction(_: InviteState, form: FormData): Promise<InviteState> {
  const s = await requireSession();
  const parsed = z.object({ email: z.email(), role: z.enum(ROLES) }).safeParse({ email: form.get("email"), role: form.get("role") });
  if (!parsed.success) return { error: "Informe um e-mail válido e o papel." };
  if (!(await rateLimit(`invite:${s.userId}`, 20, 3600))) return { error: "Limite de convites por hora atingido." };
  try {
    const inv = await db.asUser(s.userId, (q) => createInvitation(q, { workspaceId: s.workspace.id, invitedBy: s.userId, email: parsed.data.email, role: parsed.data.role }));
    const link = `${env.appUrl()}/convite/${inv.token}`;
    const mail = await sendTransactionalEmail({
      workspaceId: s.workspace.id,
      template: "workspace_invite",
      to: parsed.data.email,
      data: { workspace: s.workspace.name, role: ROLE_LABEL[parsed.data.role], link, inviter: s.profile.full_name ?? "Um membro" },
      eventKey: `invite:${inv.id}`,
    });
    refresh();
    return {
      link,
      emailStatus: mail.status === "accepted" || mail.status === "duplicate" ? "Convite enviado por e-mail." : mail.status === "not_configured" ? "E-mail não configurado: compartilhe o link abaixo." : "Não foi possível confirmar o envio do e-mail: compartilhe o link abaixo.",
    };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Sem permissão para convidar neste workspace." };
  }
}

/**
 * Salva as capacidades marcadas como overrides em relação ao papel: só grava o que difere do padrão,
 * para que mudanças futuras no papel continuem valendo para o resto.
 */
export async function setMemberPermissionsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await requireSession();
  const userId = z.string().uuid().safeParse(form.get("userId"));
  if (!userId.success) return { error: "Membro inválido." };
  try {
    await db.asUser(s.userId, async (q) => {
      if (form.get("reset") === "1") return setMemberPermissions(q, s.workspace.id, userId.data, {});
      const checked = new Set(form.getAll("cap").map(String));
      const effective = await memberPermissions(q, s.workspace.id, userId.data);
      // Base = padrão do papel (efetivo sem os overrides atuais).
      const roleDefault = new Map(effective.map((e) => [`${e.module}.${e.action}`, e.overridden ? !e.allowed : e.allowed]));
      // Gestão de membros só entra quando a caixa foi exibida (visão do proprietário).
      const managed = form.get("ownerView") === "1" ? [...CAPABILITY_KEYS, OWNER_ONLY_CAPABILITY.key] : CAPABILITY_KEYS;
      // Preserva overrides de capacidades que esta tela não edita.
      const overrides: PermissionOverrides = {};
      for (const e of effective) {
        const key = `${e.module}.${e.action}`;
        if (e.overridden && !managed.includes(key)) (overrides[e.module] ??= {})[e.action] = e.allowed;
      }
      for (const key of managed) {
        if (!roleDefault.has(key)) continue;
        const want = checked.has(key);
        if (want !== roleDefault.get(key)) {
          const [mod, act] = key.split(".") as [PermissionModule, PermissionAction];
          (overrides[mod] ??= {})[act] = want;
        }
      }
      await setMemberPermissions(q, s.workspace.id, userId.data, overrides);
    });
    refresh();
    return { ok: true, message: "Permissões salvas." };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível salvar as permissões." };
  }
}

export async function changeRoleAction(form: FormData) {
  const s = await requireSession();
  const userId = z.string().uuid().parse(form.get("userId"));
  const role = z.enum(ROLES).parse(form.get("role"));
  await db.asUser(s.userId, (q) => updateMemberRole(q, s.workspace.id, userId, role)).catch(() => undefined);
  refresh();
}

export async function removeMemberAction(form: FormData) {
  const s = await requireSession();
  const userId = z.string().uuid().parse(form.get("userId"));
  await db.asUser(s.userId, (q) => removeMember(q, s.workspace.id, userId)).catch(() => undefined);
  refresh();
}

export async function revokeInviteAction(form: FormData) {
  const s = await requireSession();
  const id = z.string().uuid().parse(form.get("id"));
  await db.asUser(s.userId, (q) => revokeInvitation(q, s.workspace.id, id));
  refresh();
}
