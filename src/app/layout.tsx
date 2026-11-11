import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppProviders } from "@/components/layout/AppProviders";

export const metadata: Metadata = {
  title: {
    default: "FaceLab — Facial Analysis Workbench",
    template: "%s · FaceLab",
  },
  description:
    "A local-first workbench for facial anthropometry: landmark editing, deterministic geometry, configurable scoring profiles and provider-independent AI interpretation.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#090a0c",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-canvas antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
