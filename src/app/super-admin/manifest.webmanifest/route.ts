/**
 * PWA administrativa "App Assessor Admin": manifest com id e escopo próprios (/super-admin), separado da PWA dos
 * assinantes. Sem dados no manifest; o service worker existente não guarda páginas do painel nem respostas de API.
 */
export function GET() {
  const body = {
    name: "App Assessor Admin",
    short_name: "AA Admin",
    description: "Central de comando do App Assessor (Código Base).",
    id: "/super-admin",
    start_url: "/super-admin",
    scope: "/super-admin",
    display: "standalone",
    background_color: "#0A1120",
    theme_color: "#0A1120",
    lang: "pt-BR",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Visão geral", url: "/super-admin" },
      { name: "Clientes", url: "/super-admin/clientes" },
      { name: "Monitoramento", url: "/super-admin/monitoramento" },
      { name: "Suporte", url: "/super-admin/suporte" },
    ],
  };
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
