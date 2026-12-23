"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useChairContext } from "@/components/chair/chair-provider";
import { CopyAllButton } from "@/components/copy-all-button";
import { AudioReplayButton } from "@/components/chair/audio-replay-button";
import { ConsultationEditor } from "@/components/chair/consultation-editor";
import { type RichTextEditorHandle } from "@/components/rich-text-editor";
import { ChairPatientSearch } from "@/components/chair/chair-patient-search";
import { ReviewFlags } from "@/components/consultation/review-flags";
import { openCareComposer } from "@/components/care/composer-host";
import dynamic from "next/dynamic";
import { isPlaceholderName, maskMiddle } from "@/lib/care/mask";
import { NamePatientButton } from "@/components/patients/name-patient";
import { renderContentHtml } from "@/lib/content-html";
import { stripMarkdownMarkers } from "@/lib/summary-format";
import { updateChairRecordContent, deleteChairRecord } from "@/app/actions/chairs";
import { deleteConsultation } from "@/app/actions/consultations";
import { requestDetailedResummary } from "@/app/actions/transcription-jobs";
import type { Participant } from "@/lib/types/database";
import type { ReviewFlag } from "@/lib/review-flags";

// spec 046 — 보낸 케어 창은 누를 때만 불러온다(카드 목록 로딩에 영향 없음)
const SentCareSheet = dynamic(() => import("@/components/care/sent-care").then((m) => m.SentCareSheet), { ssr: false });

// spec 021 — 홈/records 공용 상담 카드. 연결/미연결 구분해 동일 액션 제공
//   (전체복사·음성듣기·편집·삭제·환자연결) + 확인 꼬리표. 카드별 상태는 로컬 관리.
export type CardRecord = {
  id: string;
  linked: boolean;
  content: string;
  created_at: string;
  chair_id: string | null;
  prescriptions: string[] | null;
  participants: Participant[];
  has_audio: boolean;
  patient_id?: string | null;
  patient_name?: string | null;
  /** spec 046 — 케어를 보낸 적 있으면 [케어 보냄] → 받는 사람·열어 봄·더하기 */
  sms_sent_at?: string | null;
};

function stripHtml(html: string): string {
  return (html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function ConsultationCard({
  record,
  flags,
  recent,
  onMutated,
  onFlagsChanged,
  extra,
  inPatientPage = false,
}: {
  record: CardRecord;
  flags: ReviewFlag[];
  recent: Participant[];
  onMutated: () => void | Promise<void>;
  onFlagsChanged?: () => void;
  /** 화면별 추가 액션(환자 페이지: 환자에게 전송·연결 변경 등) — 액션 줄 아래 */
  extra?: ReactNode;
  /** 환자 페이지 안에서 그릴 때 — 환자 이름을 링크로 만들지 않는다 */
  inPatientPage?: boolean;
}) {
  const { chairs, members, me, openOverlay, refreshUnlinkedCount, openBoardWithPrefill } =
    useChairContext();
  const [isEditing, setEditing] = useState(false);
  const [isLinking, setLinking] = useState(false);
  const [isDeleteConfirm, setDeleteConfirm] = useState(false);
  const [isViewing, setViewing] = useState(false);
  const [sentOpen, setSentOpen] = useState(false); // spec 046 보낸 케어
  const [sentLocal, setSentLocal] = useState(false);
  const careSent = !!record.sms_sent_at || sentLocal;
  const [editContent, setEditContent] = useState("");
  const [editPrescriptions, setEditPrescriptions] = useState<string[]>([]);
  const [editChairId, setEditChairId] = useState<string>("");
  const [editParticipants, setEditParticipants] = useState<Participant[]>([]);
  const [msg, setMsg] = useState("");
  const [isPending, startTransition] = useTransition();
  const editorRef = useRef<RichTextEditorHandle | null>(null);
  // spec 032 — 사후 상세 재요약 요청 상태(중복 클릭 방지 + 안내)
  const [resummaryMsg, setResummaryMsg] = useState("");

  const handleResummary = () => {
    if (!window.confirm("보관된 음성으로 자세한 요약을 다시 만들어 기록 아래에 추가할까요? (3크레딧)")) return;
    startTransition(async () => {
      const r = await requestDetailedResummary(record.id);
      setResummaryMsg(r.ok ? "⏳ 상세 요약 준비 중 — 1~2분 뒤 기록 아래에 추가돼요" : r.message);
    });
  };

  const chairName = (id: string | null) =>
    id ? (chairs.find((c) => c.id === id)?.name ?? "체어") : "미지정"; // spec 027 — 체어 미지정 저장 표시
  const plainContent = stripMarkdownMarkers(stripHtml(record.content));
  const preview = plainContent.slice(0, 120);
  const charCount = plainContent.length;
  const linked = record.linked;

  const startEdit = () => {
    setEditContent(record.content);
    setEditPrescriptions(record.prescriptions ?? []);
    setEditChairId(record.chair_id ?? "");
    setEditParticipants(record.participants ?? []);
    setMsg("");
    setLinking(false);
    setDeleteConfirm(false);
    setEditing(true);
  };

  const saveEdit = (thenLink: boolean) => {
    setMsg("");
    startTransition(async () => {
      const result = await updateChairRecordContent({
        consultationId: record.id,
        content: editContent,
        prescriptions: editPrescriptions,
        chairId: editChairId || undefined,
        participants: editParticipants,
        allowLinked: linked,
      });
      if (result.ok) {
        await onMutated();
        setEditing(false);
        if (thenLink) setLinking(true);
      } else {
        setMsg(result.message);
      }
    });
  };

  const handleDelete = () => {
    setDeleteConfirm(false);
    startTransition(async () => {
      if (linked) await deleteConsultation({ consultationId: record.id });
      else await deleteChairRecord({ consultationId: record.id });
      if (record.chair_id) await refreshUnlinkedCount(record.chair_id);
      await onMutated();
    });
  };

  const handleLinked = async () => {
    if (record.chair_id) await refreshUnlinkedCount(record.chair_id);
    setLinking(false);
    await onMutated();
  };

  return (
    <div className={`rounded-2xl border border-slate-100 border-l-4 ${linked ? "border-l-emerald-400 bg-emerald-50/20" : "border-l-amber-400 bg-amber-50/30"} p-4 shadow-sm`}>
      {/* 메타 */}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${linked ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
          {linked ? "연결 완료" : "미연결"}
        </span>
        {record.chair_id && (
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <span className={`flex size-5 items-center justify-center rounded-lg ${linked ? "bg-emerald-600" : "bg-sky-600"} text-[9px] font-bold text-white`}>
              {chairName(record.chair_id).slice(0, 2)}
            </span>
            {chairName(record.chair_id)}
          </span>
        )}
        {linked && record.patient_id && isPlaceholderName(record.patient_name) ? (
          // spec 047 — 번호로만 먼저 등록한 분: 바로 이름 넣기(같은 분이면 합치기)
          <span className="inline-flex items-center gap-1.5">
            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
              이름 미지정 · …{(record.patient_name ?? "").replace(/\D/g, "")}
            </span>
            <NamePatientButton
              patientId={record.patient_id}
              last4={(record.patient_name ?? "").replace(/\D/g, "")}
              onDone={() => void onMutated()}
            />
          </span>
        ) : linked ? (
          record.patient_id && !inPatientPage ? (
            // 환자 이름 → 그 환자 페이지(상담 기록 전체·새 상담)
            <Link
              href={`/patients/${record.patient_id}`}
              title="이 환자의 상담 기록 모두 보기"
              className="inline-flex items-center gap-1 rounded-md font-semibold text-slate-700 underline decoration-slate-300 underline-offset-2 hover:bg-emerald-50 hover:text-emerald-700 hover:decoration-emerald-400"
            >
              👤 {record.patient_name ?? "환자"} <span className="text-[10px] text-slate-400">›</span>
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-slate-700">👤 {record.patient_name ?? "환자"}</span>
          )
        ) : (
          record.participants.length > 0 && (
            <span className="inline-flex items-center gap-1 text-slate-400">🩺 {record.participants.map((p) => p.name).join(", ")}</span>
          )
        )}
        <span className="ml-auto flex items-center gap-1.5 text-slate-400">
          <span>{formatDate(record.created_at)}</span>
          <span className="text-slate-300">·</span>
          <span>{charCount}자</span>
        </span>
      </div>

      {isEditing ? (
        <div className="flex flex-col gap-3">
          <ConsultationEditor
            ref={editorRef}
            content={editContent}
            onContentChange={setEditContent}
            placeholder="상담 내용을 수정하세요…"
            prescriptions={editPrescriptions}
            onPrescriptionsChange={setEditPrescriptions}
            chairs={chairs}
            chairId={editChairId}
            onChairChange={setEditChairId}
            members={members}
            recent={recent}
            me={me}
            participants={editParticipants}
            onParticipantsChange={setEditParticipants}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => saveEdit(false)} disabled={isPending}
              className="inline-flex min-h-9 items-center rounded-xl bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
              {isPending ? "저장 중…" : "저장"}
            </button>
            {!linked && (
              <button type="button" onClick={() => saveEdit(true)} disabled={isPending}
                className="inline-flex min-h-9 items-center rounded-xl border border-sky-200 bg-sky-50 px-4 text-sm font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50">
                저장 후 환자 연결
              </button>
            )}
            <CopyAllButton html={editContent} label="전체 복사"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-slate-800 px-4 text-sm font-semibold text-white hover:bg-slate-900" />
            <button type="button" onClick={() => { setEditing(false); setMsg(""); }} disabled={isPending}
              className="inline-flex min-h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              취소
            </button>
          </div>
          {msg && <p className="text-xs text-red-500">{msg}</p>}
        </div>
      ) : isLinking ? (
        <ChairPatientSearch consultationId={record.id} onLinked={handleLinked} onCancel={() => setLinking(false)} />
      ) : (
        <>
          <div role="button" tabIndex={0} aria-expanded={isViewing}
            onClick={() => setViewing((v) => !v)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setViewing((v) => !v); } }}
            className={`mb-3 cursor-pointer rounded-xl px-2 py-1.5 -mx-2 transition ${linked ? "hover:bg-emerald-50/60" : "hover:bg-amber-50/60"}`}>
            {isViewing ? (
              <div className="rich-content text-sm leading-6 text-slate-800"
                dangerouslySetInnerHTML={{ __html: renderContentHtml(record.content) || "<p>내용 없음</p>" }} />
            ) : (
              <p className="text-sm leading-relaxed text-slate-700">
                {preview || "내용 없음"}{charCount > 120 && <span className="text-slate-400">…</span>}
              </p>
            )}
            <span className={`mt-1.5 inline-flex items-center gap-0.5 text-xs font-medium ${linked ? "text-emerald-600" : "text-sky-600"}`}>
              {isViewing ? "접기 ▲" : "눌러서 전체 보기 ▼"}
            </span>
          </div>

          {(record.prescriptions ?? []).length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {(record.prescriptions ?? []).map((name) => (
                <span key={name} className="rounded-full border border-sky-100 bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700">{name}</span>
              ))}
            </div>
          )}

          {isDeleteConfirm ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-600">삭제하시겠습니까?</span>
              <button type="button" onClick={handleDelete} disabled={isPending}
                className="rounded-lg bg-red-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-600 disabled:opacity-50">삭제</button>
              <button type="button" onClick={() => setDeleteConfirm(false)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50">취소</button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <CopyAllButton html={record.content} label="전체 복사"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-900" />
              {record.has_audio && <AudioReplayButton consultationId={record.id} />}
              {/* spec 032 — 사후 상세 재요약: 시작 전 엔진 선택 대신 "아쉬우면 다시" */}
              {record.has_audio && !resummaryMsg && (
                <button type="button" onClick={handleResummary} disabled={isPending}
                  title="보관된 음성으로 증상·소견·처치·처방을 구조화한 자세한 요약을 다시 만들어 기록 아래에 추가합니다 (3크레딧)"
                  className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-violet-200 bg-violet-50 px-3 text-xs font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-40">
                  📝 상세 재요약
                </button>
              )}
              {/* spec 027 ④ — 이어서 상담: 이 기록을 보드에 깔고 이어쓴다(상담자 교체 포함) */}
              <button type="button"
                onClick={() =>
                  openBoardWithPrefill({
                    consultationId: record.id,
                    content: record.content,
                    prescriptions: record.prescriptions ?? [],
                    participants: record.participants ?? [],
                    chairId: record.chair_id,
                  })
                }
                title="이 기록을 상담보드에 열어 이어서 상담합니다 — 새 녹음·메모가 같은 기록에 추가돼요"
                className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                🎙 이어서 상담
              </button>
              {!linked && (
                <button type="button" onClick={() => setLinking(true)}
                  className="inline-flex min-h-8 items-center rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-700 hover:bg-sky-100">환자 연결</button>
              )}
              {/* spec 045 — 케어로 보내기(미리보기에서 담을 것 고르기 · 환자 미연결이면 번호로 연결부터) */}
              <button type="button"
                onClick={() =>
                  openCareComposer({
                    consultationId: record.id,
                    onDone: (sent) => {
                      if (sent) setSentLocal(true);
                      void onMutated();
                    },
                  })
                }
                title="이 상담에서 담을 것을 골라 환자에게 링크로 보냅니다"
                className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-[#E8C9BC] bg-[#FDF7F4] px-3 text-xs font-semibold text-[#8E3A25] hover:bg-[#FBF0EB]">
                환자에게 보내기
              </button>
              {careSent && record.patient_id && (
                <button type="button" onClick={() => setSentOpen(true)}
                  title="누구에게 보냈는지·열어 봤는지 보고, 받는 사람을 더하거나 링크를 끕니다"
                  className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-[#E8C9BC] bg-white px-3 text-xs font-semibold text-[#8E3A25] hover:bg-[#FDF7F4]">
                  케어 보냄
                </button>
              )}
              {/* 편집 = 연결 여부와 관계없이 이 자리에서(홈·환자 페이지 동일) */}
              <button type="button" onClick={startEdit}
                className="inline-flex min-h-8 items-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50">편집</button>
              {!linked && record.chair_id && (
                <button type="button" onClick={() => openOverlay(record.chair_id!)}
                  className="inline-flex min-h-8 items-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50">새 녹음</button>
              )}
              <button type="button" onClick={() => setDeleteConfirm(true)} disabled={isPending}
                className="inline-flex min-h-8 items-center rounded-xl border border-red-100 bg-white px-3 text-xs font-semibold text-red-500 hover:bg-red-50 disabled:opacity-40">삭제</button>
            </div>
          )}

          {resummaryMsg && (
            <p className={`mt-2 text-xs ${resummaryMsg.startsWith("⏳") ? "text-violet-600" : "text-red-500"}`}>
              {resummaryMsg}
            </p>
          )}

          {extra}
          {sentOpen && record.patient_id && (
            <SentCareSheet
              consultationId={record.id}
              patient={{ id: record.patient_id, maskedName: maskMiddle(record.patient_name ?? ""), maskedPhone: "", hasPhone: false }}
              onClose={() => setSentOpen(false)}
            />
          )}

          {/* 확인 꼬리표 */}
          <ReviewFlags consultationId={record.id} flags={flags} onChanged={onFlagsChanged} />
        </>
      )}
    </div>
  );
}
