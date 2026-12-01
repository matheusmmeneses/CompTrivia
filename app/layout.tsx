import type { ReactNode } from "react";
import { Silkscreen, VT323 } from "next/font/google";
import "./globals.css";

const pixel = Silkscreen({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-pixel" });
const term = VT323({ weight: "400", subsets: ["latin", "latin-ext"], variable: "--font-term" });

export const metadata = {
  title: "CompTrivia",
  description: "Daily computer science trivia. Rare answers go deeper into the machine.",
};

export const viewport = { themeColor: "#07090f" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${pixel.variable} ${term.variable}`}>
      <body>{children}</body>
    </html>
  );
}
