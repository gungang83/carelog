"use client";

import { useEffect, useState } from "react";
import { readRecentAssets, RECENT_EVENT, type RecentAsset } from "@/lib/consult-assets-recent";

// spec 044 §7 — 상담보드 '최근 자료' 작은 썸네일. 이 브라우저 기억(서버 왕복 없음) → 누르면 바로 크게 열고 그리기.
export function RecentAssetsStrip({
  institutionId,
  onPick,
  max = 8,
}: {
  institutionId: string;
  onPick: (a: RecentAsset) => void;
  max?: number;
}) {
  const [items, setItems] = useState<RecentAsset[]>([]);

  useEffect(() => {
    const sync = () =>
      setItems(
        readRecentAssets()
          .filter((a) => a.institution_id === null || a.institution_id === institutionId)
          .slice(0, max),
      );
    sync();
    window.addEventListener(RECENT_EVENT, sync);
    window.addEventListener("storage", sync); // 다른 탭에서 쓴 것도
    return () => {
      window.removeEventListener(RECENT_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [institutionId, max]);

  if (items.length === 0) return null;

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0 text-xs font-semibold text-slate-500">최근 자료</span>
      <ul className="flex min-w-0 gap-1 overflow-x-auto">
        {items.map((a) => (
          <li key={a.id} className="shrink-0">
            <button
              type="button"
              onClick={() => onPick(a)}
              title={a.title}
              className="block h-9 w-12 overflow-hidden rounded-md border border-slate-200 bg-white transition hover:border-sky-400 hover:ring-2 hover:ring-sky-200 active:scale-95"
            >
              {a.kind === "video_link" || !a.image_url ? (
                <span className="flex h-full w-full items-center justify-center bg-slate-800 text-xs text-white">▶</span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.image_url} alt={a.title} loading="lazy" className="h-full w-full object-cover" />
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
