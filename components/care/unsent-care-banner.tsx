"use client";

// spec 045 §6 — 홈 한 줄: 안 보낸 케어 n건 → /care/unsent. 페이지 로딩을 막지 않게 화면이 뜬 뒤 가볍게 센다.
import Link from "next/link";
import { useEffect, useState } from "react";
import { countUnsentCare } from "@/app/actions/care";
import { Icon } from "@/components/care/ui";

export function UnsentCareBanner() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      void countUnsentCare()
        .then((c) => alive && setN(c))
        .catch(() => {});
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, []);
  if (!n) return null;
  return (
    <Link
      href="/care/unsent"
      className="flex min-h-[52px] items-center gap-3 rounded-2xl border border-[#E8C9BC] bg-[#FDF7F4] px-4 text-[#8E3A25] transition hover:bg-[#FBF0EB]"
    >
      <Icon name="send" size={18} />
      <span className="flex-1 text-[15px] font-semibold">
        아직 안 보낸 케어 <b className="tabular-nums">{n}</b>건
      </span>
      <span className="text-[13px] font-semibold">보기</span>
      <Icon name="chev" size={16} />
    </Link>
  );
}
