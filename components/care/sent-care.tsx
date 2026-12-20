"use client";

// spec 046 §6 — 보낸 케어: 누구에게 갔는지 · 열어 봤는지 · 사람별 링크 끄기 · [받는 사람 더하기].
import { useEffect, useState, useTransition } from "react";
import { setCareLink } from "@/app/actions/care";
import { addCareRecipients, getRecipientOptions, listSentCare, setRecipientLink } from "@/app/actions/care-recipients";
import { emptyPicks, type DeliveryResult, type RecipientOptions, type RecipientPicks, type SentCareView } from "@/lib/care/recipients";
import { RecipientsPanel, recipientSummary, type PanelPatient } from "@/components/care/recipients-panel";
import { Icon, Sheet, SheetHead } from "@/components/care/ui";

/** 보내기 결과 한 줄씩(보내기 화면 끝 · 더하기 끝) */
export function DeliveryList({ results }: { results: DeliveryResult[] }) {
  return (
    <ul className="w-full divide-y divide-[#EEEBE5] overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white text-left">
      {results.map((r, i) => (
        <li key={i} className="flex min-h-12 items-center gap-3 px-4 py-2.5">
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${r.ok ? "bg-[#E7F1E6] text-[#2F6B2C]" : "bg-[#FBEDE8] text-[#B04B32]"}`}>
            <Icon name={r.ok ? "check" : "close"} size={14} strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{r.label}</span>
          <span className={`shrink-0 text-[12.5px] ${r.ok ? "text-[#5B6470]" : "text-[#B04B32]"}`}>
            {r.ok ? (r.kind === "staff" ? "알림 보냄" : "문자 보냄") : (r.error ?? "못 보냄")}
          </span>
        </li>
      ))}
    </ul>
  );
}

const when = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function SentCareSheet({ consultationId, patient, onClose }: { consultationId: string; patient: PanelPatient | null; onClose: () => void }) {
  const [cares, setCares] = useState<SentCareView[] | null>(null);
  const [msg, setMsg] = useState("");
  const [adding, setAdding] = useState<string | null>(null); // shareId
  const [isPending, start] = useTransition();

  async function load() {
    const r = await listSentCare(consultationId);
    if (!r.ok) return setMsg(r.message);
    setCares(r.cares);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consultationId]);

  function linkOff(shareId: string, id: string | null) {
    if (!confirm("이 사람의 링크를 끌까요? 이미 받은 문자의 링크가 더는 열리지 않아요.")) return;
    start(async () => {
      const r = id ? await setRecipientLink(id, "off") : await setCareLink(shareId, "off");
      if (!r.ok) return setMsg(r.message);
      setMsg("링크를 껐어요.");
      await load();
    });
  }

  if (adding && cares) {
    return (
      <AddRecipients
        shareId={adding}
        patient={patient}
        onClose={() => setAdding(null)}
        onDone={async () => {
          setAdding(null);
          await load();
        }}
      />
    );
  }

  return (
    <Sheet onClose={onClose} label="보낸 케어">
      <SheetHead title="보낸 케어" sub="받는 사람마다 따로 링크가 가요" onClose={onClose} />
      <div className="space-y-4 overflow-y-auto p-5">
        {!cares ? (
          <p className="py-10 text-center text-[14px] text-[#8A919A]">{msg || "불러오는 중…"}</p>
        ) : cares.length === 0 ? (
          <p className="py-10 text-center text-[14px] text-[#8A919A]">아직 보낸 케어가 없어요.</p>
        ) : (
          cares.map((c) => {
            const sentN = c.recipients.filter((r) => r.status === "sent").length;
            const viewedN = c.recipients.filter((r) => r.viewed > 0).length;
            return (
              <section key={c.shareId} className="overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white">
                <header className="flex flex-wrap items-baseline gap-x-3 border-b border-[#EEEBE5] px-4 py-3">
                  <h3 className="text-[15px] font-bold">{c.title}</h3>
                  <span className="text-[12.5px] text-[#8A919A]">{when(c.sentAt)}</span>
                  <span className="ml-auto text-[13px] tabular-nums text-[#5B6470]">
                    {sentN}명에게 보냄 · {viewedN}명 열어 봄
                  </span>
                </header>
                <ul className="divide-y divide-[#EEEBE5]">
                  {c.recipients.map((r, i) => (
                    <li key={r.id ?? `p${i}`} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14.5px] font-medium">{r.label}</span>
                        {r.maskedPhone && <span className="text-[12px] tabular-nums text-[#8A919A]">{r.maskedPhone}</span>}
                      </span>
                      <span
                        className={`text-[12.5px] ${
                          r.status !== "sent" ? "text-[#B04B32]" : r.channel === "push" ? "text-[#1D5F99]" : r.viewed > 0 ? "text-[#2F6B2C]" : "text-[#8A919A]"
                        }`}
                      >
                        {r.status !== "sent"
                          ? `못 보냄${r.error ? ` · ${r.error}` : ""}`
                          : r.channel === "push"
                            ? "알림 보냄"
                            : r.viewed > 0
                              ? `열어 봄 ${r.viewed}회`
                              : "아직 안 열어 봄"}
                      </span>
                      {r.channel === "sms" && r.status === "sent" && (r.linkOn ? (
                        <button
                          type="button"
                          onClick={() => linkOff(c.shareId, r.id)}
                          disabled={isPending}
                          className="h-9 rounded-lg border border-[#E4E2DC] px-2.5 text-[12.5px] font-semibold text-[#5B6470] hover:bg-[#FAFAF8]"
                        >
                          링크 끄기
                        </button>
                      ) : (
                        <span className="text-[12px] text-[#A5ABB3]">링크 꺼짐</span>
                      ))}
                    </li>
                  ))}
                </ul>
                <div className="border-t border-[#EEEBE5] bg-[#FAFAF8] px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setAdding(c.shareId)}
                    disabled={c.recipients.length >= 6}
                    className="flex h-10 items-center gap-1.5 text-[13.5px] font-semibold text-[#1D5F99] disabled:opacity-40"
                  >
                    <Icon name="plus" size={15} /> 받는 사람 더하기
                  </button>
                </div>
              </section>
            );
          })
        )}
        {msg && cares && <p className="text-[13px] text-[#5B6470]">{msg}</p>}
      </div>
    </Sheet>
  );
}

function AddRecipients({
  shareId,
  patient,
  onClose,
  onDone,
}: {
  shareId: string;
  patient: PanelPatient | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [options, setOptions] = useState<RecipientOptions | null>(null);
  const [picks, setPicks] = useState<RecipientPicks>({ ...emptyPicks(), self: false });
  const [contactOk, setContactOk] = useState(false);
  const [results, setResults] = useState<DeliveryResult[] | null>(null);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();

  useEffect(() => {
    void getRecipientOptions(patient?.id ?? null).then((r) => (r.ok ? setOptions(r.options) : setMsg(r.message)));
  }, [patient?.id]);

  const n = recipientSummary(picks).total;
  function send() {
    if (picks.contacts.length && !contactOk) return setMsg("번호로 고른 분께 보내는 것에 환자분 동의를 확인해 주세요.");
    setMsg("");
    start(async () => {
      const r = await addCareRecipients(shareId, picks);
      if (!r.ok) return setMsg(r.message);
      setResults(r.results);
    });
  }

  return (
    <Sheet onClose={onClose} label="받는 사람 더하기" wide>
      <SheetHead title="받는 사람 더하기" sub="같은 케어가 새로 고른 사람에게만 따로 가요" onClose={onClose} />
      <div className="space-y-4 overflow-y-auto p-5">
        {results ? (
          <>
            <DeliveryList results={results} />
            <button type="button" onClick={onDone} className="h-12 w-full rounded-xl bg-[#1F2328] text-[15px] font-semibold text-white">
              닫기
            </button>
          </>
        ) : !options ? (
          <p className="py-10 text-center text-[14px] text-[#8A919A]">{msg || "불러오는 중…"}</p>
        ) : (
          <>
            <RecipientsPanel
              patient={patient}
              options={options}
              onOptions={setOptions}
              picks={picks}
              onPicks={setPicks}
              contactOk={contactOk}
              onContactOk={setContactOk}
              hideSelf
            />
            {msg && <p className="text-[13.5px] text-[#B04B32]">{msg}</p>}
            <button
              type="button"
              onClick={send}
              disabled={isPending || n === 0}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#B04B32] text-[17px] font-bold text-white hover:bg-[#8E3A25] disabled:bg-[#D9B8AC]"
            >
              <Icon name="send" size={19} />
              {isPending ? "보내는 중…" : n ? `${n}명에게 더 보내기` : "더할 사람을 골라 주세요"}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}
