import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Forja de Personagens 3D",
  description: "Criação, customização e animação de personagens humanoides 3D.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="bg-[#12141c] text-slate-100 antialiased [color-scheme:dark]">{children}</body>
    </html>
  );
}
