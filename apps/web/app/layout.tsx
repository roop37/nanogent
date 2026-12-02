import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SettingsProvider } from "@/lib/settings";
import "./globals.css";

const inter = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--inter-latin",
  weight: "100 900",
  display: "swap",
  adjustFontFallback: false,
});
const mono = localFont({
  src: "../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  variable: "--mono-latin",
  weight: "100 800",
  display: "swap",
  adjustFontFallback: false,
});
export const viewport: Viewport = { viewportFit: "cover" };
export const metadata: Metadata = {
  title: "Nanogent",
  description: "Start a task. Review the change.",
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body>
        <SettingsProvider>{children}</SettingsProvider>
      </body>
    </html>
  );
}
