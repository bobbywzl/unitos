import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Caprasimo, Figtree } from "next/font/google";
import "./globals.css";
import { EditNotice } from "@/components/assistant/edit-notice";
import { RecommendedLinkCard } from "@/components/links/recommended-link-card";
import { FeedbackButton } from "@/components/feedback-button";
import { LangProvider } from "@/components/lang-provider";
import { LangProviderZh } from "@/components/lang-provider-zh";
import { Nudges } from "@/components/nudges";
import { QueueSync } from "@/components/offline/queue-sync";
import { FreshTab } from "@/components/fresh-tab";
import { ServiceWorker } from "@/components/offline/service-worker";
import { TooltipLayer } from "@/components/tooltip";
import { htmlLangOf } from "@/lib/i18n/config";
import { currentLang, serverT } from "@/lib/i18n/server";

// Caprasimo sets every heading; Figtree carries body text and UI.
const caprasimo = Caprasimo({
  variable: "--font-caprasimo",
  weight: "400",
  subsets: ["latin"],
  display: "swap",
});

const figtree = Figtree({
  variable: "--font-figtree",
  weight: ["400", "600", "700"],
  subsets: ["latin"],
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return {
    title: "Unitos",
    description: t("common.appDescription"),
    // Installable to the home screen — the first step toward the iOS app.
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: "Unitos", statusBarStyle: "default" },
    icons: { apple: "/icon.png" },
  };
}

// viewportFit cover lets the mobile bottom bar pad into the home-indicator
// area with env(safe-area-inset-bottom).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Applies the stored theme before paint. The theme is the one the reader
// picked in Settings (light until then); the device's setting never changes it.
// A pick in another tab arrives by the storage event. The script owns the
// theme-color tag, so the browser's bar matches the theme.
const themeScript = `(function(){try{var c=document.createElement("meta");c.name="theme-color";document.head.appendChild(c);function a(){var d=false;try{d=localStorage.getItem("theme")==="dark";}catch(e){}document.documentElement.classList.toggle("dark",d);c.content=d?"#1a1714":"#f5ead8";}a();window.addEventListener("storage",function(e){if(e.key===null||e.key==="theme")a();});}catch(e){}})();`;

// Everything under the language provider: the page and the app-wide layers.
function shell(children: React.ReactNode) {
  return (
    <>
      {children}
      <Nudges />
      <EditNotice />
      <RecommendedLinkCard />
      <FeedbackButton />
      <TooltipLayer />
      <ServiceWorker />
      <FreshTab />
      <QueueSync />
    </>
  );
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const lang = await currentLang();
  return (
    <html
      lang={htmlLangOf(lang)}
      suppressHydrationWarning
      className={`${caprasimo.variable} ${figtree.variable} h-full antialiased`}
    >
      <head>
        {/* next/script also runs when a boundary (the 404) client-renders;
            a raw script tag would be skipped there and logs a React error. */}
        <Script id="theme-boot" strategy="beforeInteractive">
          {themeScript}
        </Script>
      </head>
      <body className="min-h-full flex flex-col">
        {/* A page in Chinese renders the provider that carries the Chinese
            strings; a page in English never downloads them. */}
        {lang === "zh" ? (
          <LangProviderZh>{shell(children)}</LangProviderZh>
        ) : (
          <LangProvider lang={lang}>{shell(children)}</LangProvider>
        )}
      </body>
    </html>
  );
}
