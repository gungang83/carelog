"use client";

// spec 046 §7 — 설정 → 환자에게 보내기 → 받는 사람 명단 · 외부 연락처 (대표·관리자).
//   명단 = 직원 + 외부 연락처 묶음. '늘 같이 받기'는 직원만 있는 명단만(외부 사람은 매번 동의).
//   가족·보호자는 환자에게 딸려 환자 페이지에서 관리한다.
import { useEffect, useState, useTransition } from "react";
import {
  deleteCareContact,
  deleteRecipientList,
  getRecipientSettings,
  reorderRecipientLists,
  saveCareContact,
  saveRecipientList,
} from "@/app/actions/care-recipients";
import type { CareContactView, RecipientListView, StaffView } from "@/lib/care/recipients";

type Draft = { id?: string; name: string; description: string; always: boolean; staff: string[]; contacts: string[] };
const blank = (): Draft => ({ name: "", description: "", always: false, staff: [], contacts: [] });
const used = (iso: string | null) => {
  if (!iso) return "아직 안 씀";
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일에 씀`;
};

export function CareRecipientListsSettings() {
  const [lists, setLists] = useState<RecipientListView[] | null>(null);
  const [contacts, setContacts] = useState<CareContactView[]>([]);
  const [staff, setStaff] = useState<StaffView[]>([]);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cDraft, setCDraft] = useState<{ id?: string; phone: string; name: string; memo: string; optedOut: boolean } | null>(null);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();

  async function load() {
    const r = await getRecipientSettings();
    if (!r.ok) return setErr(r.message);
    setLists(r.lists);
    setContacts(r.contacts);
    setStaff(r.staff);
  }
  useEffect(() => {
    void load();
  }, []);

  if (err) return <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">{err}</div>;
  if (!lists) return <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-400">받는 사람 명단 불러오는 중…</div>;

  function saveList() {
    if (!draft) return;
    setMsg("");
    start(async () => {
      const r = await saveRecipientList(draft);
      if (!r.ok) return setMsg(r.message);
      setLists(r.lists);
      setDraft(null);
    });
  }
  function removeList(l: RecipientListView) {
    if (!confirm(`'${l.name}' 명단을 지울까요? 사람(직원·연락처)은 지워지지 않아요.`)) return;
    start(async () => {
      const r = await deleteRecipientList(l.id);
      if (!r.ok) return setMsg(r.message);
      setLists(lists!.filter((x) => x.id !== l.id));
    });
  }
  function move(i: number, d: -1 | 1) {
    const next = [...lists!];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setLists(next);
    void reorderRecipientLists(next.map((x) => x.id));
  }
  function saveContact() {
    if (!cDraft) return;
    setMsg("");
    start(async () => {
      const r = await saveCareContact(cDraft);
      if (!r.ok) return setMsg(r.message);
      setContacts((cs) => (cs.some((c) => c.id === r.contact.id) ? cs.map((c) => (c.id === r.contact.id ? r.contact : c)) : [...cs, r.contact]));
      setCDraft(null);
      void load();
    });
  }
  function removeContact(c: CareContactView) {
    if (!confirm(`${c.name || c.maskedPhone}을(를) 지울까요? 명단에서도 빠져요. 이미 보낸 기록은 남아요.`)) return;
    start(async () => {
      const r = await deleteCareContact(c.id);
      if (!r.ok) return setMsg(r.message);
      await load();
    });
  }

  const toggle = (arr: string[], id: string) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);

  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <p className="text-sm font-semibold text-slate-800">받는 사람 명단</p>
          <p className="text-xs text-slate-500">
            케어를 보낼 때 [명단에서]로 한 번에 더해요. 직원만 있는 명단은 &lsquo;늘 같이 받기&rsquo;로 해 두면 미리 골라져요.
          </p>
        </div>
        {lists.length === 0 && !draft && <p className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-500">아직 명단이 없어요. 보내기 화면에서 &lsquo;이 사람들을 명단으로 저장&rsquo;으로도 만들 수 있어요.</p>}
        <ul className="space-y-2">
          {lists.map((l, i) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-slate-800">
                  {l.name}
                  {l.always && <span className="ml-2 rounded bg-[#F4F8FC] px-1.5 py-0.5 text-[11px] font-semibold text-[#1D5F99]">늘 같이 받기</span>}
                </span>
                <span className="block truncate text-xs text-slate-500">
                  {[...l.staff.map((s) => s.name), ...l.contacts.map((c) => c.name || c.maskedPhone)].join(" · ")} · {used(l.usedAt)}
                </span>
              </span>
              <span className="flex items-center gap-1">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로" className="h-10 w-9 rounded-lg text-slate-400 hover:bg-slate-50 disabled:opacity-30">↑</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === lists.length - 1} aria-label="아래로" className="h-10 w-9 rounded-lg text-slate-400 hover:bg-slate-50 disabled:opacity-30">↓</button>
                <button
                  type="button"
                  onClick={() => setDraft({ id: l.id, name: l.name, description: l.description, always: l.always, staff: l.staff.map((s) => s.userId), contacts: l.contacts.map((c) => c.id) })}
                  className="h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  고치기
                </button>
                <button type="button" onClick={() => removeList(l)} className="h-10 rounded-lg px-2 text-xs text-slate-400 hover:text-slate-600">
                  지우기
                </button>
              </span>
            </li>
          ))}
        </ul>

        {draft ? (
          <div className="space-y-3 rounded-xl bg-slate-50 p-3">
            <div className="flex flex-wrap gap-2">
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="명단 이름 (예: 원장님과 실장님)" maxLength={30} className="h-11 w-56 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]" />
              <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="설명 (선택)" maxLength={60} className="h-11 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]" />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500">직원 (케어로그 알림)</p>
              <div className="flex flex-wrap gap-2">
                {staff.map((s) => {
                  const on = draft.staff.includes(s.userId);
                  return (
                    <button key={s.userId} type="button" aria-pressed={on} onClick={() => setDraft({ ...draft, staff: toggle(draft.staff, s.userId) })}
                      className={`h-10 rounded-full border px-3.5 text-sm ${on ? "border-[#1D5F99] bg-[#F4F8FC] font-semibold text-[#1D5F99]" : "border-slate-300 bg-white text-slate-600"}`}>
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500">외부 연락처 (문자 · 보낼 때마다 환자 동의)</p>
              {contacts.filter((c) => !c.optedOut).length === 0 ? (
                <p className="text-xs text-slate-400">아래 &lsquo;외부 연락처&rsquo;에서 먼저 넣어 주세요.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {contacts.filter((c) => !c.optedOut).map((c) => {
                    const on = draft.contacts.includes(c.id);
                    return (
                      <button key={c.id} type="button" aria-pressed={on} onClick={() => setDraft({ ...draft, contacts: toggle(draft.contacts, c.id), always: false })}
                        className={`h-10 rounded-full border px-3.5 text-sm ${on ? "border-[#B04B32] bg-[#FBF0EB] font-semibold text-[#8E3A25]" : "border-slate-300 bg-white text-slate-600"}`}>
                        {c.name || c.maskedPhone}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <label className={`flex min-h-11 items-center gap-2 text-sm ${draft.contacts.length ? "text-slate-400" : "text-slate-700"}`}>
              <input type="checkbox" checked={draft.always} disabled={draft.contacts.length > 0} onChange={(e) => setDraft({ ...draft, always: e.target.checked })} className="size-4 accent-[#1D5F99]" />
              늘 같이 받기 — 케어를 보낼 때 이 직원들이 미리 골라져요{draft.contacts.length > 0 && " (직원만 있는 명단만)"}
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={saveList} disabled={isPending || !draft.name.trim() || draft.staff.length + draft.contacts.length === 0} className="h-11 rounded-lg bg-[#1D5F99] px-4 text-sm font-semibold text-white disabled:opacity-50">
                {isPending ? "저장 중…" : "저장"}
              </button>
              <button type="button" onClick={() => setDraft(null)} className="h-11 rounded-lg px-3 text-sm text-slate-500">그만두기</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setDraft(blank())} className="h-11 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-[#1D5F99] hover:bg-slate-50">
            + 명단 만들기
          </button>
        )}
      </div>

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <p className="text-sm font-semibold text-slate-800">외부 연락처</p>
          <p className="text-xs text-slate-500">가족이 아닌 받는 사람(직원 개인 번호, 협진 병원 등). 번호는 뒷자리만 보여요. &lsquo;받지 않음&rsquo;이면 골라도 가지 않아요.</p>
        </div>
        <ul className="divide-y divide-slate-100">
          {contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 py-2">
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] font-semibold ${c.optedOut ? "text-slate-400 line-through" : "text-slate-800"}`}>{c.name || "이름 없음"}</span>
                <span className="block text-xs tabular-nums text-slate-500">
                  {c.maskedPhone}
                  {c.memo && ` · ${c.memo}`}
                  {c.optedOut && " · 받지 않음"}
                </span>
              </span>
              <button type="button" onClick={() => setCDraft({ id: c.id, phone: "", name: c.name, memo: c.memo, optedOut: c.optedOut })} className="h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                고치기
              </button>
              <button type="button" onClick={() => removeContact(c)} className="h-10 rounded-lg px-2 text-xs text-slate-400 hover:text-slate-600">
                지우기
              </button>
            </li>
          ))}
        </ul>
        {cDraft ? (
          <div className="space-y-2 rounded-xl bg-slate-50 p-3">
            <div className="flex flex-wrap gap-2">
              {!cDraft.id && (
                <input value={cDraft.phone} onChange={(e) => setCDraft({ ...cDraft, phone: e.target.value })} inputMode="numeric" placeholder="휴대폰 번호" className="h-11 w-40 rounded-lg border border-slate-300 bg-white px-3 text-sm tabular-nums outline-none focus:border-[#1D5F99]" />
              )}
              <input value={cDraft.name} onChange={(e) => setCDraft({ ...cDraft, name: e.target.value })} placeholder="이름" maxLength={30} className="h-11 w-44 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]" />
              <input value={cDraft.memo} onChange={(e) => setCDraft({ ...cDraft, memo: e.target.value })} placeholder="메모 (선택)" maxLength={60} className="h-11 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#1D5F99]" />
            </div>
            <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={cDraft.optedOut} onChange={(e) => setCDraft({ ...cDraft, optedOut: e.target.checked })} className="size-4 accent-[#1D5F99]" />
              받지 않음 (그만 받겠다고 하신 분)
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={saveContact} disabled={isPending} className="h-11 rounded-lg bg-[#1D5F99] px-4 text-sm font-semibold text-white disabled:opacity-50">
                {isPending ? "저장 중…" : "저장"}
              </button>
              <button type="button" onClick={() => setCDraft(null)} className="h-11 rounded-lg px-3 text-sm text-slate-500">그만두기</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setCDraft({ phone: "", name: "", memo: "", optedOut: false })} className="h-11 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-[#1D5F99] hover:bg-slate-50">
            + 외부 연락처 넣기
          </button>
        )}
      </div>
      {msg && <p className="text-sm text-[#B04B32]">{msg}</p>}
    </div>
  );
}
