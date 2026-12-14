import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import "./shell.css";
import "./theme.css";
import "./mailboxes.css";
import { LayoutWrapper } from "@/components/LayoutWrapper";
import { demo } from "@/lib/demo";

export const metadata: Metadata = {
  title: "Open Cold Email · Outreach workspace",
  robots: { index: false, follow: false },
  description: "Plan email campaigns, organize leads and manage conversations.",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{const mode=localStorage.getItem("oce-theme");if(mode==="dark"||(!mode&&matchMedia("(prefers-color-scheme: dark)").matches)) document.documentElement.dataset.theme="dark"}catch{}`,
          }}
        />
      </head>
      <body>
        <LayoutWrapper
          workers={process.env.WORKERS_ENABLED === "true"}
          demo={demo}
          name={demo ? "Alex Morgan" : process.env.ADMIN_USERNAME || "Admin"}
        >
          {children}
        </LayoutWrapper>
      </body>
    </html>
  );
}
