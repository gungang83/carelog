"use client";

// spec 047 ② — 이름 미지정 환자 모아 보기(진료 끝나고 한꺼번에 정리).
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { countUnnamedPatients, listUnnamedPatients, type UnnamedPatient } from "@/app/actions/patient-name";
import { NamePatientButton } from "@/components/patients/name-patient";
import { Icon } from "@/components/care/ui";

const when = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function UnnamedPatientsList() {
  const [items, setItems] = useState<UnnamedPatient[] | null>(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<string>("");

  const load = useCallback(async () => {
    const r = await listUnnamedPatients();
    if (!r.ok) return setErr(r.message);
    setItems(r.items);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (err) return <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{err}</p>;
  if (!items) return <p className="py-10 text-center text-sm text-slate-400">불러오는 중…</p>;
  return (
    <div className="space-y-3">
      {done && <p className="rounded-xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{done}</p>}
      {items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center">
          <p className="text-[15px] font-semibold text-slate-800">이름 미지정 환자가 없어요</p>
          <p className="mt-1 text-sm text-slate-500">번호로만 먼저 등록한 분이 생기면 여기에 모여요.</p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
              <span className="min-w-0 flex-1">
                <Link href={`/patients/${p.id}`} className="block text-[15px] font-semibold text-slate-800 hover:underline">
                  이름 미지정 <span className="tabular-nums text-slate-500">· …{p.last4}</span>
                </Link>
                <span className="block text-xs text-slate-500">
                  {p.lastConsultAt ? `${when(p.lastConsultAt)} 상담` : `${when(p.createdAt)} 등록`}
                  {p.chairName ? ` · ${p.chairName}` : ""}
                  {p.consultCount > 1 ? ` · 상담 ${p.consultCount}건` : ""}
                </span>
                {p.suggested && <span className="mt-1 inline-block rounded bg-[#FDF7F4] px-2 py-0.5 text-xs font-semibold text-[#8E3A25]">환자분이 &lsquo;{p.suggested}&rsquo;(이)라고 남겼어요</span>}
              </span>
              <NamePatientButton
                patientId={p.id}
                last4={p.last4}
                suggested={p.suggested}
                className="h-10 shrink-0 rounded-lg bg-[#1D5F99] px-4 text-sm font-semibold text-white hover:bg-[#174E7E]"
                onDone={(r) => {
                  setItems((v) => (v ?? []).filter((x) => x.id !== p.id));
                  setDone(r.merged ? `${r.name}님 기록으로 합쳤어요.` : `'${r.name}'(으)로 이름을 넣었어요.`);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 홈 한 줄 — 화면이 뜬 뒤 가볍게 센다 */
export function UnnamedPatientsBanner() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      void countUnnamedPatients()
        .then((c) => alive && setN(c))
        .catch(() => {});
    }, 500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, []);
  if (!n) return null;
  return (
    <Link
      href="/patients/unnamed"
      className="flex min-h-[52px] items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 text-amber-900 transition hover:bg-amber-50"
    >
      <Icon name="user" size={18} />
      <span className="flex-1 text-[15px] font-semibold">
        이름 미지정 환자 <b className="tabular-nums">{n}</b>명 · 이름을 넣어 주세요
      </span>
      <span className="text-[13px] font-semibold">정리하기</span>
      <Icon name="chev" size={16} />
    </Link>
  );
}
