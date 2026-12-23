"use client";

// spec 047 ①③ — 이름 미지정 환자에게 이름 넣기: 새 이름으로 저장 · 이미 있는 환자와 같은 분이면 합치기.
//   환자분이 링크에서 남긴 성함(④)이 있으면 맨 위에 [맞아요]로.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { dismissNameSuggestion, findPatientsByName, getNameSuggestion, mergePatientInto, namePatient, type NameMatch } from "@/app/actions/patient-name";
import { Icon, Sheet, SheetHead } from "@/components/care/ui";

export type NamedResult = { patientId: string; name: string; merged: boolean };

export function NamePatientSheet({
  patientId,
  last4,
  suggested,
  onClose,
  onDone,
}: {
  patientId: string;
  last4: string;
  suggested?: string | null;
  onClose: () => void;
  onDone: (r: NamedResult) => void;
}) {
  const [name, setName] = useState("");
  const [hits, setHits] = useState<NameMatch[]>([]);
  const [confirm, setConfirm] = useState<{ hit: NameMatch; phoneDiff?: { from: string; to: string } } | null>(null);
  const [sugg, setSugg] = useState(suggested ?? null);
  // 남긴 성함을 모르고 열었으면(카드·환자 페이지) 한 번 물어본다
  useEffect(() => {
    if (suggested !== undefined) return;
    void getNameSuggestion(patientId).then((v) => v && setSugg(v));
  }, [patientId, suggested]);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();

  // 이름을 치는 동안 같은 이름의 기존 환자(0.3초 쉬었다가)
  useEffect(() => {
    const q = name.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      void findPatientsByName(q, patientId).then((r) => r.ok && setHits(r.hits));
    }, 300);
    return () => clearTimeout(t);
  }, [name, patientId]);

  function saveNew(n = name) {
    setMsg("");
    start(async () => {
      const r = await namePatient(patientId, n);
      if (!r.ok) return setMsg(r.message);
      onDone({ patientId, name: r.name, merged: false });
    });
  }

  function merge(hit: NameMatch, force = false) {
    setMsg("");
    start(async () => {
      const r = await mergePatientInto(patientId, hit.id, force);
      if (!r.ok) {
        if ("phoneDiff" in r && r.phoneDiff) return setConfirm({ hit, phoneDiff: r.phoneDiff });
        return setMsg(r.message);
      }
      onDone({ patientId: hit.id, name: r.name, merged: true });
    });
  }

  return (
    <Sheet onClose={onClose} label="이름 넣기">
      <SheetHead title="이름 넣기" sub={`이름 미지정 · 번호 뒤 ${last4}`} onClose={onClose} />
      <div className="space-y-4 overflow-y-auto p-5">
        {sugg && !confirm && (
          <div className="rounded-2xl border border-[#E8C9BC] bg-[#FDF7F4] p-4">
            <p className="text-[14px] text-[#5B4A43]">
              환자분이 케어 링크에서 <b className="text-[#1F2328]">&lsquo;{sugg}&rsquo;</b>(이)라고 남겼어요.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => saveNew(sugg)} disabled={isPending} className="h-11 rounded-xl bg-[#1D5F99] px-4 text-[14px] font-semibold text-white disabled:opacity-50">
                맞아요 · 이 이름으로
              </button>
              <button type="button" onClick={() => setName(sugg)} className="h-11 rounded-xl border border-[#DAD7CF] bg-white px-4 text-[14px] font-semibold text-[#1F2328]">
                이미 있는 환자인지 찾기
              </button>
              <button
                type="button"
                onClick={() => start(async () => { await dismissNameSuggestion(patientId); setSugg(null); })}
                className="h-11 rounded-xl px-3 text-[13px] text-[#5B6470]"
              >
                아니에요
              </button>
            </div>
          </div>
        )}

        {confirm ? (
          <div className="space-y-3 rounded-2xl border border-[#F0D9A8] bg-[#FFF8E8] p-4">
            <p className="flex gap-2 text-[14px] leading-6 text-[#8A5A0A]">
              <Icon name="alert" size={18} className="mt-1 shrink-0" />
              <span>
                번호가 달라요. 이름 미지정 {confirm.phoneDiff?.from} · {confirm.hit.name} {confirm.phoneDiff?.to}
                <br />
                합치면 {confirm.hit.name}님 번호({confirm.phoneDiff?.to})를 그대로 두고, 이미 보낸 케어 링크는 계속 열려요.
              </span>
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => merge(confirm.hit, true)} disabled={isPending} className="h-11 rounded-xl bg-[#1D5F99] px-4 text-[14px] font-semibold text-white disabled:opacity-50">
                {isPending ? "합치는 중…" : "그래도 합치기"}
              </button>
              <button type="button" onClick={() => setConfirm(null)} className="h-11 rounded-xl px-3 text-[14px] text-[#5B6470]">
                돌아가기
              </button>
            </div>
          </div>
        ) : (
          <>
            <label className="block">
              <span className="mb-2 block text-[13px] font-semibold text-[#5B6470]">성함</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                placeholder="예: 송정현"
                maxLength={20}
                className="h-12 w-full rounded-xl border border-[#DAD7CF] bg-white px-4 text-[16px] outline-none focus:border-[#1D5F99]"
              />
            </label>

            {hits.length > 0 && (
              <div>
                <p className="mb-2 text-[13px] font-semibold text-[#5B6470]">이미 있는 환자 — 같은 분이면 합쳐 주세요</p>
                <ul className="divide-y divide-[#EEEBE5] overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white">
                  {hits.map((h) => (
                    <li key={h.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold">
                          {h.name}
                          {h.samePhone && <span className="ml-2 rounded bg-[#E7F1E6] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#2F6B2C]">같은 번호</span>}
                        </span>
                        <span className="block text-[12.5px] tabular-nums text-[#8A919A]">
                          {h.chartNo ? `차트 ${h.chartNo} · ` : ""}
                          {h.hasPhone ? h.maskedPhone : "번호 없음"}
                        </span>
                      </span>
                      <button type="button" onClick={() => merge(h)} disabled={isPending} className="h-10 shrink-0 rounded-lg border border-[#1D5F99] px-3 text-[13px] font-semibold text-[#1D5F99] hover:bg-[#F4F8FC] disabled:opacity-50">
                        같은 분 · 합치기
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-[12px] text-[#8A919A]">합치면 상담 기록·보낸 케어·가족 연락처가 그 환자에게 옮겨지고, 이름 미지정 환자는 지워져요.</p>
              </div>
            )}

            {msg && <p className="text-[13.5px] text-[#B04B32]">{msg}</p>}
            <button
              type="button"
              onClick={() => saveNew()}
              disabled={isPending || name.trim().length < 2}
              className="h-12 w-full rounded-xl bg-[#1D5F99] text-[15px] font-semibold text-white disabled:opacity-40"
            >
              {isPending ? "저장 중…" : hits.length ? "다른 분이에요 · 새 이름으로 저장" : "이 이름으로 저장"}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** 카드·환자 페이지·모아 보기에 두는 [이름 넣기] 버튼 */
export function NamePatientButton({
  patientId,
  last4,
  suggested,
  onDone,
  className,
  label = "이름 넣기",
}: {
  patientId: string;
  last4: string;
  suggested?: string | null;
  onDone?: (r: NamedResult) => void;
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? "inline-flex min-h-8 items-center rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"}
      >
        {suggested ? `'${suggested}' 확인` : label}
      </button>
      {open && (
        <NamePatientSheet
          patientId={patientId}
          last4={last4}
          suggested={suggested}
          onClose={() => setOpen(false)}
          onDone={(r) => {
            setOpen(false);
            onDone?.(r);
          }}
        />
      )}
    </>
  );
}

/** 환자 페이지 머리 — 이름 미지정이면 [이름 넣기]. 합치면 합친 환자 페이지로 */
export function NamePatientHeaderAction({ patientId, last4, suggested }: { patientId: string; last4: string; suggested?: string | null }) {
  const router = useRouter();
  return (
    <NamePatientButton
      patientId={patientId}
      last4={last4}
      suggested={suggested}
      onDone={(r) => (r.merged ? router.replace(`/patients/${r.patientId}`) : router.refresh())}
    />
  );
}
