import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "生日专辑 - 发现你生日那天发行的专辑",
  description: "输入你的生日，发现在那一天发行的音乐专辑",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-CN"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#f3efe6] text-[#1c1915] [font-family:var(--font-geist-sans),PingFang_SC,Hiragino_Sans_GB,Noto_Sans_SC,Microsoft_YaHei,WenQuanYi_Micro_Hei,sans-serif]">
        {children}
      </body>
    </html>
  );
}
