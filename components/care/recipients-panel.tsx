"use client";

// spec 046 §3 — 보내기 화면 "받는 사람" 칸.
//   환자 본인(기본) · 가족·보호자(환자에게 딸림 · 동의 기록) · 직원(케어로그 알림) · 명단 · 번호로(외부 연락처).
//   번호는 뒷자리 4개만 보인다. 한 번에 6명까지. 명단으로 저장 = 대표·관리자.
import { useMemo, useState, useTransition } from "react";
import {
  addCareContact,
  addPatientContact,
  classifyNumber,
  markListsUsed,
  saveRecipientList,
} from "@/app/actions/care-recipients";
import {
  MAX_CARE_RECIPIENTS,
  RELATIONS,
  pickCount,
  relationLabel,
  type CareContactView,
  type ConsentMethod,
  type PatientContactView,
  type RecipientOptions,
  type RecipientPicks,
  type Relation,
} from "@/lib/care/recipients";
import { Numpad, fmtPhone } from "@/components/care/patient-connect";
import { Icon, Sheet, SheetHead } from "@/components/care/ui";
import { UNNAMED, nim } from "@/lib/care/mask";

export type PanelPatient = { id: string; maskedName: string; maskedPhone: string; hasPhone: boolean };

const contactLabel = (c: CareContactView) => c.name || `번호 ${c.maskedPhone.slice(-4)}`;

/** 처음 열 때 고를 사람 — 본인(번호 있으면) + '늘 같이 받기' 가족 + '늘 같이 받기' 직원 명단 */
export function initialPicks(o: RecipientOptions, patient: PanelPatient | null, alreadyAdded = false): RecipientPicks {
  const staff = new Set<string>();
  for (const l of o.lists) if (l.always && l.contacts.length === 0) for (const s of l.staff) staff.add(s.userId);
  return {
    self: !alreadyAdded && !!patient?.hasPhone,
    family: o.family.filter((f) => f.always && f.consentAt).map((f) => f.id),
    staff: [...staff],
    contacts: [],
  };
}

export function recipientSummary(p: RecipientPicks) {
  const sms = (p.self ? 1 : 0) + p.family.length + p.contacts.length;
  return { total: pickCount(p), sms, push: p.staff.length };
}

export function RecipientsPanel({
  patient,
  options,
  onOptions,
  picks,
  onPicks,
  contactOk,
  onContactOk,
  selfLocked = false,
  hideSelf = false,
}: {
  patient: PanelPatient | null;
  options: RecipientOptions;
  onOptions: (o: RecipientOptions) => void;
  picks: RecipientPicks;
  onPicks: (p: RecipientPicks) => void;
  /** 외부 연락처에게 보내는 것 — 이번 보내기의 동의 */
  contactOk: boolean;
  onContactOk: (v: boolean) => void;
  /** 보낸 뒤 더하기 — 본인은 이미 받음 */
  selfLocked?: boolean;
  /** 보낸 뒤 더하기 — 본인 줄 숨김 */
  hideSelf?: boolean;
}) {
  const [sheet, setSheet] = useState<null | "family" | "staff" | "number" | "lists">(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [listName, setListName] = useState("");
  const [note, setNote] = useState("");
  const [saving, startSave] = useTransition();
  const sum = recipientSummary(picks);
  const full = sum.total >= MAX_CARE_RECIPIENTS;

  const staffName = useMemo(() => new Map(options.staff.map((s) => [s.userId, s.name])), [options.staff]);
  const contactById = useMemo(() => new Map(options.contacts.map((c) => [c.id, c])), [options.contacts]);

  const toggleFamily = (id: string) =>
    onPicks({ ...picks, family: picks.family.includes(id) ? picks.family.filter((x) => x !== id) : full ? picks.family : [...picks.family, id] });
  const removeStaff = (id: string) => onPicks({ ...picks, staff: picks.staff.filter((x) => x !== id) });
  const removeContact = (id: string) => onPicks({ ...picks, contacts: picks.contacts.filter((x) => x.id !== id) });

  function addMany(staff: string[], contacts: string[]) {
    const s = [...picks.staff];
    const c = [...picks.contacts];
    let n = sum.total;
    let over = false;
    for (const id of staff) {
      if (s.includes(id)) continue;
      if (n >= MAX_CARE_RECIPIENTS) { over = true; break; }
      s.push(id); n++;
    }
    for (const id of contacts) {
      if (c.some((x) => x.id === id) || contactById.get(id)?.optedOut) continue;
      if (n >= MAX_CARE_RECIPIENTS) { over = true; break; }
      c.push({ id, consent: "staff" }); n++;
    }
    onPicks({ ...picks, staff: s, contacts: c });
    setNote(over ? `한 번에 ${MAX_CARE_RECIPIENTS}명까지 보낼 수 있어요 — 넘는 사람은 빼 두었어요.` : "");
  }

  function saveAsList() {
    const name = listName.trim();
    if (!name) return;
    startSave(async () => {
      const r = await saveRecipientList({ name, description: "", always: false, staff: picks.staff, contacts: picks.contacts.map((c) => c.id) });
      if (!r.ok) return setNote(r.message);
      onOptions({ ...options, lists: r.lists });
      setSaveOpen(false);
      setListName("");
      setNote(`'${name}' 명단으로 저장했어요.`);
    });
  }

  const unpickedFamily = options.family.filter((f) => !picks.family.includes(f.id));
  const chips: { key: string; label: string; sub: string; onRemove: () => void }[] = [
    ...picks.staff.map((id) => ({ key: `s${id}`, label: staffName.get(id) ?? "직원", sub: "알림", onRemove: () => removeStaff(id) })),
    ...picks.contacts.map((c) => {
      const v = contactById.get(c.id);
      return { key: `c${c.id}`, label: v ? contactLabel(v) : "연락처", sub: v?.maskedPhone.slice(-4) ? `…${v.maskedPhone.slice(-4)}` : "", onRemove: () => removeContact(c.id) };
    }),
  ];
  const canSaveList = options.canManage && (picks.staff.length + picks.contacts.length) > 0;

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-[13px] font-semibold text-[#5B6470]">받는 사람</h3>
        <p className="ml-auto text-[13px] tabular-nums text-[#1F2328]">
          보낼 사람 <b>{sum.total}명</b>
          <span className="text-[#8A919A]">
            {" "}· 문자 {sum.sms}통{sum.push > 0 ? ` · 알림 ${sum.push}` : ""}
          </span>
        </p>
      </div>
      <div className="space-y-3 rounded-2xl border border-[#E4E2DC] bg-white p-4">
        {/* 환자 본인 */}
        {patient && !hideSelf && (
          <label className={`flex min-h-11 items-center gap-3 ${!patient.hasPhone || selfLocked ? "opacity-60" : ""}`}>
            <input
              type="checkbox"
              checked={picks.self}
              disabled={!patient.hasPhone || selfLocked || (!picks.self && full)}
              onChange={(e) => onPicks({ ...picks, self: e.target.checked })}
              className="h-5 w-5 accent-[#B04B32]"
            />
            <span className="text-[15px] font-semibold">{patient.maskedName}</span>
            <span className="text-[13px] text-[#8A919A]">
              환자 본인 · {selfLocked ? "이미 받았어요" : patient.hasPhone ? patient.maskedPhone : "휴대폰 번호 없음"}
            </span>
          </label>
        )}

        {!options.tableReady ? (
          <p className="rounded-xl bg-[#FFF8E8] px-3 py-2.5 text-[13px] text-[#8A5A0A]">
            가족·직원에게도 보내려면 새 기능 SQL을 먼저 실행해 주세요(spec 046).
          </p>
        ) : (
          <>
            {/* 가족·보호자 — 저장된 분은 칩(늘 같이 받기면 미리 골라 둠) */}
            {patient && (
              <div className="flex flex-wrap gap-2">
                {options.family.map((f) => {
                  const on = picks.family.includes(f.id);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => toggleFamily(f.id)}
                      aria-pressed={on}
                      disabled={!on && full}
                      className={`flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-[14px] disabled:opacity-40 ${
                        on ? "border-[#B04B32] bg-[#FBF0EB] font-semibold text-[#8E3A25]" : "border-dashed border-[#C9C5BC] text-[#5B6470]"
                      }`}
                    >
                      {on ? <Icon name="check" size={15} strokeWidth={2.2} /> : <Icon name="plus" size={15} />}
                      {f.name || relationLabel(f.relation)}
                      <span className="text-[12px] font-normal text-[#8A919A]">
                        {f.name ? `${relationLabel(f.relation)} ` : ""}…{f.maskedPhone.slice(-4)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {chips.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {chips.map((c) => (
                  <li key={c.key} className="flex h-11 items-center gap-1 rounded-full bg-[#F4F8FC] pl-3.5 pr-1 text-[14px] text-[#1D5F99]">
                    <span className="font-semibold">{c.label}</span>
                    {c.sub && <span className="text-[12px] text-[#5B7FA3]">{c.sub}</span>}
                    <button type="button" onClick={c.onRemove} aria-label={`${c.label} 빼기`} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[#E3EDF7]">
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap gap-2">
              {patient && <AddBtn label="가족·보호자" onClick={() => setSheet("family")} disabled={full} />}
              <AddBtn label="직원" onClick={() => setSheet("staff")} disabled={full || options.staff.length === 0} />
              {options.lists.length > 0 && <AddBtn label="명단에서" chev onClick={() => setSheet("lists")} disabled={full} />}
              <AddBtn label="번호로" onClick={() => setSheet("number")} disabled={full} />
            </div>

            {picks.contacts.length > 0 && (
              <label className="flex min-h-11 items-start gap-3 rounded-xl bg-[#FDF7F4] px-3 py-2.5">
                <input type="checkbox" checked={contactOk} onChange={(e) => onContactOk(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[#B04B32]" />
                <span className="text-[13.5px] leading-5 text-[#5B4A43]">
                  번호로 고른 {picks.contacts.length}명에게도 이 상담 내용을 보내는 것에 환자분이 동의했어요.
                </span>
              </label>
            )}

            {(canSaveList || saveOpen) &&
              (saveOpen ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={listName}
                    onChange={(e) => setListName(e.target.value)}
                    placeholder="명단 이름 (예: 원장님과 실장님)"
                    maxLength={30}
                    className="h-11 min-w-0 flex-1 rounded-lg border border-[#DAD7CF] px-3 text-[14px]"
                  />
                  <button type="button" onClick={saveAsList} disabled={saving || !listName.trim()} className="h-11 rounded-lg bg-[#1D5F99] px-4 text-[14px] font-semibold text-white disabled:opacity-50">
                    {saving ? "저장 중…" : "저장"}
                  </button>
                  <button type="button" onClick={() => setSaveOpen(false)} className="h-11 rounded-lg px-3 text-[14px] text-[#5B6470]">
                    그만두기
                  </button>
                  <p className="w-full text-[12px] text-[#8A919A]">직원·번호로 고른 사람만 명단에 담겨요. 가족·보호자는 환자에게 따로 저장돼 있어요. 같은 이름이면 바꿔 저장해요.</p>
                </div>
              ) : (
                <button type="button" onClick={() => setSaveOpen(true)} className="text-[13px] font-semibold text-[#1D5F99] underline-offset-2 hover:underline">
                  이 사람들을 명단으로 저장
                </button>
              ))}
          </>
        )}
        {full && <p className="text-[12.5px] text-[#8A919A]">한 번에 {MAX_CARE_RECIPIENTS}명까지 보낼 수 있어요.</p>}
        {note && <p className="text-[13px] text-[#5B6470]">{note}</p>}
      </div>

      {sheet === "family" && patient && (
        <FamilySheet
          patient={patient}
          onClose={() => setSheet(null)}
          onPickExisting={(f) => {
            if (!options.family.some((x) => x.id === f.id)) onOptions({ ...options, family: [...options.family, f] });
            if (!picks.family.includes(f.id)) onPicks({ ...picks, family: [...picks.family, f.id] });
            setSheet(null);
          }}
        />
      )}
      {sheet === "staff" && (
        <StaffSheet
          options={options}
          picked={picks.staff}
          room={MAX_CARE_RECIPIENTS - sum.total + picks.staff.length}
          onClose={() => setSheet(null)}
          onDone={(ids) => {
            onPicks({ ...picks, staff: ids });
            setSheet(null);
          }}
        />
      )}
      {sheet === "lists" && (
        <Sheet onClose={() => setSheet(null)} label="명단에서 고르기">
          <SheetHead title="명단에서 고르기" sub="누르면 명단의 사람이 모두 더해져요" onClose={() => setSheet(null)} />
          <ul className="max-h-[60vh] divide-y divide-[#EEEBE5] overflow-y-auto bg-white">
            {options.lists.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  onClick={() => {
                    addMany(l.staff.map((s) => s.userId), l.contacts.map((c) => c.id));
                    void markListsUsed([l.id]);
                    setSheet(null);
                  }}
                  className="flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left hover:bg-[#FAFAF8]"
                >
                  <Icon name="layers" size={20} className="text-[#1D5F99]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">
                      {l.name}
                      {l.always && <span className="ml-2 rounded bg-[#F4F8FC] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#1D5F99]">늘 같이 받기</span>}
                    </span>
                    <span className="block truncate text-[12.5px] text-[#8A919A]">
                      {[...l.staff.map((s) => s.name), ...l.contacts.map(contactLabel)].join(" · ") || "비어 있어요"}
                    </span>
                  </span>
                  <span className="text-[13px] tabular-nums text-[#5B6470]">{l.staff.length + l.contacts.length}명</span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {sheet === "number" && (
        <NumberSheet
          patientId={patient?.id ?? null}
          onClose={() => setSheet(null)}
          onFamily={(f) => {
            if (!options.family.some((x) => x.id === f.id)) onOptions({ ...options, family: [...options.family, f] });
            if (!picks.family.includes(f.id)) onPicks({ ...picks, family: [...picks.family, f.id] });
            setSheet(null);
          }}
          onContact={(c) => {
            if (!options.contacts.some((x) => x.id === c.id)) onOptions({ ...options, contacts: [...options.contacts, c] });
            if (!picks.contacts.some((x) => x.id === c.id)) onPicks({ ...picks, contacts: [...picks.contacts, { id: c.id, consent: "staff" }] });
            setSheet(null);
          }}
        />
      )}
    </section>
  );
}

function AddBtn({ label, onClick, disabled, chev }: { label: string; onClick: () => void; disabled?: boolean; chev?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-11 items-center gap-1.5 rounded-xl border border-[#DAD7CF] bg-white px-3.5 text-[14px] font-semibold text-[#1F2328] hover:bg-[#FAFAF8] disabled:opacity-40"
    >
      {!chev && <Icon name="plus" size={15} />}
      {label}
      {chev && <Icon name="chev" size={14} className="rotate-90" />}
    </button>
  );
}

// ── 직원 고르기 ─────────────────────────────────────────────────────
function StaffSheet({
  options,
  picked,
  room,
  onClose,
  onDone,
}: {
  options: RecipientOptions;
  picked: string[];
  room: number;
  onClose: () => void;
  onDone: (ids: string[]) => void;
}) {
  const [sel, setSel] = useState<string[]>(picked);
  return (
    <Sheet onClose={onClose} label="직원 고르기">
      <SheetHead title="직원에게 알리기" sub="케어로그 알림(휴대폰 알림·알림함)으로 가요" onClose={onClose} />
      <ul className="max-h-[55vh] divide-y divide-[#EEEBE5] overflow-y-auto bg-white">
        {options.staff.map((s) => {
          const on = sel.includes(s.userId);
          return (
            <li key={s.userId}>
              <label className="flex min-h-12 items-center gap-3 px-5">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && sel.length >= room}
                  onChange={() => setSel(on ? sel.filter((x) => x !== s.userId) : [...sel, s.userId])}
                  className="h-5 w-5 accent-[#1D5F99]"
                />
                <span className="text-[15px]">{s.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-[#E4E2DC] bg-white p-4">
        <button type="button" onClick={() => onDone(sel)} className="h-12 w-full rounded-xl bg-[#1D5F99] text-[15px] font-semibold text-white">
          {sel.length ? `${sel.length}명 고르기` : "고르지 않기"}
        </button>
      </div>
    </Sheet>
  );
}

// ── 번호 누르기 공용 ────────────────────────────────────────────────
function PhonePad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="flex h-16 items-center justify-center rounded-2xl border border-[#E4E2DC] bg-white text-[28px] font-semibold tabular-nums tracking-wide">
        {value ? fmtPhone(value) : <span className="text-[18px] font-normal text-[#A5ABB3]">010 - 0000 - 0000</span>}
      </div>
      <Numpad
        onKey={(k) => {
          if (k === "erase") onChange(value.slice(0, -1));
          else if (k === "clear") onChange("");
          else if (value.length < 11) onChange(value + k);
        }}
      />
    </div>
  );
}

// ── 가족·보호자 더하기: 번호 → 관계 → 동의 ───────────────────────────
export function FamilySheet({ patient, onClose, onPickExisting }: { patient: PanelPatient; onClose: () => void; onPickExisting: (f: PatientContactView) => void }) {
  const [step, setStep] = useState<"phone" | "who" | "consent">("phone");
  const [phone, setPhone] = useState("010");
  const [warn, setWarn] = useState("");
  const [relation, setRelation] = useState<Relation>("guardian");
  const [name, setName] = useState("");
  const [always, setAlways] = useState(false);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();
  const masked = `${phone.slice(0, 3)}-****-${phone.slice(-4)}`;
  const who = `${name.trim() || relationLabel(relation)}`;

  function next() {
    setMsg("");
    start(async () => {
      const r = await classifyNumber(phone, patient.id);
      if (!r.ok) return setMsg(r.message);
      if (r.type === "self") return setMsg("환자 본인 번호예요.");
      if (r.type === "family") {
        if (r.contact.active && r.contact.consentAt) return onPickExisting(r.contact);
        // 꺼 둔 연락처 — 다시 동의 받고 켜기
        setRelation(r.contact.relation);
        setName(r.contact.name);
      }
      if (r.type === "otherPatient" && !warn) {
        setWarn(`이 번호는 다른 환자${r.maskedName === UNNAMED ? "" : `(${r.maskedName}님)`} 번호예요. 가족이 맞는지 한 번 더 확인해 주세요.`);
        return;
      }
      setStep("who");
    });
  }

  function save(method: ConsentMethod) {
    setMsg("");
    start(async () => {
      const r = await addPatientContact({ patientId: patient.id, phone, relation, name, consentMethod: method, always });
      if (!r.ok) return setMsg(r.message);
      onPickExisting(r.contact);
    });
  }

  return (
    <Sheet onClose={onClose} label="가족·보호자 더하기">
      <SheetHead
        title="가족·보호자 더하기"
        sub={step === "phone" ? "번호를 눌러 주세요" : step === "who" ? "어떤 분인가요?" : "환자분께 화면을 보여 주세요"}
        onClose={onClose}
      />
      <div className="overflow-y-auto p-5">
        {step === "phone" && (
          <div className="mx-auto max-w-sm space-y-3">
            <PhonePad
              value={phone}
              onChange={(v) => {
                setPhone(v);
                setWarn("");
              }}
            />
            {warn && (
              <p className="flex gap-2 rounded-xl border border-[#F0D9A8] bg-[#FFF8E8] px-3 py-2.5 text-[13.5px] leading-5 text-[#8A5A0A]">
                <Icon name="alert" size={18} className="mt-0.5 shrink-0" />
                {warn}
              </p>
            )}
            {msg && <p className="text-[13.5px] text-[#B04B32]">{msg}</p>}
            <button
              type="button"
              onClick={next}
              disabled={isPending || !/^01\d{8,9}$/.test(phone)}
              className="h-12 w-full rounded-xl bg-[#1D5F99] text-[16px] font-semibold text-white disabled:opacity-40"
            >
              {isPending ? "확인 중…" : warn ? "가족이 맞아요 · 다음" : "다음"}
            </button>
          </div>
        )}

        {step === "who" && (
          <div className="mx-auto max-w-sm space-y-4">
            <p className="text-center text-[15px] font-semibold tabular-nums text-[#5B6470]">{masked}</p>
            <div>
              <p className="mb-2 text-[13px] font-semibold text-[#5B6470]">관계</p>
              <div className="flex flex-wrap gap-2">
                {RELATIONS.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => setRelation(r.key)}
                    aria-pressed={relation === r.key}
                    className={`h-11 rounded-full border px-4 text-[14.5px] ${
                      relation === r.key ? "border-[#1D5F99] bg-[#F4F8FC] font-semibold text-[#1D5F99]" : "border-[#DAD7CF] bg-white"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block">
              <span className="mb-2 block text-[13px] font-semibold text-[#5B6470]">부르는 이름 (선택)</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="예: 엄마, 큰딸"
                maxLength={20}
                className="h-12 w-full rounded-xl border border-[#DAD7CF] bg-white px-3 text-[15px]"
              />
            </label>
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} className="h-5 w-5 accent-[#1D5F99]" />
              <span className="text-[14px]">다음부터 늘 같이 받기</span>
            </label>
            <button type="button" onClick={() => setStep("consent")} className="h-12 w-full rounded-xl bg-[#1D5F99] text-[16px] font-semibold text-white">
              다음 · 환자분 동의
            </button>
          </div>
        )}

        {step === "consent" && (
          <div className="mx-auto max-w-md space-y-5 py-2 text-center">
            <p className="text-[24px] font-bold leading-[1.45] text-[#1F2328]">
              {who}({masked})께도
              <br />
              오늘 상담 내용을 보내 드릴까요?
            </p>
            <p className="text-[14px] text-[#5B6470]">{nim(patient.maskedName)}의 상담 기록이 이 번호로 문자 링크로 가요.</p>
            {msg && <p className="text-[13.5px] text-[#B04B32]">{msg}</p>}
            <button
              type="button"
              onClick={() => save("self_kiosk")}
              disabled={isPending}
              className="h-16 w-full rounded-2xl bg-[#B04B32] text-[19px] font-bold text-white hover:bg-[#8E3A25] disabled:opacity-50"
            >
              네, 보내 주세요
            </button>
            <div className="space-y-1 border-t border-[#E4E2DC] pt-3">
              <p className="text-[12px] text-[#8A919A]">직원이 확인했을 때</p>
              <button type="button" onClick={() => save("staff")} disabled={isPending} className="h-11 w-full rounded-xl border border-[#DAD7CF] bg-white text-[14px] font-semibold text-[#1D5F99]">
                환자분께 말로 동의를 받았어요
              </button>
              <button type="button" onClick={() => save("guardian")} disabled={isPending} className="h-11 w-full rounded-xl border border-[#DAD7CF] bg-white text-[14px] font-semibold text-[#1D5F99]">
                보호자가 대신 동의했어요
              </button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}

// ── 번호로 더하기(외부 연락처) ───────────────────────────────────────
function NumberSheet({
  patientId,
  onClose,
  onFamily,
  onContact,
}: {
  patientId: string | null;
  onClose: () => void;
  onFamily: (f: PatientContactView) => void;
  onContact: (c: CareContactView) => void;
}) {
  const [phone, setPhone] = useState("010");
  const [warn, setWarn] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState("");
  const [memo, setMemo] = useState("");
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();

  function check() {
    setMsg("");
    start(async () => {
      if (isNew) {
        const r = await addCareContact({ phone, name, memo });
        if (!r.ok) return setMsg(r.message);
        return onContact(r.contact);
      }
      const r = await classifyNumber(phone, patientId);
      if (!r.ok) return setMsg(r.message);
      if (r.type === "self") return setMsg("환자 본인 번호예요 — 위의 환자 본인을 골라 주세요.");
      if (r.type === "family") {
        if (r.contact.active && r.contact.consentAt) return onFamily(r.contact);
        return setMsg("꺼 둔 가족 연락처예요 — [+ 가족·보호자]에서 동의를 다시 받아 주세요.");
      }
      if (r.type === "contact") {
        if (r.contact.optedOut) return setMsg("'받지 않음'으로 해 둔 연락처예요.");
        return onContact(r.contact);
      }
      if (r.type === "otherPatient" && !warn) {
        setWarn(`이 번호는 다른 환자${r.maskedName === UNNAMED ? "" : `(${r.maskedName}님)`} 번호예요. 보내도 되는 분인지 한 번 더 확인해 주세요.`);
        return;
      }
      setIsNew(true);
    });
  }

  return (
    <Sheet onClose={onClose} label="번호로 더하기">
      <SheetHead title="번호로 더하기" sub="가족이면 [+ 가족·보호자]로 넣으면 다음에도 바로 골라져요" onClose={onClose} />
      <div className="mx-auto w-full max-w-sm space-y-3 overflow-y-auto p-5">
        {!isNew ? (
          <PhonePad
            value={phone}
            onChange={(v) => {
              setPhone(v);
              setWarn("");
            }}
          />
        ) : (
          <>
            <p className="text-center text-[15px] font-semibold tabular-nums text-[#5B6470]">{`${phone.slice(0, 3)}-****-${phone.slice(-4)}`} · 처음 보내는 번호</p>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="이름 (예: 김실장 개인 번호)" maxLength={30} className="h-12 w-full rounded-xl border border-[#DAD7CF] bg-white px-3 text-[15px]" />
            <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="메모 (선택)" maxLength={60} className="h-12 w-full rounded-xl border border-[#DAD7CF] bg-white px-3 text-[15px]" />
            <p className="text-[12.5px] text-[#8A919A]">외부 연락처로 저장돼 다음에도 고를 수 있어요. 대표·관리자는 설정에서 고치거나 지울 수 있어요.</p>
          </>
        )}
        {warn && (
          <p className="flex gap-2 rounded-xl border border-[#F0D9A8] bg-[#FFF8E8] px-3 py-2.5 text-[13.5px] leading-5 text-[#8A5A0A]">
            <Icon name="alert" size={18} className="mt-0.5 shrink-0" />
            {warn}
          </p>
        )}
        {msg && <p className="text-[13.5px] text-[#B04B32]">{msg}</p>}
        <button
          type="button"
          onClick={check}
          disabled={isPending || !/^01\d{8,9}$/.test(phone)}
          className="h-12 w-full rounded-xl bg-[#1D5F99] text-[16px] font-semibold text-white disabled:opacity-40"
        >
          {isPending ? "확인 중…" : isNew ? "저장하고 더하기" : warn ? "그래도 더하기" : "다음"}
        </button>
      </div>
    </Sheet>
  );
}
