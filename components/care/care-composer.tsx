"use client";

// spec 045 §5 — "○○의 케어 보내기": 왼쪽 담을 것(스위치) · 오른쪽 휴대폰 화면이 바로 바뀜 · 보내기 1탭.
//   직원 메모(직원이 손으로 친 문장)는 기본 끔 — 켜면 그대로 담긴다(쉬운 말로 다듬기는 선택, 1크레딧).
import { useEffect, useMemo, useState, useTransition } from "react";
import { getCareContext, linkCareRecord, sendCare, type CareContext } from "@/app/actions/care";
import { draftPatientShare } from "@/app/actions/patient-shares";
import { buildCareDoc, type CareToggles } from "@/lib/care/doc";
import { htmlToLines } from "@/lib/patient-share";
import { CareCard } from "@/components/care/care-card";
import { PatientConnect, type ConnectedPatient } from "@/components/care/patient-connect";
import { Icon, Sheet, SheetHead, Switch } from "@/components/care/ui";
import { getRecipientOptions } from "@/app/actions/care-recipients";
import { RecipientsPanel, initialPicks, recipientSummary } from "@/components/care/recipients-panel";
import { DeliveryList } from "@/components/care/sent-care";
import { isPlaceholderName, nim, realName } from "@/lib/care/mask";
import { NamePatientButton } from "@/components/patients/name-patient";
import { emptyPicks, type ConsentMethod, type DeliveryResult, type RecipientOptions, type RecipientPicks } from "@/lib/care/recipients";

function fmt(d: string): string {
  const s = d.replace(/\D/g, "");
  if (/^1[5-9]\d{6}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4)}`;
  if (s.startsWith("02")) return s.length > 9 ? `02-${s.slice(2, 6)}-${s.slice(6)}` : `02-${s.slice(2, 5)}-${s.slice(5)}`;
  if (s.length === 11) return `${s.slice(0, 3)}-${s.slice(3, 7)}-${s.slice(7)}`;
  if (s.length === 10) return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}`;
  return s;
}

export function CareComposer({
  consultationId,
  connected,
  onClose,
  onSent,
}: {
  consultationId: string;
  /** 보드에서 환자분이 직접 누르기로 동의까지 받고 온 경우 */
  connected?: ConnectedPatient | null;
  onClose: () => void;
  onSent?: () => void;
}) {
  const [ctx, setCtx] = useState<CareContext | null>(null);
  const [err, setErr] = useState("");
  const [toggles, setToggles] = useState<CareToggles | null>(null);
  const [memo, setMemo] = useState<string[] | null>(null);
  const [sender, setSender] = useState("");
  const [consent, setConsent] = useState(false);
  const [consentMethod, setConsentMethod] = useState<ConsentMethod>("staff");
  const [connectOpen, setConnectOpen] = useState(false);
  const [sent, setSent] = useState<{ link: string | null; results: DeliveryResult[] } | null>(null);
  const [options, setOptions] = useState<RecipientOptions | null>(null);
  const [picks, setPicks] = useState<RecipientPicks>(emptyPicks());
  const [contactOk, setContactOk] = useState(false);
  const [named, setNamed] = useState(""); // spec 047 ③ 보낸 직후 이름 넣음
  const [optFor, setOptFor] = useState<string | null>(null); // 받는 사람을 불러온 환자
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();
  const [polishing, startPolish] = useTransition();

  async function load() {
    const r = await getCareContext(consultationId);
    if (!r.ok) return setErr(r.message);
    setCtx(r.ctx);
    setToggles((t) => t ?? r.ctx.toggles);
    setSender((s) => s || r.ctx.defaultSender);
    setMemo((m) => m ?? r.ctx.parts.memo);
    // 받는 사람 — 환자가 바뀌었을 때만 다시(가족 연락처는 환자에게 딸림)
    const pid = r.ctx.patient?.id ?? null;
    if (pid !== optFor || !options) {
      setOptFor(pid);
      const o = await getRecipientOptions(pid);
      if (o.ok) {
        setOptions(o.options);
        setPicks(initialPicks(o.options, r.ctx.patient));
      } else {
        setOptions(null);
        setPicks({ ...emptyPicks(), self: !!r.ctx.patient?.hasPhone });
      }
    }
  }

  useEffect(() => {
    void load();
    if (connected?.consent) {
      setConsent(true);
      setConsentMethod(connected.consent.method);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consultationId]);

  const doc = useMemo(() => {
    if (!ctx || !toggles) return null;
    return buildCareDoc({
      parts: { ...ctx.parts, memo: memo ?? ctx.parts.memo },
      toggles,
      careName: ctx.careName,
      institutionName: ctx.institutionName,
      prescriptions: ctx.prescriptions,
      contactPhone: ctx.contactPhone,
    });
  }, [ctx, toggles, memo]);

  const set = (patch: Partial<CareToggles>) => setToggles((t) => (t ? { ...t, ...patch } : t));

  function onConnected(p: ConnectedPatient) {
    setConnectOpen(false);
    if (p.consent) {
      setConsent(true);
      setConsentMethod(p.consent.method);
    }
    start(async () => {
      const r = await linkCareRecord(consultationId, p.id);
      if (!r.ok) return setMsg(r.message);
      await load();
    });
  }

  function polish() {
    if (!ctx) return;
    const text = (memo ?? ctx.parts.memo).join("\n");
    if (!text.trim()) return;
    startPolish(async () => {
      const r = await draftPatientShare({
        consultationId,
        selectedText: text,
        prescriptions: ctx.prescriptions,
        patientName: ctx.patient?.name ?? "",
      });
      if (!r.ok) return setMsg(r.message);
      setMemo(htmlToLines(r.html));
    });
  }

  function send() {
    if (!ctx || !toggles) return;
    if (picks.contacts.length && !contactOk) return setMsg("번호로 고른 분께 보내는 것에 환자분 동의를 확인해 주세요.");
    setMsg("");
    start(async () => {
      const r = await sendCare({
        consultationId,
        toggles,
        senderKey: sender,
        consent,
        consentMethod: consent ? consentMethod : undefined,
        memo: toggles.memo && memo ? memo : undefined,
        recipients: picks,
      });
      if (!r.ok) {
        setMsg(r.message);
        return;
      }
      setSent({ link: r.link, results: r.results });
    });
  }

  const patientName = realName(ctx?.patient?.name); // 이름 없이 등록한 분은 미리보기에서도 이름 빼고

  if (sent) {
    return (
      <Sheet onClose={() => (onSent ? onSent() : onClose())} label="보냈어요">
        <div className="flex flex-col items-center gap-4 overflow-y-auto px-8 py-12 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#B04B32] text-white">
            <Icon name="check" size={34} strokeWidth={2.2} />
          </span>
          <h2 className="text-[22px] font-bold">
            {sent.results.filter((x) => x.ok).length > 1 || !sent.link
              ? `${sent.results.filter((x) => x.ok).length}명에게 보냈어요`
              : `${nim(ctx?.patient?.maskedName)}께 보냈어요`}
          </h2>
          <p className="text-[14px] text-[#5B6470]">열어 보면 상담 카드의 [케어 보냄]에서 확인할 수 있어요.</p>
          {ctx?.patient && isPlaceholderName(ctx.patient.name) && (
            // spec 047 ③ — 번호로만 보낸 분: 상담 직후라 성함을 알 때가 많다(비워 두고 닫아도 됨)
            <div className="w-full rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-left">
              {named ? (
                <p className="text-[14px] font-semibold text-amber-900">{named}</p>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="min-w-0 flex-1 text-[14px] text-amber-900">
                    <b>이름 미지정</b>으로 등록돼 있어요. 성함을 아시면 지금 넣어 주세요.
                  </p>
                  <NamePatientButton
                    patientId={ctx.patient.id}
                    last4={ctx.patient.name.replace(/\D/g, "")}
                    className="h-11 shrink-0 rounded-xl bg-[#1D5F99] px-4 text-[14px] font-semibold text-white"
                    onDone={(r) => setNamed(r.merged ? `${r.name}님 기록으로 합쳤어요.` : `'${r.name}'(으)로 이름을 넣었어요.`)}
                  />
                </div>
              )}
            </div>
          )}
          {sent.results.length > 1 || sent.results.some((x) => !x.ok) ? <DeliveryList results={sent.results} /> : null}
          {sent.link && (
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(sent.link!).then(() => setMsg("링크를 복사했어요."))}
              className="flex h-11 items-center gap-2 rounded-xl border border-[#E4E2DC] bg-white px-4 text-[14px] font-semibold text-[#1F2328]"
            >
              <Icon name="link" size={17} /> 환자 본인 링크 복사
            </button>
          )}
          {msg && <p className="text-[13px] text-[#5B6470]">{msg}</p>}
          <button
            type="button"
            onClick={() => (onSent ? onSent() : onClose())}
            className="mt-2 h-12 w-full max-w-xs rounded-xl bg-[#1F2328] text-[16px] font-semibold text-white"
          >
            닫기
          </button>
        </div>
      </Sheet>
    );
  }

  const rows: { key: keyof CareToggles; label: string; count?: string; on: boolean; show: boolean; note?: string }[] =
    ctx && toggles
      ? [
          { key: "stories", label: "오늘 나눈 이야기", count: `${ctx.parts.stories.length}`, on: toggles.stories, show: ctx.parts.stories.length > 0 },
          { key: "videos", label: "영상", count: `${ctx.parts.videos.length}개`, on: toggles.videos, show: ctx.parts.videos.length > 0 },
          { key: "cautions", label: "꼭 지켜 주세요", count: `${ctx.parts.cautions.length}`, on: toggles.cautions, show: ctx.parts.cautions.length > 0 },
          { key: "estimate", label: "안내한 치료비", on: toggles.estimate, show: ctx.parts.estimate.length > 0 },
          { key: "rx", label: "치간칫솔 처방", on: toggles.rx, show: ctx.parts.rx.length > 0 },
          { key: "prescriptions", label: "관리 제품", count: `${ctx.prescriptions.length}`, on: toggles.prescriptions, show: ctx.prescriptions.length > 0 },
        ]
      : [];

  const ready = ctx && toggles && doc;
  const many = (ctx?.senders.length ?? 0) > 1;
  const chosen = ctx?.senders.find((s) => s.key === sender) ?? ctx?.senders[0];

  return (
    <>
      <Sheet onClose={onClose} label={`${ctx?.careName ?? "케어"} 보내기`} full>
        <SheetHead
          title={`${ctx?.careName ?? "케어"} 보내기`}
          sub={ctx?.patient ? `${ctx.patient.maskedName} · ${ctx.patient.maskedPhone}` : "보내기 전에 담을 것을 확인해 주세요"}
          onClose={onClose}
        />
        {err ? (
          <p className="p-10 text-center text-[14px] text-[#B04B32]">{err}</p>
        ) : !ready ? (
          <p className="p-16 text-center text-[14px] text-[#8A919A]">준비하는 중…</p>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-hidden md:grid-cols-[minmax(0,1fr)_420px]">
            <div className="flex min-h-0 flex-col overflow-y-auto">
              <div className="space-y-5 p-5 sm:p-6">
                {!ctx.patient && (
                  <div className="flex items-center gap-3 rounded-2xl border border-[#E9D3C8] bg-[#FDF7F4] p-4">
                    <Icon name="user" size={22} className="text-[#B04B32]" />
                    <p className="text-[14px] text-[#5B4A43]">아직 환자가 연결되지 않았어요.</p>
                    <button
                      type="button"
                      onClick={() => setConnectOpen(true)}
                      className="ml-auto h-11 rounded-xl bg-[#1D5F99] px-4 text-[14px] font-semibold text-white"
                    >
                      번호로 연결
                    </button>
                  </div>
                )}
                {ctx.patient && !ctx.patient.hasPhone && (
                  <p className="rounded-xl bg-[#FFF8E8] px-4 py-3 text-[13.5px] text-[#8A5A0A]">이 환자에게 휴대폰 번호(010)가 없어요. 보호자에게 보내거나 환자 정보에서 번호를 넣어 주세요.</p>
                )}
                {ctx.alreadySent && <p className="rounded-xl bg-[#F4F8FC] px-4 py-3 text-[13.5px] text-[#1D5F99]">이 기록은 이미 한 번 보냈어요. 다시 보내면 새 케어로 한 번 더 가요.</p>}

                <section>
                  <h3 className="mb-2 text-[13px] font-semibold text-[#5B6470]">담을 것</h3>
                  <ul className="divide-y divide-[#EEEBE5] overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white">
                    {rows
                      .filter((r) => r.show)
                      .map((r) => (
                        <li key={r.key} className="flex items-center gap-3 pl-4">
                          <span className="flex-1 py-3 text-[15px] font-medium">
                            {r.label}
                            {r.count && <span className="ml-1.5 text-[13px] text-[#8A919A]">{r.count}</span>}
                          </span>
                          <Switch on={r.on} onChange={(v) => set({ [r.key]: v } as Partial<CareToggles>)} label={r.label} />
                        </li>
                      ))}
                    {ctx.parts.images.length > 0 && (
                      <li className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <span className="flex-1 text-[15px] font-medium">
                            사진 <span className="ml-1 text-[13px] text-[#8A919A]">{toggles.images.length}/{ctx.parts.images.length}장</span>
                          </span>
                          <span className="text-[12px] text-[#8A919A]">누르면 빼기·넣기</span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {ctx.parts.images.map((u) => {
                            const on = toggles.images.includes(u);
                            return (
                              <button
                                key={u}
                                type="button"
                                onClick={() => set({ images: on ? toggles.images.filter((x) => x !== u) : [...toggles.images, u] })}
                                aria-pressed={on}
                                className={`relative h-16 w-20 overflow-hidden rounded-lg border-2 ${on ? "border-[#B04B32]" : "border-transparent opacity-40"}`}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={u} alt="" className="h-full w-full object-cover" />
                                {on && (
                                  <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#B04B32] text-white">
                                    <Icon name="check" size={13} strokeWidth={2.4} />
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </li>
                    )}
                    {ctx.parts.memo.length > 0 && (
                      <li className="bg-[#FAFAF8] pl-4">
                        <div className="flex items-center gap-3">
                          <span className="flex-1 py-3">
                            <span className="text-[15px] font-medium">직원 메모</span>
                            <span className="ml-1.5 text-[12.5px] text-[#8A919A]">직원이 직접 쓴 문장 · 기본으로 안 보내요</span>
                          </span>
                          <Switch on={toggles.memo} onChange={(v) => set({ memo: v })} label="직원 메모" />
                        </div>
                        {toggles.memo && (
                          <div className="pb-3 pr-4">
                            <div className="max-h-28 overflow-y-auto rounded-lg border border-[#EEEBE5] bg-white p-3 text-[13px] leading-6 text-[#5B6470]">
                              {(memo ?? []).map((l, i) => (
                                <p key={i}>{l}</p>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={polish}
                              disabled={polishing}
                              className="mt-2 h-10 rounded-lg border border-[#E4E2DC] bg-white px-3 text-[13px] font-semibold text-[#1F2328] disabled:opacity-50"
                            >
                              {polishing ? "다듬는 중…" : "쉬운 말로 다듬기 · 1크레딧"}
                            </button>
                          </div>
                        )}
                      </li>
                    )}
                  </ul>
                </section>

                {ctx.patient && options && (
                  <RecipientsPanel
                    patient={ctx.patient}
                    options={options}
                    onOptions={setOptions}
                    picks={picks}
                    onPicks={setPicks}
                    contactOk={contactOk}
                    onContactOk={setContactOk}
                  />
                )}

                <section className="space-y-3">
                  <h3 className="text-[13px] font-semibold text-[#5B6470]">보내는 방법</h3>
                  <div className="space-y-2 rounded-2xl border border-[#E4E2DC] bg-white p-4 text-[14.5px]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="w-20 shrink-0 text-[#5B6470]">보내는 번호</span>
                      {many ? (
                        <select
                          value={sender}
                          onChange={(e) => setSender(e.target.value)}
                          className="h-11 min-w-0 flex-1 rounded-lg border border-[#DAD7CF] bg-white px-3 text-[14.5px] font-semibold"
                        >
                          {ctx.senders.map((s) => (
                            <option key={s.key} value={s.key}>
                              {s.label} {fmt(s.phone)}
                              {s.isDefault ? " · 기본" : ""}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-semibold">{chosen ? `${chosen.label} ${fmt(chosen.phone)}` : "케어로그 기본 번호"}</span>
                      )}
                    </div>
                    {ctx.contactPhone && (
                      <label className="flex min-h-11 items-center gap-3">
                        <span className="w-20 shrink-0 text-[#5B6470]">문의 번호</span>
                        <input type="checkbox" checked={toggles.contact} onChange={(e) => set({ contact: e.target.checked })} className="h-5 w-5 accent-[#1D5F99]" />
                        <span>
                          {ctx.institutionName} {ctx.contactPhone} 함께 보내기
                        </span>
                      </label>
                    )}
                    {ctx.patient && !ctx.consentDone && picks.self && (
                      <div className="flex min-h-11 items-start gap-3 pt-1">
                        <span className="w-20 shrink-0 pt-0.5 text-[#5B6470]">받기 동의</span>
                        {consent && consentMethod === "self_kiosk" ? (
                          <span className="font-semibold text-[#2F6B2C]">환자분이 화면에서 동의했어요</span>
                        ) : (
                          <div className="space-y-1.5">
                            <label className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                checked={consent && consentMethod === "staff"}
                                onChange={(e) => {
                                  setConsent(e.target.checked);
                                  setConsentMethod("staff");
                                }}
                                className="mt-0.5 h-5 w-5 accent-[#1D5F99]"
                              />
                              <span className="text-[13.5px] leading-5">처음 보내는 분이에요. 문자 링크로 받는 것에 환자분이 동의했어요.</span>
                            </label>
                            <label className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                checked={consent && consentMethod === "guardian"}
                                onChange={(e) => {
                                  setConsent(e.target.checked);
                                  setConsentMethod("guardian");
                                }}
                                className="mt-0.5 h-5 w-5 accent-[#1D5F99]"
                              />
                              <span className="text-[13.5px] leading-5">보호자가 대신 동의했어요</span>
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              </div>

              <div className="sticky bottom-0 mt-auto border-t border-[#E4E2DC] bg-white px-5 py-3 sm:px-6">
                {msg && <p className="mb-2 text-[13.5px] text-[#B04B32]">{msg}</p>}
                <button
                  type="button"
                  onClick={send}
                  disabled={isPending || !ctx.patient || recipientSummary(picks).total === 0}
                  className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#B04B32] text-[17px] font-bold text-white transition hover:bg-[#8E3A25] disabled:bg-[#D9B8AC]"
                >
                  <Icon name="send" size={19} />
                  {isPending
                    ? "보내는 중…"
                    : !ctx.patient
                      ? "환자를 먼저 연결해 주세요"
                      : recipientSummary(picks).total === 0
                        ? "받는 사람을 골라 주세요"
                        : picks.self && recipientSummary(picks).total === 1
                          ? `${nim(ctx.patient.maskedName)}께 보내기`
                          : `${recipientSummary(picks).total}명에게 보내기`}
                </button>
              </div>
            </div>

            <div className="hidden min-h-0 overflow-y-auto border-l border-[#E4E2DC] bg-[#E9E7E1] p-6 md:block">
              <p className="mb-3 text-center text-[12px] font-semibold text-[#5B6470]">환자 휴대폰에서 이렇게 보여요</p>
              <div className="mx-auto w-[340px] overflow-hidden rounded-[34px] border-[10px] border-[#1F2328] bg-white shadow-xl">
                <div className="max-h-[640px] overflow-y-auto">
                  <CareCard doc={doc} patientName={patientName} sentAt={new Date().toISOString()} compact />
                </div>
              </div>
            </div>
          </div>
        )}
      </Sheet>
      {connectOpen && <PatientConnect onClose={() => setConnectOpen(false)} onConnected={onConnected} />}
    </>
  );
}
