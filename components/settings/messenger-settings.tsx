"use client";

// spec 045 §8 — 슬랙 연결. [슬랙에 연결] → 슬랙 창에서 채널 고르기 → 돌아오면 연결됨.
//   슬랙에는 환자 정보(이름·번호·내용)를 보내지 않는다 — 건수와 케어로그 링크만.
import { useEffect, useState, useTransition } from "react";
import { disconnectSlack, testSlack, type MessengerState } from "@/app/actions/messenger";

const RESULT: Record<string, { tone: "ok" | "err"; text: string }> = {
  connected: { tone: "ok", text: "슬랙에 연결됐어요. [테스트 보내기]로 채널에 잘 오는지 확인해 보세요." },
  cancelled: { tone: "err", text: "슬랙 창에서 취소했어요. 다시 연결할 수 있어요." },
  bad_state: { tone: "err", text: "연결 시간이 지났어요. 다시 눌러 주세요." },
  forbidden: { tone: "err", text: "기관 대표 또는 관리자만 연결할 수 있어요." },
  no_institution: { tone: "err", text: "기관 정보를 찾지 못했어요." },
  not_configured: { tone: "err", text: "케어로그 쪽 슬랙 설정이 아직이에요. 운영팀에 알려 주세요." },
  vault: { tone: "err", text: "연결 정보를 안전하게 넣지 못했어요. 새 기능 SQL(spec 045)을 실행했는지 확인해 주세요." },
  save: { tone: "err", text: "연결은 됐지만 저장하지 못했어요. 다시 시도해 주세요." },
};

function SlackMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <path d="M9 3.5v6M15 14.5v6M3.5 15h6M14.5 9h6" />
      <path d="M9 9.5H5a1.5 1.5 0 1 1 0-3h4M15 14.5h4a1.5 1.5 0 1 1 0 3h-4M14.5 9V5a1.5 1.5 0 1 1 3 0v4M9.5 15v4a1.5 1.5 0 1 1-3 0v-4" />
    </svg>
  );
}

export function MessengerSettings({ initial, result }: { initial: MessengerState; result?: string }) {
  const [state, setState] = useState(initial);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(result ? (RESULT[result] ?? null) : null);
  const [isPending, start] = useTransition();
  useEffect(() => setState(initial), [initial]);

  const s = state.slack;
  const test = () =>
    start(async () => {
      const r = await testSlack();
      setMsg(r.ok ? { tone: "ok", text: "테스트를 보냈어요. 채널을 확인해 보세요." } : { tone: "err", text: r.message });
    });
  const off = () => {
    if (!window.confirm("슬랙 연결을 끊을까요? 마감 알림이 슬랙으로 가지 않아요.")) return;
    start(async () => {
      const r = await disconnectSlack();
      if (r.ok) {
        setState({ ...state, slack: null });
        setMsg({ tone: "ok", text: "연결을 끊었어요." });
      } else setMsg({ tone: "err", text: r.message });
    });
  };

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-slate-600">
          <SlackMark />
        </span>
        <div>
          <p className="text-sm font-semibold text-slate-800">슬랙으로 알림 받기</p>
          <p className="text-xs text-slate-500">안 보낸 케어 건수와 케어로그 링크만 보내요. 환자 이름·번호·내용은 슬랙에 가지 않아요.</p>
        </div>
      </div>

      {!state.tableReady ? (
        <p className="text-sm text-slate-600">슬랙 연결을 쓰려면 새 기능 SQL을 먼저 실행해 주세요(spec 045).</p>
      ) : !state.configured ? (
        <p className="text-sm text-slate-600">케어로그 쪽 슬랙 앱 설정이 아직이에요. 준비되면 여기서 바로 연결할 수 있어요.</p>
      ) : s ? (
        <>
          {s.status === "broken" && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              최근 슬랙으로 보내지 못했어요{s.lastError ? ` (${s.lastError})` : ""}. [채널 바꾸기]로 다시 연결해 주세요.
            </p>
          )}
          <div className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm">
            <p className="font-semibold text-slate-800">
              {s.teamName ?? "슬랙"} · <span className="text-[#1D5F99]">#{(s.channelName ?? "").replace(/^#/, "") || "채널"}</span>
            </p>
            <p className="text-xs text-slate-500">
              {s.connectedName ? `${s.connectedName} 님이 연결 · ` : ""}
              {new Date(s.connectedAt).toLocaleDateString("ko-KR")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={test} disabled={isPending} className="h-10 rounded-lg bg-[#1D5F99] px-4 text-sm font-semibold text-white disabled:opacity-50">
              테스트 보내기
            </button>
            <a href="/api/slack/install" className="inline-flex h-10 items-center rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              채널 바꾸기
            </a>
            <button type="button" onClick={off} disabled={isPending} className="h-10 rounded-lg px-3 text-sm text-slate-500 hover:bg-slate-50">
              끊기
            </button>
          </div>
        </>
      ) : (
        <a href="/api/slack/install" className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#1F2328] px-4 text-sm font-semibold text-white hover:bg-black">
          <SlackMark /> 슬랙에 연결
        </a>
      )}
      {msg && <p className={`text-xs ${msg.tone === "err" ? "text-red-600" : "text-emerald-700"}`}>{msg.text}</p>}
    </div>
  );
}
