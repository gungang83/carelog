"use client";

// spec 045 — 케어 링크 나누기(EO 굿샷 ShareBar 패턴): 휴대폰 공유창 → 없으면 주소 복사.
//   로그인한 본인은 링크 끄기·새로 만들기(예전 링크는 바로 안 열림).
import { useState, useTransition } from "react";
import { setCareLink } from "@/app/actions/care";
import { Icon } from "@/components/care/ui";

export function ShareBar({ shareId, title, owner, linkOn, link }: { shareId: string; title: string; owner: boolean; linkOn: boolean; link: string | null }) {
  const [url, setUrl] = useState<string | null>(link);
  const [on, setOn] = useState(linkOn);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();

  async function share() {
    const target = url ?? (typeof window !== "undefined" ? window.location.href : "");
    setMsg("");
    try {
      if (navigator.share) {
        await navigator.share({ title, url: target });
        return;
      }
    } catch {
      return; // 공유창을 닫음
    }
    try {
      await navigator.clipboard.writeText(target);
      setMsg("링크를 복사했어요.");
    } catch {
      setMsg(target);
    }
  }

  function toggle(action: "on" | "off" | "regen") {
    start(async () => {
      const r = await setCareLink(shareId, action);
      if (!r.ok) return setMsg(r.message);
      setUrl(r.link);
      setOn(!!r.link);
      setMsg(action === "off" ? "링크를 껐어요. 이제 로그인한 본인만 볼 수 있어요." : action === "regen" ? "새 링크를 만들었어요. 예전 링크는 열리지 않아요." : "링크를 켰어요.");
    });
  }

  return (
    <div className="space-y-3 border-t border-[#F1EFEA] px-6 py-5">
      {on && (
        <button
          type="button"
          onClick={share}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#E4E2DC] bg-white text-[15px] font-semibold text-[#1F2328] hover:bg-[#FAF9F6]"
        >
          <Icon name="share" size={18} /> 가족에게 링크 보내기
        </button>
      )}
      {owner && (
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px] text-[#5B6470]">
          {on ? (
            <>
              <button type="button" disabled={isPending} onClick={() => toggle("off")} className="h-10 underline-offset-2 hover:underline">
                링크 끄기
              </button>
              <button type="button" disabled={isPending} onClick={() => toggle("regen")} className="h-10 underline-offset-2 hover:underline">
                새 링크 만들기
              </button>
            </>
          ) : (
            <button type="button" disabled={isPending} onClick={() => toggle("on")} className="h-10 underline-offset-2 hover:underline">
              링크 다시 켜기
            </button>
          )}
        </div>
      )}
      <p className="text-center text-[12.5px] leading-5 text-[#8A919A]">
        {on ? "이 링크를 가진 분은 누구나 볼 수 있어요." : "링크가 꺼져 있어요."}
        {msg && <span className="mt-1 block break-all text-[#8E3A25]">{msg}</span>}
      </p>
    </div>
  );
}
