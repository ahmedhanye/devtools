import type { ReactNode } from "react";
import { RootProvider } from "fumadocs-ui/provider/next";
import "./globals.css";

export const metadata = {
  title: {
    template: "%s | DevTools Documentation",
    default: "DevTools Documentation",
  },
  description:
    "End-user documentation for DevTools — local Lighthouse performance auditing, Performance Budgets, Agent Mode, and web dashboard.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col font-sans antialiased">
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
