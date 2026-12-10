import type { Metadata } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import "./globals.css";

const bricolage = localFont({
  src: "../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-bricolage",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Wildfire Recovery",
  description: "An agent that recovers from bad data, plans the response to a wildfire, and learns from each fire.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={bricolage.variable} suppressHydrationWarning>
      <body className="min-h-dvh overflow-hidden bg-lid text-on-lid antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
