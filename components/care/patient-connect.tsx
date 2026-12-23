"use client";

// spec 045 §4 — 환자 연결: 키보드 없이 숫자패드.
//   직원이 누르기: 뒤 4자리로 찾기(가린 이름) · 없으면 11자리 → 새 환자로
//   환자분이 직접 누르기: 휴대폰 번호 → 성함(화면 한글 자판) → 받기 동의 → 직원에게 돌려주기
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { careConsentDone, createCarePatient, findCarePatients, type CarePatientHit } from "@/app/actions/care";
import { composeHangul, DOUBLE, isConsonant, isVowel, KEY_ROWS } from "@/lib/hangul-compose";
import { Icon, Sheet, SheetHead } from "@/components/care/ui";
import { UNNAMED } from "@/lib/care/mask";

export type ConnectedPatient = { id: string; name: string; maskedName: string; consent?: { method: "self_kiosk" | "staff" } };

export function fmtPhone(d: string): string {
  if (!d.startsWith("010")) return d;
  const a = d.slice(0, 3);
  const b = d.slice(3, 7);
  const c = d.slice(7, 11);
  return [a, b, c].filter(Boolean).join(" - ");
}

export function Numpad({ onKey, size = "md", disabled }: { onKey: (k: string) => void; size?: "md" | "lg"; disabled?: boolean }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "erase", "0", "clear"];
  const h = size === "lg" ? "h-[72px] text-[30px]" : "h-16 text-[26px]";
  return (
    <div className="grid grid-cols-3 gap-2.5">
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          disabled={disabled}
          onClick={() => onKey(k)}
          aria-label={k === "erase" ? "지우기" : k === "clear" ? "모두 지우기" : k}
          className={`${h} flex items-center justify-center rounded-2xl border border-[#E4E2DC] bg-white font-semibold tabular-nums text-[#1F2328] shadow-[0_1px_0_#E4E2DC] transition active:scale-[0.97] active:bg-[#F0EEE8] disabled:opacity-40`}
        >
          {k === "erase" ? <Icon name="erase" size={26} /> : k === "clear" ? <span className="text-[15px] font-medium text-[#5B6470]">비우기</span> : k}
        </button>
      ))}
    </div>
  );
}

export function PatientConnect({
  onClose,
  onConnected,
  initialMode = "staff",
}: {
  onClose: () => void;
  onConnected: (p: ConnectedPatient) => void;
  initialMode?: "staff" | "self";
}) {
  const [mode, setMode] = useState<"staff" | "self">(initialMode);
  return (
    <Sheet onClose={onClose} label="환자 연결" full={mode === "self"} wide={mode === "staff"}>
      {mode === "staff" ? (
        <StaffConnect onClose={onClose} onConnected={onConnected} onSelf={() => setMode("self")} />
      ) : (
        <SelfEntry onClose={onClose} onConnected={onConnected} onStaff={() => setMode("staff")} />
      )}
    </Sheet>
  );
}

function ModeTabs({ mode, onStaff, onSelf }: { mode: "staff" | "self"; onStaff?: () => void; onSelf?: () => void }) {
  return (
    <div className="inline-flex rounded-xl border border-[#E4E2DC] bg-[#F6F5F2] p-1 text-[14px]">
      <button
        type="button"
        onClick={onStaff}
        className={`h-10 rounded-lg px-4 font-semibold ${mode === "staff" ? "bg-white text-[#1D5F99] shadow-sm" : "text-[#5B6470]"}`}
      >
        직원이 누르기
      </button>
      <button
        type="button"
        onClick={onSelf}
        className={`h-10 rounded-lg px-4 font-semibold ${mode === "self" ? "bg-white text-[#B04B32] shadow-sm" : "text-[#5B6470]"}`}
      >
        환자분이 직접 누르기
      </button>
    </div>
  );
}

// ── 직원이 누르기 ───────────────────────────────────────────────────

function StaffConnect({ onClose, onConnected, onSelf }: { onClose: () => void; onConnected: (p: ConnectedPatient) => void; onSelf: () => void }) {
  const [d, setD] = useState("");
  const [hits, setHits] = useState<CarePatientHit[] | null>(null);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();
  const seq = useRef(0);

  const full = d.startsWith("010");
  const ready = full ? d.length === 11 : d.length === 4;

  useEffect(() => {
    if (!ready) {
      setHits(null);
      return;
    }
    const n = ++seq.current;
    start(async () => {
      const r = await findCarePatients(d);
      if (n !== seq.current) return;
      setHits(r.ok ? r.hits : []);
      if (!r.ok) setMsg(r.message);
    });
  }, [d, ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("erase");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function press(k: string) {
    setMsg("");
    if (k === "erase") setD((v) => v.slice(0, -1));
    else if (k === "clear") setD("");
    else setD((v) => (v.length >= 11 ? v : v + k));
  }

  function createNew() {
    start(async () => {
      const r = await createCarePatient({ phone: d });
      if (!r.ok) return setMsg(r.message);
      onConnected({ id: r.patient.id, name: r.patient.name, maskedName: r.patient.maskedName });
    });
  }

  return (
    <>
      <SheetHead title="환자 연결" sub="휴대폰 번호 뒤 4자리만 눌러도 찾아요" onClose={onClose} right={<ModeTabs mode="staff" onSelf={onSelf} />} />
      <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-5 sm:grid-cols-[minmax(0,340px)_1fr] sm:p-7">
        <div className="flex flex-col gap-4">
          <div className="flex h-[76px] items-center justify-center rounded-2xl border border-[#E4E2DC] bg-white px-4">
            {d ? (
              <span className="text-[30px] font-semibold tabular-nums tracking-wide">{full ? fmtPhone(d) : d}</span>
            ) : (
              <span className="text-[17px] text-[#8A919A]">뒤 4자리 또는 010부터</span>
            )}
          </div>
          <Numpad onKey={press} />
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <p className="text-[13px] font-semibold text-[#5B6470]">
            {!ready ? "번호를 눌러 주세요" : isPending ? "찾는 중…" : hits && hits.length ? `${hits.length}명 찾았어요` : "이 번호로 등록된 분이 없어요"}
          </p>
          {hits?.map((h, i) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onConnected({ id: h.id, name: h.name, maskedName: h.maskedName })}
              className={`flex min-h-[64px] items-center gap-4 rounded-2xl border bg-white px-5 text-left transition hover:border-[#1D5F99] ${
                i === 0 && hits.length === 1 ? "border-[#1D5F99] ring-2 ring-[#1D5F99]/15" : "border-[#E4E2DC]"
              }`}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F4F8FC] text-[#1D5F99]">
                <Icon name="user" size={20} />
              </span>
              <span className="flex flex-col">
                <span className="text-[18px] font-bold">{h.maskedName}</span>
                <span className="text-[13px] tabular-nums text-[#5B6470]">{h.maskedPhone}</span>
              </span>
              <span className="ml-auto text-[#1D5F99]">
                <Icon name="chev" size={20} />
              </span>
            </button>
          ))}
          {ready && hits && (
            <div className="mt-1 rounded-2xl border border-dashed border-[#D3D0C8] bg-white/60 p-4 text-[14px] text-[#5B6470]">
              {d.length === 11 ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span>처음 오신 분이면</span>
                  <button
                    type="button"
                    onClick={createNew}
                    disabled={isPending}
                    className="h-11 rounded-xl border border-[#1D5F99] bg-white px-4 font-semibold text-[#1D5F99] hover:bg-[#F4F8FC] disabled:opacity-50"
                  >
                    새 환자로 (이름은 나중에)
                  </button>
                  <button type="button" onClick={onSelf} className="h-11 rounded-xl px-3 font-semibold text-[#B04B32] hover:bg-[#FDF7F4]">
                    환자분께 이름 받기
                  </button>
                </div>
              ) : (
                <span>처음 오신 분이면 010부터 번호를 끝까지 눌러 주세요.</span>
              )}
            </div>
          )}
          {msg && <p className="text-[13px] text-[#B04B32]">{msg}</p>}
          <p className="mt-auto pt-4 text-[12px] leading-5 text-[#8A919A]">옆 분도 보는 화면이라 이름 가운데 글자와 번호를 가려서 보여 드려요.</p>
        </div>
      </div>
    </>
  );
}

// ── 환자분이 직접 누르기 ────────────────────────────────────────────

type Step = "phone" | "confirm" | "name" | "consent" | "done";

function SelfEntry({ onClose, onConnected, onStaff }: { onClose: () => void; onConnected: (p: ConnectedPatient) => void; onStaff: () => void }) {
  const [step, setStep] = useState<Step>("phone");
  const [d, setD] = useState("010");
  const [keys, setKeys] = useState<string[]>([]);
  const [match, setMatch] = useState<CarePatientHit[]>([]);
  const [picked, setPicked] = useState<CarePatientHit | null>(null);
  const [needConsent, setNeedConsent] = useState(true);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();
  const name = useMemo(() => composeHangul(keys), [keys]);

  const steps: { k: Step[]; label: string }[] = [
    { k: ["phone", "confirm"], label: "휴대폰 번호" },
    { k: ["name"], label: "성함" },
    { k: ["consent", "done"], label: "받기 동의" },
  ];
  const at = steps.findIndex((s) => s.k.includes(step));

  function pressDigit(k: string) {
    setMsg("");
    if (k === "erase") setD((v) => (v.length > 3 ? v.slice(0, -1) : v));
    else if (k === "clear") setD("010");
    else setD((v) => (v.length >= 11 ? v : v + k));
  }

  function phoneNext() {
    if (d.length !== 11) return setMsg("휴대폰 번호 11자리를 눌러 주세요.");
    start(async () => {
      const r = await findCarePatients(d);
      // 이름 없이 등록된 분(이름 미지정)은 "○○님 맞으세요?"로 묻지 않고 이름부터 — 넣은 이름으로 바뀐다
      const hits = (r.ok ? r.hits : []).filter((h) => h.maskedName !== UNNAMED);
      setMatch(hits);
      if (hits.length) setStep("confirm");
      else setStep("name");
    });
  }

  async function choose(h: CarePatientHit) {
    setPicked(h);
    const done = await careConsentDone(h.id);
    setNeedConsent(!done);
    if (done) finish(h, false);
    else setStep("consent");
  }

  function pressJamo(k: string) {
    setMsg("");
    setKeys((v) => {
      const last = v[v.length - 1];
      // 같은 자음·모음 한 번 더 → 쌍자음(ㄱ→ㄲ, ㅐ→ㅒ)
      if (last && last === k && DOUBLE[k] && (isConsonant(k) || isVowel(k))) return [...v.slice(0, -1), DOUBLE[k]];
      return v.length >= 30 ? v : [...v, k];
    });
  }

  function nameNext(skip = false) {
    const n = skip ? "" : name.trim();
    if (!skip && n.length < 2) return setMsg("성함을 두 글자 이상 눌러 주세요.");
    if (skip) setKeys([]);
    setNeedConsent(true);
    setStep("consent");
  }

  function finish(h: CarePatientHit | null, consented: boolean) {
    start(async () => {
      let p = h;
      if (!p) {
        const r = await createCarePatient({ phone: d, name: name.trim() || undefined });
        if (!r.ok) return setMsg(r.message);
        p = r.patient;
      }
      setPicked(p);
      setStep("done");
      setTimeout(
        () => onConnected({ id: p!.id, name: p!.name, maskedName: p!.maskedName, consent: consented ? { method: "self_kiosk" } : undefined }),
        1400,
      );
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#FDF7F4]">
      <div className="flex shrink-0 items-center gap-3 px-5 py-3 sm:px-8">
        <ol className="flex items-center gap-2 text-[14px]">
          {steps.map((s, i) => (
            <li key={s.label} className="flex items-center gap-2">
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold ${
                  i < at ? "bg-[#B04B32] text-white" : i === at ? "border-2 border-[#B04B32] text-[#B04B32]" : "border border-[#D3D0C8] text-[#8A919A]"
                }`}
              >
                {i < at ? <Icon name="check" size={15} strokeWidth={2.2} /> : i + 1}
              </span>
              <span className={i === at ? "font-semibold text-[#8E3A25]" : "text-[#8A919A]"}>{s.label}</span>
              {i < steps.length - 1 && <span className="mx-1 h-px w-6 bg-[#E4D5CD]" />}
            </li>
          ))}
        </ol>
        <div className="ml-auto flex items-center gap-2">
          {step !== "done" && <ModeTabs mode="self" onStaff={onStaff} />}
          <button type="button" onClick={onClose} aria-label="닫기" className="flex h-11 w-11 items-center justify-center rounded-xl text-[#5B6470] hover:bg-white">
            <Icon name="close" size={20} />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 pb-6 sm:px-8">
        {step === "phone" && (
          <div className="flex w-full max-w-[420px] flex-col gap-5 pt-4">
            <h2 className="font-[family-name:var(--font-care-serif,inherit)] text-[28px] font-bold leading-tight text-[#1F2328]">
              휴대폰 번호를
              <br />
              눌러 주세요
            </h2>
            <p className="-mt-2 text-[15px] text-[#5B6470]">오늘 나눈 이야기를 이 번호로 보내 드려요.</p>
            <div className="flex h-[80px] items-center justify-center rounded-2xl border-2 border-[#E9D3C8] bg-white text-[32px] font-semibold tabular-nums">
              {fmtPhone(d)}
            </div>
            <Numpad onKey={pressDigit} size="lg" />
            {msg && <p className="text-[14px] text-[#B04B32]">{msg}</p>}
            <button
              type="button"
              onClick={phoneNext}
              disabled={d.length !== 11 || isPending}
              className="h-16 rounded-2xl bg-[#B04B32] text-[19px] font-bold text-white transition hover:bg-[#8E3A25] disabled:bg-[#D9B8AC]"
            >
              {isPending ? "확인하는 중…" : "다음"}
            </button>
          </div>
        )}

        {step === "confirm" && (
          <div className="flex w-full max-w-[460px] flex-col gap-4 pt-8">
            <h2 className="text-[26px] font-bold leading-tight">{match.length === 1 ? `${match[0].maskedName}님 맞으세요?` : "어느 분이세요?"}</h2>
            <p className="-mt-2 text-[15px] text-[#5B6470]">이 번호로 등록된 분이에요.</p>
            {match.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => void choose(h)}
                className="flex h-[72px] items-center gap-4 rounded-2xl border-2 border-[#E9D3C8] bg-white px-6 text-left text-[22px] font-bold hover:border-[#B04B32]"
              >
                {h.maskedName}
                <span className="ml-auto text-[16px] font-semibold text-[#B04B32]">{match.length === 1 ? "네, 맞아요" : "저예요"}</span>
              </button>
            ))}
            <button type="button" onClick={() => setStep("name")} className="h-14 rounded-2xl text-[16px] font-semibold text-[#5B6470] hover:bg-white">
              아니에요, 처음 왔어요
            </button>
          </div>
        )}

        {step === "name" && (
          <div className="flex w-full max-w-[760px] flex-col gap-4 pt-2">
            <h2 className="text-[26px] font-bold">성함을 눌러 주세요</h2>
            <div className="flex h-[76px] items-center rounded-2xl border-2 border-[#E9D3C8] bg-white px-6 text-[34px] font-bold tracking-wide">
              {name || <span className="text-[20px] font-medium text-[#B9AFA8]">예) 홍길동</span>}
              <span className="ml-0.5 inline-block h-9 w-[3px] animate-pulse bg-[#B04B32]" />
            </div>
            <div className="flex flex-col gap-2">
              {KEY_ROWS.map((row, ri) => (
                <div key={ri} className="flex justify-center gap-1.5 sm:gap-2">
                  {row.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => pressJamo(k)}
                      className="flex h-14 w-[9%] min-w-[44px] max-w-[64px] items-center justify-center rounded-xl border border-[#E4E2DC] bg-white text-[24px] font-semibold shadow-[0_1px_0_#E4E2DC] active:scale-95 active:bg-[#F0EEE8] sm:h-16"
                    >
                      {k}
                    </button>
                  ))}
                  {ri === 2 && (
                    <button
                      type="button"
                      onClick={() => setKeys((v) => v.slice(0, -1))}
                      aria-label="지우기"
                      className="flex h-14 w-[18%] min-w-[80px] max-w-[128px] items-center justify-center rounded-xl border border-[#E4E2DC] bg-[#F0EEE8] text-[#5B6470] sm:h-16"
                    >
                      <Icon name="erase" size={26} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <p className="text-center text-[13px] text-[#8A919A]">ㄲ·ㄸ·ㅃ·ㅆ·ㅉ는 같은 글자를 한 번 더 누르면 돼요.</p>
            {msg && <p className="text-center text-[14px] text-[#B04B32]">{msg}</p>}
            <div className="mx-auto flex w-full max-w-[460px] gap-3">
              <button type="button" onClick={() => nameNext(true)} className="h-16 flex-1 rounded-2xl border border-[#E4E2DC] bg-white text-[16px] font-semibold text-[#5B6470]">
                이름은 나중에 넣을게요
              </button>
              <button
                type="button"
                onClick={() => nameNext(false)}
                className="h-16 flex-[1.3] rounded-2xl bg-[#B04B32] text-[19px] font-bold text-white hover:bg-[#8E3A25]"
              >
                다음
              </button>
            </div>
          </div>
        )}

        {step === "consent" && (
          <div className="flex w-full max-w-[520px] flex-col gap-5 pt-8">
            <h2 className="text-[26px] font-bold leading-tight">상담 내용을 문자로 받으시겠어요?</h2>
            <div className="rounded-2xl border border-[#E9D3C8] bg-white p-5 text-[15px] leading-7 text-[#3A3F45]">
              <p>오늘 나눈 이야기·설명 사진·주의사항을 <b>휴대폰 문자 링크</b>로 보내 드려요.</p>
              <p className="mt-2 text-[14px] text-[#5B6470]">
                링크를 가진 분은 누구나 볼 수 있으니 가족과 나눠 보셔도 돼요. 원하지 않으시면 링크를 끌 수 있고, 나중에 휴대폰 번호로 로그인하면 언제든 다시 볼 수 있어요.
              </p>
            </div>
            {msg && <p className="text-[14px] text-[#B04B32]">{msg}</p>}
            <button
              type="button"
              onClick={() => finish(picked, true)}
              disabled={isPending}
              className="h-16 rounded-2xl bg-[#B04B32] text-[19px] font-bold text-white hover:bg-[#8E3A25] disabled:opacity-60"
            >
              {isPending ? "잠시만요…" : "동의하고 받기"}
            </button>
            {!needConsent && (
              <button type="button" onClick={() => finish(picked, false)} className="h-12 text-[15px] font-semibold text-[#5B6470]">
                건너뛰기
              </button>
            )}
          </div>
        )}

        {step === "done" && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#B04B32] text-white">
              <Icon name="check" size={34} strokeWidth={2.2} />
            </span>
            <h2 className="text-[26px] font-bold">고맙습니다</h2>
            <p className="text-[16px] text-[#5B6470]">화면을 직원에게 돌려 주세요.</p>
          </div>
        )}
      </div>
    </div>
  );
}
