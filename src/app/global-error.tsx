"use client";

/*
 * Erro no layout raiz: o Next renderiza este documento sem globals.css nem tema, então as cores da marca vão inline.
 * Mostra só o digest — nunca error.message (pode conter detalhe interno).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#0B1F4B", color: "#F3F6FC", fontFamily: "Inter, Segoe UI, Arial, sans-serif" }}>
        <title>Erro · App Assessor</title>
        <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <svg viewBox="6 12 152 116" width="56" height="44" aria-hidden>
            <path fill="#FFFFFF" d="M22 116 66 24 Q70 16 79 16 H88 Q97 16 101 25 L145 116 H116 L83 47 51 116Z" />
            <path fill="#2563FF" d="M10 122 Q30 78 76 73 L97 70 Q65 87 48 115 Q43 122 34 122Z" />
            <path fill="#22C55E" d="M43 93 Q105 85 128 51 L115 46 151 28 154 65 141 59 Q115 94 43 93Z" />
          </svg>
          <h1 style={{ fontSize: 22, margin: "16px 0 8px" }}>Algo deu errado</h1>
          <p style={{ fontSize: 14, color: "#A9B8D4", lineHeight: 1.6 }}>
            Tente novamente em instantes.{error.digest ? ` Se persistir, informe o código ${error.digest} ao suporte.` : ""}
          </p>
          <button onClick={reset} style={{ marginTop: 16, background: "#2563FF", color: "#FFFFFF", border: 0, borderRadius: 10, padding: "12px 20px", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
            Tentar novamente
          </button>
        </main>
      </body>
    </html>
  );
}
