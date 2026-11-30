"use client";

import { useActionState } from "react";
import { setMemberPermissionsAction } from "@/app/app/membros/actions";
import { Alert, Button } from "@/components/ui/primitives";
import { CAPABILITIES, OWNER_ONLY_CAPABILITY } from "@/server/services/member-capabilities";

export function MemberPermissionsForm({ userId, name, effective, ownerCanGrantAdmin }: {
  userId: string;
  name: string;
  effective: Record<string, { allowed: boolean; overridden: boolean }>;
  ownerCanGrantAdmin: boolean;
}) {
  const [state, action, pending] = useActionState(setMemberPermissionsAction, {});
  const anyOverride = Object.values(effective).some((e) => e.overridden);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="userId" value={userId} />
      {ownerCanGrantAdmin ? <input type="hidden" name="ownerView" value="1" /> : null}
      <fieldset>
        <legend className="sr-only">Permissões de {name}</legend>
        <ul className="grid gap-2 sm:grid-cols-2">
          {CAPABILITIES.map((c) => {
            const e = effective[c.key] ?? { allowed: false, overridden: false };
            return (
              <li key={c.key}>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="cap" value={c.key} defaultChecked={e.allowed} className="mt-0.5 size-4 accent-[var(--color-gold)]" />
                  <span>{c.label}{"hint" in c ? <span className="block text-xs text-subtle">{c.hint}</span> : null}
                    {e.overridden ? <span className="block text-[11px] text-gold">ajustado para esta pessoa</span> : null}</span>
                </label>
              </li>
            );
          })}
          {ownerCanGrantAdmin ? (
            <li>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="cap" value={OWNER_ONLY_CAPABILITY.key} defaultChecked={effective[OWNER_ONLY_CAPABILITY.key]?.allowed} className="mt-0.5 size-4 accent-[var(--color-gold)]" />
                <span>{OWNER_ONLY_CAPABILITY.label}<span className="block text-xs text-subtle">{OWNER_ONLY_CAPABILITY.hint}</span></span>
              </label>
            </li>
          ) : null}
        </ul>
      </fieldset>
      <div aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        {state.ok && state.message ? <Alert tone="success">{state.message}</Alert> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending}>{pending ? "Salvando…" : "Salvar permissões"}</Button>
        {anyOverride ? <Button size="sm" variant="secondary" name="reset" value="1" disabled={pending}>Voltar ao padrão do papel</Button> : null}
      </div>
    </form>
  );
}
