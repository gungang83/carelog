"use server";

import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { getMyInstitutionLab, getMyInstitutionId, getSessionUser } from "@/lib/auth/institution";
import { deductCredit, getCreditBalance, type CreditFeature } from "@/lib/credits";
import { isPremiumMode } from "@/lib/transcribe/engines";
import { askAI } from "@/lib/ai";
import type { AiTask } from "@/lib/ai/catalog";
import type {
  EngineId,
  EngineMode,
  EngineRun,
  EngineTranscribeResult,
} from "@/lib/transcribe/engines";

// spec 013 — AI 전사 사용량(크레딧) 기록. ★비차단: 잔액과 무관하게 흐름을 막지 않는다.
//   institution·user를 세션에서 확인해 deductCredit(로그 적재)만 수행. 실패는 무시.
async function recordUsage(
  feature: CreditFeature,
  opts?: { refId?: string | null; tokensIn?: number; tokensOut?: number },
): Promise<void> {
  try {
    const [institutionId, user] = await Promise.all([getMyInstitutionId(), getSessionUser()]);
    if (!institutionId || !user?.email) return;
    await deductCredit(institutionId, feature, user.email, {
      refId: opts?.refId ?? null,
      tokensIn: opts?.tokensIn,
      tokensOut: opts?.tokensOut,
    });
  } catch {
    /* 사용량 기록 실패는 무시 */
  }
}

// spec 041 — 요약·번역 호출은 askAI(작업별 모델 순서 + 예비 넘김 + 호출별 사용량)로.
//   기존 코드가 Anthropic 응답 모양(content[0].text·usage)을 읽으므로 같은 모양으로 돌려준다.
async function aiMessage(
  task: AiTask,
  req: { max_tokens: number; messages: { role: "user"; content: string }[] },
) {
  let institutionId: string | null = null;
  let userEmail: string | null = null;
  try {
    const [inst, user] = await Promise.all([getMyInstitutionId(), getSessionUser()]);
    institutionId = inst ?? null;
    userEmail = user?.email ?? null;
  } catch {
    /* 세션 없는 경로(크론 등) */
  }
  const r = await askAI(task, {
    prompt: req.messages.map((m) => m.content).join("\n\n"),
    maxTokens: req.max_tokens,
    institutionId,
    userEmail,
  });
  // 길이 한도에 걸려 끊긴 요약은 조용히 저장하지 않고 끝에 알린다(상세 재요약으로 다시)
  const text = r.truncated ? `${r.text}\n\n(요약이 길어 끝부분이 잘렸어요 — [상세 재요약]으로 다시 만들 수 있어요)` : r.text;
  return {
    content: [{ type: "text" as const, text }],
    usage: { input_tokens: r.tokensIn, output_tokens: r.tokensOut },
  };
}

// EngineId(또는 comparison) → 크레딧 기능 키
const ENGINE_FEATURE: Record<string, CreditFeature> = {
  basic: "transcribe_basic",
  quick: "transcribe_quick",
  detailed: "transcribe_detailed",
  dental: "transcribe_dental",
  multilingual: "transcribe_multilingual",
  comparison: "transcribe_comparison",
};

// ─── 엔진 레지스트리 (실험실) ────────────────────────────────────────────────
// 공유 타입·상수(EngineId/EngineMode/EngineRun/LAB_ENGINE_OPTIONS)는 lib/transcribe/engines.ts.
// ("use server" 파일은 async 함수만 export 가능 → 런타임 상수는 이 파일에 둘 수 없다.)

export type TranscribeResult =
  | { ok: true; transcription: string; summary: string }
  | { ok: false; message: string };

// ─── 클라이언트 준비 ──────────────────────────────────────────────────────────
function getClients():
  | { ok: true; openai: OpenAI; anthropic: Anthropic }
  | { ok: false; message: string } {
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!openaiKey || openaiKey === "your_openai_api_key_here") {
    return { ok: false, message: "OpenAI API 키가 설정되지 않았습니다." };
  }
  if (!anthropicKey || anthropicKey === "your_anthropic_api_key_here") {
    return { ok: false, message: "Anthropic API 키가 설정되지 않았습니다." };
  }
  return {
    ok: true,
    openai: new OpenAI({ apiKey: openaiKey }),
    anthropic: new Anthropic({ apiKey: anthropicKey }),
  };
}

const LANG_LABEL: Record<string, string> = {
  ko: "한국어",
  korean: "한국어",
  en: "영어",
  english: "영어",
  ja: "일본어",
  japanese: "일본어",
  zh: "중국어",
  chinese: "중국어",
};
function langLabel(code?: string): string {
  if (!code) return "원문";
  return LANG_LABEL[code.toLowerCase()] ?? code;
}
function isKorean(code?: string): boolean {
  if (!code) return false;
  const c = code.toLowerCase();
  return c === "ko" || c === "korean";
}

// 세션 66 — 요약은 전자차트(평문)에 붙는다. 마크다운 금지, 섹션은 [라벨] 구조로 통일.
const PLAINTEXT_RULES = `표기 규칙(중요): 이 기록은 전자차트에 평문 그대로 붙습니다. 굵게(**)·제목(#)·구분선(---) 같은 마크다운 기호를 절대 쓰지 마세요.
섹션 제목은 [진찰 소견]처럼 대괄호 라벨 한 줄로 쓰고, 섹션 사이는 빈 줄 하나로 구분하세요. 나열은 "- " 또는 "1." 을 쓰세요.`;

// spec 032 — 용어 보정 상시 통합: 기본 요약이 항상 치과 용어·치식 교정을 포함한다
// (별도 'dental' 엔진 선택 불필요 — 같은 AI 호출 1회라 원가 동일, 단가 2 유지).
const SUMMARY_PROMPT = (transcript: string) =>
  `다음은 치과 상담 녹취록입니다(음성 인식 결과라 치과 전문용어가 잘못 적혔을 수 있습니다).
크라운·인레이·온레이·크랙·신경치료·임플란트·스케일링·보철·교정 등 치과 용어와
치아 번호(예: #16, 6번 어금니)를 문맥에 맞게 바로잡으며, 핵심 내용을 자연스러운 상담 기록 형태로 요약해주세요.
[주소(Chief Complaint)] [진찰 소견] [처치 내용] [처방·권고 사항] 등 대괄호 라벨 섹션으로 간결하게 작성하되, 원문에 없는 내용은 추가하지 마세요.
출력은 반드시 다음 제목 줄로 시작하세요: "치과 상담 기록 요약 - Carelog"
녹취록 첫머리에 환자 이름이 언급되면, 제목 바로 다음 줄에 "환자: <이름>" 을 적으세요(이름이 없으면 그 줄은 생략).
${PLAINTEXT_RULES}

[녹취록]
${transcript}`;

// 상세 요약(detailed) — 섹션 구조화. 정보 없으면 "기록 없음"으로 두고 추측 금지.
const DETAILED_SUMMARY_PROMPT = (transcript: string) =>
  `다음은 치과 상담 녹취록입니다. 아래 형식의 자세한 상담 기록으로 정리하세요.
원문에 없는 내용은 추가하지 말고, 해당 정보가 없으면 "기록 없음"으로 두세요.
반드시 다음 제목 줄로 시작하세요: "치과 상담 기록 (상세) - Carelog"
녹취록 첫머리에 환자 이름이 언급되면 제목 바로 다음 줄에 "환자: <이름>" 을 적으세요(없으면 생략).
${PLAINTEXT_RULES}

[환자 호소·증상]
[진찰 소견]
[처치 내용]
[처방·복약 안내]
[다음 방문·권고]

[녹취록]
${transcript}`;

// 용어 보정(dental) — 치과 용어/치아번호 교정 후 요약. [요약] 마커만 파싱.
const DENTAL_PROMPT = (transcript: string) =>
  `다음은 치과 상담 녹취록입니다(음성 인식 결과라 치과 전문용어가 잘못 적혔을 수 있습니다).
먼저 치과 용어(크라운·인레이·온레이·크랙·신경치료·임플란트·스케일링·보철·교정 등)와
치아 번호(예: #16, 6번 어금니)를 문맥에 맞게 교정한 뒤, 그 내용으로 상담 기록을 요약하세요.
원문에 없는 내용은 추가하지 마세요. 반드시 아래 형식으로만 출력하세요.
${PLAINTEXT_RULES}

[요약]
치과 상담 기록 요약 - Carelog
(환자 증상·진찰 소견·처치·처방/권고를 [진찰 소견] 같은 대괄호 라벨 섹션으로 간결하게. 녹취록 첫머리에 환자 이름이 있으면 제목 다음 줄에 "환자: <이름>")

[녹취록]
${transcript}`;

// 한국어 전사 공용 헬퍼(basic 외 신규 모드들이 재사용). 실패 메시지 일원화.
async function transcribeKo(
  audioFile: File,
  openai: OpenAI,
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  try {
    const response = await openai.audio.transcriptions.create({
      file: audioFile,
      model: "whisper-1",
      language: "ko",
      response_format: "text",
    });
    const text =
      typeof response === "string" ? response : (response as { text: string }).text;
    if (!text?.trim()) {
      return { ok: false, message: "음성을 인식하지 못했습니다. 다시 녹음해 주세요." };
    }
    return { ok: true, text };
  } catch (e) {
    return {
      ok: false,
      message: `음성 인식 실패: ${e instanceof Error ? e.message : "알 수 없는 오류"}`,
    };
  }
}

// ─── basic 엔진 ───────────────────────────────────────────────────────────────
async function runBasic(
  audioFile: File,
  openai: OpenAI,
  anthropic: Anthropic,
): Promise<{ ok: true; run: EngineRun } | { ok: false; message: string }> {
  let transcription: string;
  try {
    const response = await openai.audio.transcriptions.create({
      file: audioFile,
      model: "whisper-1",
      language: "ko",
      response_format: "text",
    });
    transcription =
      typeof response === "string" ? response : (response as { text: string }).text;
    if (!transcription?.trim()) {
      return { ok: false, message: "음성을 인식하지 못했습니다. 다시 녹음해 주세요." };
    }
  } catch (e) {
    return {
      ok: false,
      message: `음성 인식 실패: ${e instanceof Error ? e.message : "알 수 없는 오류"}`,
    };
  }

  let summary = transcription;
  let tokensIn = 0;
  let tokensOut = 0;
  try {
    const message = await aiMessage("summary", {
      max_tokens: 4000,
      messages: [{ role: "user", content: SUMMARY_PROMPT(transcription) }],
    });
    const block = message.content[0];
    summary = block.type === "text" ? block.text : transcription;
    tokensIn = message.usage?.input_tokens ?? 0;
    tokensOut = message.usage?.output_tokens ?? 0;
  } catch {
    summary = transcription;
  }

  return {
    ok: true,
    run: {
      engine: "basic",
      label: "기본모델",
      transcription,
      summary,
      insertText: summary,
      tokensIn,
      tokensOut,
    },
  };
}

// ─── quick 엔진 (전사만, 요약 생략) ──────────────────────────────────────────
async function runQuick(
  audioFile: File,
  openai: OpenAI,
): Promise<{ ok: true; run: EngineRun } | { ok: false; message: string }> {
  const t = await transcribeKo(audioFile, openai);
  if (!t.ok) return t;
  return {
    ok: true,
    run: {
      engine: "quick",
      label: "빠른 메모",
      transcription: t.text,
      summary: t.text,
      insertText: t.text,
    },
  };
}

// ─── detailed 엔진 (구조화 상세 요약) ────────────────────────────────────────
async function runDetailed(
  audioFile: File,
  openai: OpenAI,
  anthropic: Anthropic,
): Promise<{ ok: true; run: EngineRun } | { ok: false; message: string }> {
  const t = await transcribeKo(audioFile, openai);
  if (!t.ok) return t;
  let summary = t.text;
  let tokensIn = 0;
  let tokensOut = 0;
  try {
    const message = await aiMessage("summary", {
      max_tokens: 4000,
      messages: [{ role: "user", content: DETAILED_SUMMARY_PROMPT(t.text) }],
    });
    const block = message.content[0];
    summary = block.type === "text" ? block.text : t.text;
    tokensIn = message.usage?.input_tokens ?? 0;
    tokensOut = message.usage?.output_tokens ?? 0;
  } catch {
    summary = t.text;
  }
  return {
    ok: true,
    run: {
      engine: "detailed",
      label: "상세 요약",
      transcription: t.text,
      summary,
      insertText: summary,
      tokensIn,
      tokensOut,
    },
  };
}

// ─── dental 엔진 (치과 용어 보정 + 요약) ─────────────────────────────────────
async function runDental(
  audioFile: File,
  openai: OpenAI,
  anthropic: Anthropic,
): Promise<{ ok: true; run: EngineRun } | { ok: false; message: string }> {
  const t = await transcribeKo(audioFile, openai);
  if (!t.ok) return t;
  let summary = t.text;
  let tokensIn = 0;
  let tokensOut = 0;
  try {
    const message = await aiMessage("summary", {
      max_tokens: 4000,
      messages: [{ role: "user", content: DENTAL_PROMPT(t.text) }],
    });
    const block = message.content[0];
    const text = block.type === "text" ? block.text : "";
    const sMatch = text.match(/\[요약\]\s*([\s\S]*)$/);
    summary = sMatch?.[1]?.trim() || text.trim() || t.text;
    tokensIn = message.usage?.input_tokens ?? 0;
    tokensOut = message.usage?.output_tokens ?? 0;
  } catch {
    summary = t.text;
  }
  return {
    ok: true,
    run: {
      engine: "dental",
      label: "용어 보정",
      transcription: t.text,
      summary,
      insertText: summary,
      tokensIn,
      tokensOut,
    },
  };
}

// ─── multilingual 엔진 (자동 언어감지 + 번역) ────────────────────────────────
async function runMultilingual(
  audioFile: File,
  openai: OpenAI,
  anthropic: Anthropic,
): Promise<{ ok: true; run: EngineRun } | { ok: false; message: string }> {
  // 언어 힌트 없이 전사 → verbose_json으로 감지 언어 확보
  let transcription: string;
  let detectedLang: string | undefined;
  try {
    const response = await openai.audio.transcriptions.create({
      file: audioFile,
      model: "whisper-1",
      response_format: "verbose_json",
    });
    const r = response as unknown as { text?: string; language?: string };
    transcription = r.text ?? "";
    detectedLang = r.language;
    if (!transcription.trim()) {
      return { ok: false, message: "음성을 인식하지 못했습니다. 다시 녹음해 주세요." };
    }
  } catch (e) {
    return {
      ok: false,
      message: `음성 인식 실패: ${e instanceof Error ? e.message : "알 수 없는 오류"}`,
    };
  }

  // 번역 대상: 원문이 한국어가 아니면 한국어로, 한국어면 영어로(양방향 통역 보조)
  const targetIsKorean = !isKorean(detectedLang);
  const targetLabel = targetIsKorean ? "한국어" : "영어";

  // Claude 한 번 호출로 번역 + 한국어 요약을 함께 받는다(마커 파싱)
  let translation = "";
  let summary = transcription;
  let tokensIn = 0;
  let tokensOut = 0;
  try {
    const message = await aiMessage("summary", {
      max_tokens: 6000,
      messages: [
        {
          role: "user",
          content: `다음은 치과 상담 녹취록입니다(원문 언어: ${langLabel(detectedLang)}).
아래 두 가지를 작성하세요. 원문에 없는 내용은 추가하지 마세요. 마커는 그대로 두세요.

[번역]
녹취록 전체를 ${targetLabel}로 자연스럽게 번역.

[요약]
환자 증상·진찰 소견·처치·처방/권고를 중심으로 한국어 상담 기록 형태로 간결하게 요약.
(굵게(**)·제목(#) 같은 마크다운 기호 금지 — 전자차트에 평문으로 붙습니다. 섹션이 필요하면 [진찰 소견]처럼 대괄호 라벨.)

[녹취록]
${transcription}`,
        },
      ],
    });
    const block = message.content[0];
    const text = block.type === "text" ? block.text : "";
    const tMatch = text.match(/\[번역\]\s*([\s\S]*?)\s*\[요약\]/);
    const sMatch = text.match(/\[요약\]\s*([\s\S]*)$/);
    translation = tMatch?.[1]?.trim() ?? "";
    summary = sMatch?.[1]?.trim() || transcription;
    tokensIn = message.usage?.input_tokens ?? 0;
    tokensOut = message.usage?.output_tokens ?? 0;
  } catch {
    // 번역/요약 실패 시 전사만이라도 보존
    summary = transcription;
  }

  // 에디터 삽입용 정형 텍스트(서범기 안: 원문 위 · 번역 아래)
  const parts = [`[원문 · ${langLabel(detectedLang)}]\n${transcription}`];
  if (translation) parts.push(`[번역 · ${targetLabel}]\n${translation}`);
  parts.push(`[요약]\n${summary}`);
  const insertText = parts.join("\n\n");

  return {
    ok: true,
    run: {
      engine: "multilingual",
      label: "다국어",
      transcription,
      summary,
      translation: translation || undefined,
      detectedLang,
      insertText,
      tokensIn,
      tokensOut,
    },
  };
}

async function runEngine(
  engine: EngineId,
  audioFile: File,
  openai: OpenAI,
  anthropic: Anthropic,
) {
  switch (engine) {
    case "multilingual":
      return runMultilingual(audioFile, openai, anthropic);
    case "quick":
      return runQuick(audioFile, openai);
    case "detailed":
      return runDetailed(audioFile, openai, anthropic);
    case "dental":
      return runDental(audioFile, openai, anthropic);
    default:
      return runBasic(audioFile, openai, anthropic);
  }
}

// ─── 엔진 전사(실험실) — basic/multilingual/comparison ───────────────────────
// 호출자(chairs.transcribeChairAudio)가 lab 게이트로 mode를 결정해 넘긴다.
export async function transcribeEngine(
  formData: FormData,
  mode: EngineMode,
): Promise<EngineTranscribeResult> {
  const audioFile = formData.get("audio") as File | null;
  if (!audioFile || audioFile.size === 0) {
    return { ok: false, message: "녹음 파일이 없습니다." };
  }
  const clients = getClients();
  if (!clients.ok) return { ok: false, message: clients.message };
  const { openai, anthropic } = clients;

  // spec 030 §3(b) — 크레딧 소진 시 프리미엄 엔진 시작 잠금(서버 권위 게이트).
  // 녹음 blob은 이미 도착한 상태라 거절 대신 basic 폴백 — 상담 기록 유실 방지가 우선.
  // (UI는 소진 시 프리미엄 선택 자체를 잠그므로 여기 도달은 드묾 — 잔액 표시 지연 등 우회 대비)
  if (isPremiumMode(mode)) {
    const gateInstId = await getMyInstitutionId().catch(() => null);
    if (gateInstId && (await getCreditBalance(gateInstId)) <= 0) mode = "basic";
  }

  if (mode === "comparison") {
    const [basic, multi] = await Promise.all([
      runBasic(audioFile, openai, anthropic),
      runMultilingual(audioFile, openai, anthropic),
    ]);
    const runs: EngineRun[] = [];
    if (basic.ok) runs.push(basic.run);
    if (multi.ok) runs.push(multi.run);
    if (runs.length === 0) {
      return { ok: false, message: basic.ok ? "" : basic.message };
    }
    const tIn = runs.reduce((s, r) => s + (r.tokensIn ?? 0), 0);
    const tOut = runs.reduce((s, r) => s + (r.tokensOut ?? 0), 0);
    await recordUsage("transcribe_comparison", { tokensIn: tIn, tokensOut: tOut });
    return { ok: true, runs };
  }

  const result = await runEngine(mode, audioFile, openai, anthropic);
  if (!result.ok) {
    // 실험 엔진(multilingual) 실패 시 basic으로 자동 폴백 — 실 상담 끊김 방지
    if (mode === "multilingual") {
      const fallback = await runBasic(audioFile, openai, anthropic);
      if (fallback.ok) {
        await recordUsage("transcribe_basic", {
          tokensIn: fallback.run.tokensIn,
          tokensOut: fallback.run.tokensOut,
        });
        return { ok: true, runs: [fallback.run] };
      }
    }
    return { ok: false, message: result.message };
  }
  // 실제 사용 엔진 기준으로 기록(폴백 포함 정확)
  await recordUsage(ENGINE_FEATURE[result.run.engine] ?? "transcribe_basic", {
    tokensIn: result.run.tokensIn,
    tokensOut: result.run.tokensOut,
  });
  return { ok: true, runs: [result.run] };
}

// ─── 기존 단일 진입점(basic) — voice-recorder 등 비-실험 경로 호환 유지 ───────
export async function transcribeAndSummarize(
  formData: FormData,
): Promise<TranscribeResult> {
  const audioFile = formData.get("audio") as File | null;
  if (!audioFile || audioFile.size === 0) {
    return { ok: false, message: "녹음 파일이 없습니다." };
  }
  const clients = getClients();
  if (!clients.ok) return { ok: false, message: clients.message };
  const result = await runBasic(audioFile, clients.openai, clients.anthropic);
  if (!result.ok) return { ok: false, message: result.message };
  await recordUsage("transcribe_basic", {
    tokensIn: result.run.tokensIn,
    tokensOut: result.run.tokensOut,
  });
  return { ok: true, transcription: result.run.transcription, summary: result.run.summary };
}

// ─── 청크(긴 상담) — 구간 1개 전사 (spec 010) ────────────────────────────────
// 클라이언트가 구간마다 호출(동시성·재시도는 클라이언트 오케스트레이션). lab 전용.
export async function transcribeSegment(
  formData: FormData,
): Promise<
  | { ok: true; text: string; index?: number }
  | { ok: false; message: string; index?: number }
> {
  const indexRaw = formData.get("index");
  const index = typeof indexRaw === "string" ? Number(indexRaw) : undefined;
  const lab = await getMyInstitutionLab();
  if (!lab) return { ok: false, message: "실험실 전용 기능입니다.", index };
  const audioFile = formData.get("audio") as File | null;
  if (!audioFile || audioFile.size === 0) {
    return { ok: false, message: "구간 음성이 없습니다.", index };
  }
  const clients = getClients();
  if (!clients.ok) return { ok: false, message: clients.message, index };
  const t = await transcribeKo(audioFile, clients.openai);
  if (!t.ok) {
    // 무음/빈 구간은 빈 텍스트로 성공 처리(전손 아님). API 오류만 실패로.
    if (t.message.includes("인식하지 못")) return { ok: true, text: "", index };
    return { ok: false, message: t.message, index };
  }
  await recordUsage("transcribe_chunk_segment");
  return { ok: true, text: t.text, index };
}

// ─── 청크(긴 상담) — 전체 전사문 1회 요약 (spec 010) ─────────────────────────
// 이어붙인 전체 원문을 받아 전체 맥락으로 요약. lab 전용.
export async function summarizeChunkTranscript(
  fullText: string,
): Promise<{ ok: true; summary: string } | { ok: false; message: string }> {
  const lab = await getMyInstitutionLab();
  if (!lab) return { ok: false, message: "실험실 전용 기능입니다." };
  if (!fullText?.trim()) return { ok: false, message: "전사된 내용이 없습니다." };
  const clients = getClients();
  if (!clients.ok) return { ok: false, message: clients.message };
  try {
    const message = await aiMessage("summary", {
      max_tokens: 4000,
      messages: [{ role: "user", content: SUMMARY_PROMPT(fullText) }],
    });
    const block = message.content[0];
    const summary = block.type === "text" ? block.text : fullText;
    await recordUsage("summarize_chunk", {
      tokensIn: message.usage?.input_tokens ?? 0,
      tokensOut: message.usage?.output_tokens ?? 0,
    });
    return { ok: true, summary };
  } catch (e) {
    return {
      ok: false,
      message: `요약 실패: ${e instanceof Error ? e.message : "알 수 없는 오류"}`,
    };
  }
}

// ─── 서버 비동기 전사(spec 020) — 세션 없이 워커가 호출 ───────────────────────
// cron 워커가 Storage 음성을 내려받아 전사·요약. 세션 게이트 없음(엔진은 job 등록 시 확정).
// 크레딧/토큰 기록은 워커가 job.institution_id·created_by로 직접 deductCredit(세션 불필요).
export async function runServerTranscription(
  audioFile: File,
  engine: string,
): Promise<
  | { ok: true; insertText: string; summary: string; transcription: string; engine: EngineId; tokensIn: number; tokensOut: number }
  | { ok: false; message: string }
> {
  const clients = getClients();
  if (!clients.ok) return { ok: false, message: clients.message };
  const { openai, anthropic } = clients;
  let result;
  switch (engine) {
    case "quick":
    case "transcript_only": // spec 034 — 원문 확보 전용(요약 생략, 본문 미변경은 워커가 처리)
      result = await runQuick(audioFile, openai);
      break;
    case "detailed":
      result = await runDetailed(audioFile, openai, anthropic);
      break;
    case "dental":
      result = await runDental(audioFile, openai, anthropic);
      break;
    case "multilingual":
      result = await runMultilingual(audioFile, openai, anthropic);
      break;
    default:
      // basic·chunk·comparison → 서버는 통짜 basic으로 전사(구간 처리 없이)
      result = await runBasic(audioFile, openai, anthropic);
  }
  if (!result.ok) return { ok: false, message: result.message };
  const run = result.run;
  return {
    ok: true,
    insertText: run.insertText,
    summary: run.summary,
    transcription: run.transcription,
    engine: run.engine,
    tokensIn: run.tokensIn ?? 0,
    tokensOut: run.tokensOut ?? 0,
  };
}
