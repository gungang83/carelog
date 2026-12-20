"use client";

// spec 046 §8 — 환자 페이지 "가족·보호자 연락처": 동의 기록 · 늘 같이 받기 · 끄기(동의 철회) · 더하기.
import { useEffect, useState, useTransition } from "react";
import { listPatientContacts, updatePatientContact } from "@/app/actions/care-recipients";
import { relationLabel, type PatientContactView } from "@/lib/care/recipients";
import { FamilySheet } from "@/components/care/recipients-panel";
import { maskMiddle } from "@/lib/care/mask";

const METHOD: Record<string, string> = { self_kiosk: "환자분이 화면에서 동의", staff: "직원이 확인", guardian: "보호자가 대신 동의" };
const day = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
};

export function PatientContacts({ patientId, patientName }: { patientId: string; patientName: string }) {
  const [rows, setRows] = useState<PatientContactView[] | null>(null);
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const [isPending, start] = useTransition();

  async function load() {
    const r = await listPatientContacts(patientId);
    if (!r.ok) return setErr(r.message);
    setRows(r.contacts);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  function patch(id: string, p: { always?: boolean; active?: boolean }) {
    if (p.active === false && !confirm("이 연락처를 끌까요? 앞으로 케어가 가지 않아요(동의 철회). 다시 보내려면 동의를 새로 받아야 해요.")) return;
    start(async () => {
      const r = await updatePatientContact(id, p);
      if (!r.ok) return setErr(r.message);
      setRows((rs) => (rs ?? []).map((x) => (x.id === id ? r.contact : x)));
    });
  }

  return (
    <div>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-sky-600">가족·보호자 연락처</p>
          <p className="mt-1 text-xs text-slate-500">케어를 같이 받을 분이에요. 환자분 동의가 있어야 보내요.</p>
        </div>
        {rows && (
          <button type="button" onClick={() => setAdding(true)} className="h-10 shrink-0 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-[#1D5F99] hover:bg-slate-50">
            + 더하기
          </button>
        )}
      </div>
      {err ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800">{err}</p>
      ) : !rows ? (
        <p className="text-sm text-slate-400">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-500">아직 없어요. 케어를 보낼 때 [+ 가족·보호자]로도 더할 수 있어요.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((c) => (
            <li key={c.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 ${c.active ? "" : "opacity-50"}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-slate-800">
                  {c.name ? `${c.name} (${relationLabel(c.relation)})` : relationLabel(c.relation)}
                  <span className="ml-2 text-xs font-normal tabular-nums text-slate-500">{c.maskedPhone}</span>
                </span>
                <span className="block text-xs text-slate-500">
                  {c.active ? (c.consentAt ? `${day(c.consentAt)} ${METHOD[c.consentMethod ?? ""] ?? "동의"}` : "동의 기록 없음") : "꺼 둠(동의 철회)"}
                </span>
              </span>
              {c.active ? (
                <>
                  <label className="flex min-h-10 items-center gap-1.5 text-xs text-slate-600">
                    <input type="checkbox" checked={c.always} disabled={isPending} onChange={(e) => patch(c.id, { always: e.target.checked })} className="size-4 accent-[#1D5F99]" />
                    늘 같이 받기
                  </label>
                  <button type="button" onClick={() => patch(c.id, { active: false })} disabled={isPending} className="h-10 rounded-lg px-2 text-xs text-slate-400 hover:text-slate-600">
                    끄기
                  </button>
                </>
              ) : (
                <span className="text-xs text-slate-400">다시 보내려면 [+ 더하기]에서 같은 번호로 동의를 받아요</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <FamilySheet
          patient={{ id: patientId, maskedName: maskMiddle(patientName), maskedPhone: "", hasPhone: false }}
          onClose={() => setAdding(false)}
          onPickExisting={() => {
            setAdding(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
