// spec 046 — 케어 받는 사람(클라이언트·서버 공용 타입과 작은 도우미).
export const MAX_CARE_RECIPIENTS = 6; // 환자 본인 포함

export type Relation = "guardian" | "spouse" | "child" | "parent" | "sibling" | "other";
export const RELATIONS: { key: Relation; label: string }[] = [
  { key: "guardian", label: "보호자" },
  { key: "spouse", label: "배우자" },
  { key: "child", label: "자녀" },
  { key: "parent", label: "부모" },
  { key: "sibling", label: "형제" },
  { key: "other", label: "기타" },
];
export const relationLabel = (r: string | null | undefined): string => RELATIONS.find((x) => x.key === r)?.label ?? "가족";

export type ConsentMethod = "self_kiosk" | "staff" | "guardian";

/** 보내기 화면이 서버에 넘기는 받는 사람 */
export type RecipientPicks = {
  self: boolean;
  family: string[]; // patient_contacts id(동의는 연락처에 기록돼 있어야)
  staff: string[]; // user_id(케어로그 알림)
  contacts: { id: string; consent: ConsentMethod }[]; // care_contacts id + 이번 보내기 동의
};
export const emptyPicks = (): RecipientPicks => ({ self: true, family: [], staff: [], contacts: [] });
export const pickCount = (p: RecipientPicks): number => (p.self ? 1 : 0) + p.family.length + p.staff.length + p.contacts.length;

export type PatientContactView = {
  id: string;
  name: string;
  relation: Relation;
  maskedPhone: string;
  always: boolean;
  active: boolean;
  consentAt: string | null;
  consentMethod: ConsentMethod | null;
};
export type CareContactView = { id: string; name: string; memo: string; maskedPhone: string; optedOut: boolean };
export type StaffView = { userId: string; name: string };
export type RecipientListView = {
  id: string;
  name: string;
  description: string;
  always: boolean;
  usedAt: string | null;
  staff: StaffView[];
  contacts: CareContactView[];
};

export type RecipientOptions = {
  family: PatientContactView[];
  staff: StaffView[];
  lists: RecipientListView[];
  contacts: CareContactView[];
  canManage: boolean; // 명단 만들기·고치기(대표·관리자)
  tableReady: boolean;
};

export type DeliveryResult = { label: string; kind: "patient" | "family" | "staff" | "contact"; ok: boolean; error?: string };

export type SentRecipientView = {
  id: string | null; // null = 환자 본인(예전 케어)
  kind: "patient" | "family" | "staff" | "contact";
  label: string;
  maskedPhone: string;
  channel: "sms" | "push";
  status: "sent" | "failed" | "skipped";
  error: string | null;
  viewed: number;
  linkOn: boolean;
};
export type SentCareView = { shareId: string; sentAt: string; title: string; recipients: SentRecipientView[] };
