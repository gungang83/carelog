import { Gowun_Batang, IBM_Plex_Sans_KR } from "next/font/google";

// spec 045 — 케어 링크 화면 전용 글꼴(직원 화면 로딩에는 영향 없음)
const sans = IBM_Plex_Sans_KR({ weight: ["400", "500", "600", "700"], subsets: ["latin"], variable: "--font-care-sans", display: "swap", preload: false });
const serif = Gowun_Batang({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-care-serif", display: "swap", preload: false });

export default function CareLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${sans.variable} ${serif.variable} min-h-screen bg-[#F6F5F2]`}>{children}</div>;
}
