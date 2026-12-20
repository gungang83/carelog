// spec 027 상담 세션 안전망 — 기관 설정 타입·기본값. institutions.consult_settings jsonb.
export type ConsultSettings = {
  idle_minutes: number; // 무활동(조작∅+음성∅) 판정 기준 — 기본 10분
  grace_minutes: number; // 경고 후 응답 대기 — 기본 5분, 무응답 시 자동 '종료 및 저장'
  voice_detect: boolean; // 마이크 음성 활동을 '활동'으로 인정(대화 중 오판 방지) — 기본 on
  // spec 038 — 환자 문자·알림톡
  contact_phone: string; // 병원 대표번호(문자에 "문의: …"로 넣는 번호) — 빈 문자열 = 미설정
  include_contact: boolean; // 보낼 때 대표번호 넣기 기본 선택(보내는 순간 바꿀 수 있음)
  // spec 045 — "○○의 케어"
  care_name: string; // 비면 기관명에서 자동("예미안치과" → "예미안의 케어")
  care_reminder: CareReminder;
};

/** 안 보낸 케어 알림 — 만든 뒤 일정 시간이 지나도 안 보냈으면 한 번 + (선택) 마감 시각 요약 */
export type CareReminder = {
  enabled: boolean;
  after_minutes: number; // 만든 뒤 몇 분 지나면 — 기본 60
  start: string; // 알림 보내는 시간대 시작 "09:00"(KST)
  end: string; // 마감 시각 "18:00" — 이후엔 다음 날 시작 시각까지 기다림
  days: number[]; // 0=일 … 6=토
  digest: boolean; // 마감 시각에 남은 것 한 번 더 요약
  push: boolean; // 상담한 직원 휴대폰(케어로그 알림)
  slack_channel: boolean;
  slack_dm: boolean;
};

export const DEFAULT_CARE_REMINDER: CareReminder = {
  enabled: true,
  after_minutes: 60,
  start: "09:00",
  end: "18:00",
  days: [1, 2, 3, 4, 5, 6],
  digest: true,
  push: true,
  slack_channel: true,
  slack_dm: false,
};

export const DEFAULT_CONSULT_SETTINGS: ConsultSettings = {
  idle_minutes: 10,
  grace_minutes: 5,
  voice_detect: true,
  contact_phone: "",
  include_contact: true,
  care_name: "",
  care_reminder: DEFAULT_CARE_REMINDER,
};

export function parseConsultSettings(raw: unknown): ConsultSettings {
  const o = (raw ?? {}) as Partial<Record<keyof ConsultSettings, unknown>>;
  const num = (v: unknown, d: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : d;
  };
  return {
    idle_minutes: num(o.idle_minutes, DEFAULT_CONSULT_SETTINGS.idle_minutes, 1, 120),
    grace_minutes: num(o.grace_minutes, DEFAULT_CONSULT_SETTINGS.grace_minutes, 1, 60),
    voice_detect:
      typeof o.voice_detect === "boolean" ? o.voice_detect : DEFAULT_CONSULT_SETTINGS.voice_detect,
    contact_phone: typeof o.contact_phone === "string" ? formatContactPhone(o.contact_phone) : "",
    include_contact:
      typeof o.include_contact === "boolean" ? o.include_contact : DEFAULT_CONSULT_SETTINGS.include_contact,
    care_name: typeof o.care_name === "string" ? o.care_name.trim().slice(0, 20) : "",
    care_reminder: parseCareReminder(o.care_reminder),
  };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseCareReminder(raw: unknown): CareReminder {
  const o = (raw ?? {}) as Partial<Record<keyof CareReminder, unknown>>;
  const d = DEFAULT_CARE_REMINDER;
  const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
  const mins = Number(o.after_minutes);
  return {
    enabled: bool(o.enabled, d.enabled),
    after_minutes: Number.isFinite(mins) ? Math.min(480, Math.max(15, Math.round(mins))) : d.after_minutes,
    start: typeof o.start === "string" && HHMM.test(o.start) ? o.start : d.start,
    end: typeof o.end === "string" && HHMM.test(o.end) ? o.end : d.end,
    days: Array.isArray(o.days) ? [...new Set(o.days.map(Number).filter((n) => n >= 0 && n <= 6))].sort() : d.days,
    digest: bool(o.digest, d.digest),
    push: bool(o.push, d.push),
    slack_channel: bool(o.slack_channel, d.slack_channel),
    slack_dm: bool(o.slack_dm, d.slack_dm),
  };
}

/** "예미안치과" → "예미안의 케어" (설정한 이름이 있으면 그대로) */
export function careNameFor(institutionName: string, careName?: string): string {
  if (careName && careName.trim()) return careName.trim();
  const short = (institutionName || "").replace(/\s+/g, "").replace(/(치과의원|치과병원|치과|의원|병원)$/, "") || institutionName || "우리 병원";
  return `${short}의 케어`;
}

/** 대표번호 표시 형식(02-123-4567 · 031-123-4567 · 1588-1234 · 010-1234-5678). 숫자 아닌 건 버린다. */
export function formatContactPhone(raw: string): string {
  const d = (raw || "").replace(/\D/g, "").slice(0, 12);
  if (!d) return "";
  if (/^1[5-9]\d{6}$/.test(d)) return `${d.slice(0, 4)}-${d.slice(4)}`;
  if (d.startsWith("02")) return d.length > 9 ? `02-${d.slice(2, 6)}-${d.slice(6)}` : `02-${d.slice(2, 5)}-${d.slice(5)}`;
  if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return d;
}
