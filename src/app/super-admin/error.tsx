"use client";

import { Alert, Button } from "@/components/ui/primitives";

export default function SuperAdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg space-y-4 py-16">
      <h1 className="text-xl font-semibold">Não foi possível carregar o painel</h1>
      <Alert tone="danger" title="Erro no Super Admin">
        {`Tente novamente. Detalhes ficam no log do servidor${error.digest ? ` (código ${error.digest})` : ""}; nenhum dado de cliente é exibido aqui.`}
      </Alert>
      <Button variant="secondary" onClick={reset}>Tentar novamente</Button>
    </div>
  );
}
