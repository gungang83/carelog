"use client";

// spec 047 ④ — 이름 없이 등록한 분이 본인 케어 링크를 열었을 때: "성함을 알려 주시면 다음부터 성함으로 보내 드려요".
//   남긴 성함은 병원 직원이 확인한 뒤에 바뀐다(확인 전 제안).
import { useState, useTransition } from "react";
import { suggestCareName } from "@/app/actions/care";

export function NameSuggest({ token }: { token: string }) {
  const [name, setName] = useState("");
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();

  if (done) {
    return (
      <div className="bg-[#FDF7F4] px-6 py-5 text-center text-[14px] leading-6 text-[#8E3A25]">
        고맙습니다. 병원에서 확인한 뒤 성함으로 보내 드릴게요.
      </div>
    );
  }
  return (
    <form
      className="bg-[#FDF7F4] px-6 py-5"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg("");
        start(async () => {
          const r = await suggestCareName(token, name);
          if (!r.ok) return setMsg(r.message);
          setDone(true);
        });
      }}
    >
      <p className="text-[15px] font-semibold text-[#1F2328]">성함을 알려 주시겠어요?</p>
      <p className="mt-1 text-[13.5px] leading-6 text-[#5B6470]">번호로만 등록돼 있어요. 알려 주시면 다음부터 성함으로 보내 드려요.</p>
      <div className="mt-3 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="성함"
          maxLength={20}
          autoComplete="name"
          className="h-12 min-w-0 flex-1 rounded-xl border border-[#E4E2DC] bg-white px-4 text-[16px] outline-none focus:border-[#B04B32]"
        />
        <button type="submit" disabled={isPending || name.trim().length < 2} className="h-12 shrink-0 rounded-xl bg-[#B04B32] px-5 text-[15px] font-bold text-white disabled:bg-[#D9B8AC]">
          {isPending ? "보내는 중…" : "알려 주기"}
        </button>
      </div>
      {msg && <p className="mt-2 text-[13px] text-[#B04B32]">{msg}</p>}
    </form>
  );
}
