import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Frame — Cinematic AI Video Creator",
  description: "Turn Telugu and English ideas into cinematic educational video projects."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
