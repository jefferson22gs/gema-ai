import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { BRAND, BRAND_TITLE } from "@/lib/brand";
import { themeInitScript } from "@/components/theme-toggle";
import { ServiceWorkerRegister } from "@/components/sw-register";
import "./globals.css";

// Tipografia oficial da marca: Inter (kit Appassessor). Mono só para códigos/valores técnicos.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const mono = JetBrains_Mono({ variable: "--font-mono-brand", subsets: ["latin"], display: "swap" });

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: { default: BRAND_TITLE, template: `%s · ${BRAND.name}` },
  description: `${BRAND.slogan} Agenda, finanças, tarefas, contatos e briefings organizados por um assessor executivo de IA, no painel e no WhatsApp.`,
  applicationName: BRAND.name,
  creator: BRAND.developer,
  publisher: BRAND.developer,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: "black-translucent" },
  icons: {
    icon: [{ url: "/icons/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }],
    apple: "/icons/apple-touch-icon.png",
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: BRAND.name,
    title: BRAND_TITLE,
    description: BRAND.slogan,
    images: [{ url: "/brand/og-image.png", width: 1200, height: 630, alt: `${BRAND.name} — ${BRAND.slogan}` }],
  },
  twitter: { card: "summary_large_image", title: BRAND_TITLE, description: BRAND.slogan, images: ["/brand/og-image.png"] },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: BRAND.colors.navy },
    { media: "(prefers-color-scheme: light)", color: BRAND.colors.surface },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${mono.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full">
        <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-gold focus:px-4 focus:py-2 focus:text-on-gold">
          Pular para o conteúdo
        </a>
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
