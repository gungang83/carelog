"use client";

// spec 045 §5·§8 — 케어 이름 + 안 보낸 케어 알림(만든 뒤 N분 · 알림 시간대 · 요일 · 마감 요약 · 받는 곳).
import { useState, useTransition } from "react";
import { careNameFor, type CareReminder, type ConsultSettings } from "@/lib/consult-settings";
import { updateConsultSettings } from "@/app/actions/consult-settings";

const AFTER = [15, 30, 60, 120, 240];
const DAYS = ["일", "월", "화", "수", "목", "금", "토"];
const afterLabel = (m: number) => (m < 60 ? `${m}분` : `${m / 60}시간`);

function Toggle({ on, onChange, label, sub }: { on: boolean; onChange: (v: boolean) => void; label: string; sub?: string }) {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-slate-800">{label}</span>
        {sub && <span className="block text-xs text-slate-500">{sub}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? "bg-[#1D5F99]" : "bg-slate-300"}`}
      >
        <span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </label>
  );
}

export function CareSettings({
  initial,
  institutionName,
  slackConnected,
}: {
  initial: ConsultSettings;
  institutionName: string;
  slackConnected: boolean;
}) {
  const [name, setName] = useState(initial.care_name);
  const [r, setR] = useState<CareReminder>(initial.care_reminder);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();
  const set = (patch: Partial<CareReminder>) => setR((v) => ({ ...v, ...patch }));

  const save = () => {
    setMsg("");
    start(async () => {
      const res = await updateConsultSettings({ care_name: name, care_reminder: r });
      if (res.ok) {
        setName(res.settings.care_name);
        setR(res.settings.care_reminder);
        setMsg("✓ 저장됨");
      } else setMsg(res.message);
      setTimeout(() => setMsg(""), 3000);
    });
  };

  const auto = careNameFor(institutionName, "");
  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <p className="text-sm font-semibold text-slate-800">케어 이름</p>
        <p className="mb-2 text-xs text-slate-500">환자에게 보내는 문자와 화면에 이 이름이 나와요.</p>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={auto}
          maxLength={20}
          className="h-11 w-60 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-[#B04B32]"
        />
        <span className="ml-2 text-xs text-slate-400">비워 두면 &lsquo;{auto}&rsquo;</span>
      </div>

      <div className="border-t border-slate-100 pt-4">
        <Toggle on={r.enabled} onChange={(v) => set({ enabled: v })} label="안 보낸 케어 알림" sub="사진·세트·영상을 담았는데 보내지 않은 기록을 알려 드려요" />
        {r.enabled && (
          <div className="mt-3 space-y-4">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500">만든 뒤 이만큼 지나도 안 보냈으면</p>
              <div className="flex flex-wrap gap-1.5">
                {AFTER.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => set({ after_minutes: m })}
                    className={`h-10 rounded-lg px-3.5 text-sm font-semibold ${r.after_minutes === m ? "bg-[#1D5F99] text-white" : "border border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                  >
                    {afterLabel(m)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500">알림 받는 시간</p>
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                <input type="time" value={r.start} onChange={(e) => set({ start: e.target.value })} className="h-10 rounded-lg border border-slate-300 px-2" />
                <span>부터</span>
                <input type="time" value={r.end} onChange={(e) => set({ end: e.target.value })} className="h-10 rounded-lg border border-slate-300 px-2" />
                <span>까지</span>
              </div>
              <div className="mt-2 flex gap-1">
                {DAYS.map((d, i) => {
                  const on = r.days.includes(i);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => set({ days: on ? r.days.filter((x) => x !== i) : [...r.days, i].sort() })}
                      className={`size-10 rounded-full text-sm font-semibold ${on ? "bg-[#1D5F99] text-white" : "border border-slate-200 text-slate-500"}`}
                      aria-pressed={on}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">시작 전에 만든 건은 시작 시간에 모아서 알려 드려요. 한 기록에 한 번만, 여러 건이면 한 번에 묶어서요.</p>
            </div>
            <Toggle on={r.digest} onChange={(v) => set({ digest: v })} label={`${r.end}에 오늘 남은 것 한 번 더`} sub="마감 무렵 남은 건수를 요약해서" />
            <div className="space-y-1 rounded-xl bg-slate-50 px-3 py-2">
              <p className="pt-1 text-xs font-semibold text-slate-500">받는 곳</p>
              <Toggle on={r.push} onChange={(v) => set({ push: v })} label="상담한 직원 휴대폰" sub="케어로그 알림" />
              <Toggle
                on={r.slack_channel}
                onChange={(v) => set({ slack_channel: v })}
                label="슬랙 채널"
                sub={slackConnected ? "연결한 채널로" : "아래에서 슬랙을 먼저 연결해 주세요"}
              />
              <Toggle on={r.slack_dm} onChange={(v) => set({ slack_dm: v })} label="슬랙 개인 메시지" sub="상담한 직원의 슬랙 이메일이 같을 때" />
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={isPending} className="h-10 rounded-lg bg-[#1D5F99] px-4 text-sm font-semibold text-white disabled:opacity-50">
          {isPending ? "저장 중…" : "저장"}
        </button>
        {msg && <span className={`text-xs ${msg.startsWith("✓") ? "text-emerald-700" : "text-red-600"}`}>{msg}</span>}
      </div>
    </div>
  );
}
