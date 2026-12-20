"use client";

// spec 045 §7 — 보내는 번호(여러 개). 라디오를 누르면 곧바로 기본 번호가 바뀐다(✓ 저장됨, 실패하면 되돌림).
//   번호 넣는 길은 하나: 번호 + 테스트 받을 휴대폰 → 테스트 문자 → 나가면 목록에.
//   아직 솔라피에 등록되지 않은 번호는 '등록 기다리는 중'으로 남고, 운영팀이 등록하면 [다시 확인].
import { useState, useTransition } from "react";
import {
  addSmsSender,
  recheckSmsSender,
  removeSmsSender,
  setDefaultSmsSender,
  type SmsSendersState,
} from "@/app/actions/sms-sender";

const PLATFORM = "platform";
function fmt(d: string): string {
  const s = (d || "").replace(/\D/g, "");
  if (/^1[5-9]\d{6}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4)}`;
  if (s.startsWith("02")) return s.length > 9 ? `02-${s.slice(2, 6)}-${s.slice(6)}` : `02-${s.slice(2, 5)}-${s.slice(5)}`;
  if (s.length === 11) return `${s.slice(0, 3)}-${s.slice(3, 7)}-${s.slice(7)}`;
  if (s.length === 10) return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}`;
  return s;
}

export function SmsSendersSettings({ initial }: { initial: SmsSendersState }) {
  const [state, setState] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "help"; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState("");
  const [label, setLabel] = useState("");
  const [testTo, setTestTo] = useState("");
  const [isPending, start] = useTransition();

  const ready = state.rows.filter((r) => r.status === "ready");
  const pending = state.rows.filter((r) => r.status === "pending");
  const currentKey = state.platformIsDefault ? PLATFORM : (ready.find((r) => r.is_default)?.id ?? PLATFORM);

  function choose(key: string) {
    if (key === currentKey) return;
    const before = state;
    // 바로 반영해 보이고, 실패하면 되돌린다
    setState({
      ...state,
      platformIsDefault: key === PLATFORM,
      rows: state.rows.map((r) => ({ ...r, is_default: r.id === key })),
    });
    setMsg(null);
    start(async () => {
      const r = await setDefaultSmsSender(key);
      if (r.ok) {
        setState(r.state);
        setSaved(key);
        setTimeout(() => setSaved((s) => (s === key ? null : s)), 2500);
      } else {
        setState(before);
        setMsg({ tone: "err", text: r.message });
      }
    });
  }

  function add() {
    setMsg(null);
    start(async () => {
      const r = await addSmsSender({ phone, label, testTo });
      if (!r.ok) {
        setMsg({ tone: "err", text: r.message });
        return;
      }
      setState(r.state);
      setAdding(false);
      setPhone("");
      setLabel("");
      setMsg(
        r.pending
          ? { tone: "help", text: "아직 등록되지 않은 번호라 '등록 기다리는 중'으로 넣어 두었어요. 운영팀이 등록하면 [다시 확인]을 눌러 주세요." }
          : { tone: "ok", text: "테스트 문자가 나갔어요. 이제 이 번호로 보낼 수 있어요." },
      );
    });
  }

  function recheck(id: string, p: string) {
    setMsg(null);
    start(async () => {
      const r = await recheckSmsSender(id);
      if (!r.ok) return setMsg({ tone: "err", text: r.message });
      if (r.registered === true) {
        // 등록됐으면 테스트 문자로 마무리
        setAdding(true);
        setPhone(p);
        setLabel(state.rows.find((x) => x.id === id)?.label ?? "");
        setMsg({ tone: "help", text: "등록됐어요. 테스트 문자를 받아 마무리해 주세요." });
      } else if (r.registered === false) setMsg({ tone: "help", text: "아직 등록 전이에요. 운영팀이 등록하면 다시 눌러 주세요." });
      else setMsg({ tone: "help", text: "등록 여부를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." });
    });
  }

  function remove(id: string) {
    if (!window.confirm("이 번호를 목록에서 뺄까요?")) return;
    start(async () => {
      const r = await removeSmsSender(id);
      if (r.ok) setState(r.state);
      else setMsg({ tone: "err", text: r.message });
    });
  }

  if (!state.tableReady) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">
        보내는 번호를 여러 개 쓰려면 새 기능 SQL을 먼저 실행해 주세요(spec 045).
      </div>
    );
  }

  const Row = ({ k, title, sub, active }: { k: string; title: string; sub: string; active: boolean }) => (
    <label
      className={`flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${
        active ? "border-[#1D5F99] bg-[#F4F8FC]" : "border-slate-200 bg-white hover:bg-slate-50"
      }`}
    >
      <input type="radio" name="sms-sender" checked={active} onChange={() => choose(k)} className="size-4 accent-[#1D5F99]" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold tabular-nums text-slate-800">{title}</span>
        <span className="block text-xs text-slate-500">{sub}</span>
      </span>
      {saved === k && <span className="text-xs font-semibold text-emerald-700">✓ 저장됨</span>}
    </label>
  );

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <p className="text-sm font-semibold text-slate-800">보내는 번호</p>
        <p className="text-xs text-slate-500">고른 번호가 기본으로 미리 골라져요. 보낼 때 다른 번호로 바꿀 수 있어요.</p>
      </div>
      <div className="space-y-2" role="radiogroup">
        {ready.map((r) => (
          <div key={r.id} className="flex items-center gap-1">
            <div className="flex-1">
              <Row k={r.id} title={fmt(r.phone)} sub={r.label} active={currentKey === r.id} />
            </div>
            <button
              type="button"
              onClick={() => remove(r.id)}
              className="h-11 rounded-lg px-2 text-xs text-slate-400 hover:bg-slate-50 hover:text-slate-600"
              aria-label={`${fmt(r.phone)} 빼기`}
            >
              빼기
            </button>
          </div>
        ))}
        <Row
          k={PLATFORM}
          title={state.platformPhone ? fmt(state.platformPhone) : "케어로그 기본 번호"}
          sub="케어로그 기본 번호 — 따로 등록하지 않아도 돼요"
          active={currentKey === PLATFORM}
        />
        {pending.map((r) => (
          <div key={r.id} className="flex min-h-[56px] items-center gap-3 rounded-xl border border-dashed border-slate-300 px-3 py-2">
            <span className="size-4 shrink-0 rounded-full border border-slate-300" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold tabular-nums text-slate-500">{fmt(r.phone)}</span>
              <span className="block text-xs text-amber-700">{r.label} · 등록 기다리는 중</span>
            </span>
            <button
              type="button"
              onClick={() => recheck(r.id, r.phone)}
              disabled={isPending}
              className="h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              다시 확인
            </button>
            <button type="button" onClick={() => remove(r.id)} className="h-10 rounded-lg px-2 text-xs text-slate-400 hover:text-slate-600">
              빼기
            </button>
          </div>
        ))}
      </div>

      {adding ? (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3">
          <div className="flex flex-wrap gap-2">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              placeholder="보낼 번호 (02-000-0000)"
              className="h-11 w-48 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]"
            />
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="이름 (예: 데스크)"
              maxLength={20}
              className="h-11 w-36 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              inputMode="tel"
              placeholder="테스트 받을 내 휴대폰"
              className="h-11 w-48 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]"
            />
            <button
              type="button"
              onClick={add}
              disabled={isPending || phone.replace(/\D/g, "").length < 8 || testTo.replace(/\D/g, "").length < 10}
              className="h-11 rounded-lg bg-[#1D5F99] px-4 text-sm font-semibold text-white disabled:opacity-40"
            >
              {isPending ? "보내는 중…" : "테스트 문자 받기"}
            </button>
            <button type="button" onClick={() => setAdding(false)} className="h-11 rounded-lg px-3 text-sm text-slate-500 hover:bg-white">
              취소
            </button>
          </div>
          <p className="text-xs text-slate-500">테스트 문자가 실제로 나가면 목록에 들어가요.</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="h-11 rounded-lg border border-dashed border-slate-300 px-4 text-sm font-semibold text-slate-600 hover:border-[#1D5F99] hover:text-[#1D5F99]"
        >
          + 번호 추가
        </button>
      )}
      {msg && (
        <p className={`text-xs ${msg.tone === "err" ? "text-red-600" : msg.tone === "ok" ? "text-emerald-700" : "text-slate-600"}`}>{msg.text}</p>
      )}
    </div>
  );
}
