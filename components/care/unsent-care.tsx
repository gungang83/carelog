"use client";

// spec 045 §6 — 안 보낸 케어: 오늘 / 최근 7일 · 이름은 가림(누르는 동안만 다 보기) · [보내기] [환자 연결] [안 보내도 돼요]
import { useCallback, useEffect, useState, useTransition } from "react";
import { listUnsentCare, skipCare, type UnsentCare } from "@/app/actions/care";
import { CareComposer } from "@/components/care/care-composer";
import { Icon } from "@/components/care/ui";

function hhmm(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
function md(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" }).format(new Date(iso));
}
function isToday(iso: string): boolean {
  const f = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(d);
  return f(new Date(iso)) === f(new Date());
}

export function UnsentCareList({ onChanged, compact = false }: { onChanged?: (count: number) => void; compact?: boolean }) {
  const [items, setItems] = useState<UnsentCare[] | null>(null);
  const [stats, setStats] = useState({ sent: 0, opened: 0 });
  const [tab, setTab] = useState<"today" | "week">("today");
  const [reveal, setReveal] = useState(false);
  const [err, setErr] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [undo, setUndo] = useState<UnsentCare | null>(null);
  const [, start] = useTransition();

  const load = useCallback(async () => {
    const r = await listUnsentCare(7);
    if (!r.ok) {
      setErr(r.sqlMissing ? "안 보낸 케어를 쓰려면 새 기능 SQL을 먼저 실행해 주세요." : r.message);
      setItems([]);
      return;
    }
    setItems(r.items);
    setStats({ sent: r.sentToday, opened: r.openedToday });
    onChanged?.(r.items.length);
  }, [onChanged]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = (items ?? []).filter((i) => isToday(i.createdAt));
  const list = tab === "today" ? today : (items ?? []);

  function skip(it: UnsentCare) {
    setItems((v) => (v ?? []).filter((x) => x.id !== it.id));
    setUndo(it);
    start(async () => {
      await skipCare(it.id);
      onChanged?.((items ?? []).length - 1);
    });
    setTimeout(() => setUndo((u) => (u?.id === it.id ? null : u)), 5000);
  }

  function restore() {
    const it = undo;
    if (!it) return;
    setUndo(null);
    start(async () => {
      await skipCare(it.id, true);
      await load();
    });
  }

  return (
    <div className={compact ? "" : "rounded-2xl border border-[#E4E2DC] bg-white"}>
      <div className="flex flex-wrap items-center gap-2 border-b border-[#EEEBE5] px-4 py-3">
        <div className="inline-flex rounded-xl bg-[#F6F5F2] p-1 text-[14px]">
          {(
            [
              ["today", `오늘 ${today.length}`],
              ["week", `최근 7일 ${(items ?? []).length}`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`h-10 rounded-lg px-4 font-semibold ${tab === k ? "bg-white text-[#1F2328] shadow-sm" : "text-[#5B6470]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onPointerDown={() => setReveal(true)}
          onPointerUp={() => setReveal(false)}
          onPointerLeave={() => setReveal(false)}
          className="ml-auto flex h-10 select-none items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-[#5B6470] hover:bg-[#F6F5F2]"
          title="누르고 있는 동안만 이름이 다 보여요"
        >
          <Icon name="eye" size={17} /> 누르는 동안 이름 다 보기
        </button>
      </div>

      {items === null ? (
        <p className="px-4 py-12 text-center text-[14px] text-[#8A919A]">불러오는 중…</p>
      ) : err ? (
        <p className="px-4 py-12 text-center text-[14px] text-[#5B6470]">{err}</p>
      ) : list.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <p className="text-[15px] font-semibold text-[#1F2328]">{tab === "today" ? "오늘은 다 보냈어요" : "최근 7일 동안 빠진 케어가 없어요"}</p>
          <p className="mt-1 text-[13px] text-[#8A919A]">사진·세트·영상을 담은 상담 기록이 여기에 모여요.</p>
        </div>
      ) : (
        <ul className="divide-y divide-[#F1EFEA]">
          {list.map((it) => (
            <li key={it.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <span className="w-[52px] shrink-0 text-[14px] font-semibold tabular-nums text-[#1F2328]">{isToday(it.createdAt) ? hhmm(it.createdAt) : md(it.createdAt)}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[15px] font-bold">
                  {it.patientName ? (reveal ? it.patientName : it.maskedName) : <span className="font-semibold text-[#8A5A0A]">환자 미연결</span>}
                  {it.chairName && <span className="ml-2 text-[13px] font-medium text-[#8A919A]">{it.chairName}</span>}
                </span>
                <span className="text-[12.5px] text-[#5B6470]">
                  {[it.stories ? `이야기 ${it.stories}` : "", it.images ? `사진 ${it.images}` : "", it.videos ? `영상 ${it.videos}` : "", it.author ?? ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <button type="button" onClick={() => skip(it)} className="h-11 rounded-xl px-3 text-[13px] font-semibold text-[#5B6470] hover:bg-[#F6F5F2]">
                  안 보내도 돼요
                </button>
                <button
                  type="button"
                  onClick={() => setSending(it.id)}
                  className={`h-11 rounded-xl px-4 text-[14px] font-bold ${
                    it.patientId ? "bg-[#B04B32] text-white hover:bg-[#8E3A25]" : "border border-[#1D5F99] bg-white text-[#1D5F99] hover:bg-[#F4F8FC]"
                  }`}
                >
                  {it.patientId ? "보내기" : "환자 연결"}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-[#EEEBE5] px-4 py-3 text-[12.5px] text-[#5B6470]">
        <span>
          오늘 보낸 케어 <b className="text-[#1F2328]">{stats.sent}</b> · 열어 봄 <b className="text-[#1F2328]">{stats.opened}</b>
        </span>
        {undo && (
          <button type="button" onClick={restore} className="ml-auto h-9 rounded-lg bg-[#1F2328] px-3 font-semibold text-white">
            목록에서 뺐어요 · 되돌리기
          </button>
        )}
      </div>

      {sending && (
        <CareComposer
          consultationId={sending}
          onClose={() => {
            setSending(null);
            void load();
          }}
          onSent={() => {
            setSending(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
