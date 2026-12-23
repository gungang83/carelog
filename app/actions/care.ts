"use server";

// spec 045 — "○○의 케어" 보내기(직원) · 케어 링크(환자·링크 가진 사람).
//   ① 숫자패드 환자 찾기/새로 만들기  ② 미리보기 준비  ③ 보내기(문자 + 케어 링크)
//   ④ 안 보낸 케어 목록 · 안 보내도 돼요  ⑤ 링크 끄기/새로 만들기

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { randomBytes } from "node:crypto";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyAuthorInfo, getMyInstitutionId } from "@/lib/auth/institution";
import { getPatientSession } from "@/lib/patient-session";
import { careNameFor, parseConsultSettings } from "@/lib/consult-settings";
import {
  buildCareDoc,
  careToHtml,
  defaultToggles,
  hasCareLeak,
  isCareEmpty,
  parseCareParts,
  type CareDoc,
  type CareParts,
  type CareToggles,
} from "@/lib/care/doc";
import { isPlaceholderName, maskMiddle, maskPhone, realName } from "@/lib/care/mask";
import { careLinkExpiry, careLinkUrl, isBotUa, isCareToken, newCareToken, recordCareView, recordRecipientView } from "@/lib/care/link";
import { resolveSender, senderOptions, type SenderOption } from "@/lib/sms/senders";
import { insertInvitation, koreanMonthDay } from "@/lib/patient-invite";
import { deliverCare, resolveTargets } from "@/lib/care/deliver";
import { pickCount, type ConsentMethod, type DeliveryResult, type RecipientPicks } from "@/lib/care/recipients";

type Fail = { ok: false; message: string };

async function requireStaff(): Promise<{ ok: true; institutionId: string; userId: string } | Fail> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "로그인이 필요합니다." };
  const institutionId = await getMyInstitutionId();
  if (!institutionId) return { ok: false, message: "기관 정보를 찾을 수 없습니다." };
  return { ok: true, institutionId, userId: user.id };
}

const digitsOf = (s: string) => (s || "").replace(/\D/g, "");

// ── ① 숫자패드 환자 찾기 ────────────────────────────────────────────

export type CarePatientHit = { id: string; maskedName: string; maskedPhone: string; name: string };

/** 뒤 4자리(또는 11자리 전체)로 이 병원 환자 찾기 — 가린 이름·번호로 돌려준다 */
export async function findCarePatients(input: string): Promise<{ ok: true; hits: CarePatientHit[] } | Fail> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const d = digitsOf(input);
  if (d.length < 4) return { ok: true, hits: [] };
  const last4 = d.slice(-4);
  const supabase = await createServerSupabaseClient();
  let rows: { id: number; name: string; phone: string | null }[] = [];
  const first = await supabase
    .from("patient")
    .select("id, name, phone")
    .eq("institution_id", auth.institutionId)
    .eq("phone_last4", last4)
    .order("created_at", { ascending: false })
    .limit(30);
  if (first.error) {
    // SQL 실행 전 — 번호 끝 글자 비교
    const fb = await supabase
      .from("patient")
      .select("id, name, phone")
      .eq("institution_id", auth.institutionId)
      .ilike("phone", `%${last4}`)
      .order("created_at", { ascending: false })
      .limit(30);
    rows = (fb.data ?? []) as typeof rows;
  } else rows = (first.data ?? []) as typeof rows;
  const full = d.length >= 10;
  const hits = rows
    .filter((r) => digitsOf(r.phone ?? "").endsWith(last4) && (!full || digitsOf(r.phone ?? "") === d))
    .slice(0, 8)
    .map((r) => ({ id: String(r.id), name: r.name, maskedName: maskMiddle(r.name), maskedPhone: maskPhone(r.phone) }));
  return { ok: true, hits };
}

/** 처음 오신 분 — 번호(+ 환자가 직접 넣은 이름)로 등록. 이름이 없으면 "고객님(1431)" */
export async function createCarePatient(input: { phone: string; name?: string }): Promise<{ ok: true; patient: CarePatientHit } | Fail> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const d = digitsOf(input.phone);
  if (!/^01[016789]\d{7,8}$/.test(d)) return { ok: false, message: "휴대폰 번호 11자리를 확인해 주세요." };
  const exist = await findCarePatients(d);
  if (exist.ok && exist.hits.length > 0) {
    const hit = exist.hits[0];
    const given = (input.name ?? "").trim().slice(0, 20);
    // 전에 이름 없이 등록된 분이 이번에 이름을 넣었으면 그 이름으로
    if (given && isPlaceholderName(hit.name)) {
      const supabase = await createServerSupabaseClient();
      await supabase.from("patient").update({ name: given }).eq("id", hit.id).eq("institution_id", auth.institutionId);
      return { ok: true, patient: { ...hit, name: given, maskedName: maskMiddle(given) } };
    }
    return { ok: true, patient: hit };
  }
  const name = (input.name ?? "").trim().slice(0, 20) || `고객님(${d.slice(-4)})`;
  const phone = `${d.slice(0, 3)}-${d.slice(3, d.length - 4)}-${d.slice(-4)}`;
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("patient")
    .insert({ institution_id: auth.institutionId, name, phone })
    .select("id, name, phone")
    .single();
  if (error || !data) return { ok: false, message: "환자 등록에 실패했어요." };
  return {
    ok: true,
    patient: { id: String(data.id), name: data.name as string, maskedName: maskMiddle(data.name as string), maskedPhone: maskPhone(data.phone as string) },
  };
}

/** 이름 고치기(환자가 나중에 알려 준 이름 등) */
export async function renameCarePatient(patientId: string, name: string): Promise<{ ok: true } | Fail> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const n = name.trim().slice(0, 20);
  if (!n) return { ok: false, message: "이름을 넣어 주세요." };
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.from("patient").update({ name: n }).eq("id", patientId).eq("institution_id", auth.institutionId);
  return error ? { ok: false, message: error.message } : { ok: true };
}

/** 기록을 환자에게 연결(이미 연결된 기록이면 그대로) */
export async function linkCareRecord(consultationId: string, patientId: string): Promise<{ ok: true } | Fail> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const supabase = await createServerSupabaseClient();
  const { data: c } = await supabase
    .from("consultation")
    .select("id, patient_id")
    .eq("id", consultationId)
    .eq("institution_id", auth.institutionId)
    .maybeSingle();
  if (!c) return { ok: false, message: "상담 기록을 찾을 수 없어요." };
  if (c.patient_id && String(c.patient_id) === patientId) return { ok: true };
  if (c.patient_id) return { ok: false, message: "이미 다른 환자에게 연결된 기록이에요." };
  const { linkChairRecordToPatient } = await import("@/app/actions/chairs");
  const r = await linkChairRecordToPatient({ consultationId, patientId: Number(patientId) });
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}

// ── ② 미리보기 준비 ─────────────────────────────────────────────────

export type CareContext = {
  consultationId: string;
  consultedAt: string;
  careName: string;
  institutionName: string;
  parts: CareParts;
  toggles: CareToggles;
  prescriptions: string[];
  patient: { id: string; name: string; maskedName: string; maskedPhone: string; hasPhone: boolean } | null;
  consentDone: boolean;
  contactPhone: string;
  senders: SenderOption[];
  defaultSender: string;
  alreadySent: boolean;
};

export async function getCareContext(consultationId: string): Promise<{ ok: true; ctx: CareContext } | Fail> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const supabase = await createServerSupabaseClient();
  const { data: c } = await supabase
    .from("consultation")
    .select("id, content, prescriptions, patient_id, created_at, sms_sent_at")
    .eq("id", consultationId)
    .eq("institution_id", auth.institutionId)
    .maybeSingle();
  if (!c) return { ok: false, message: "상담 기록을 찾을 수 없어요." };

  const admin = createAdminSupabaseClient();
  const [{ data: inst }, senders] = await Promise.all([
    admin.from("institutions").select("name, consult_settings").eq("id", auth.institutionId).maybeSingle(),
    senderOptions(admin, auth.institutionId),
  ]);
  const settings = parseConsultSettings(inst?.consult_settings);
  const institutionName = (inst?.name as string) ?? "병원";

  let patient: CareContext["patient"] = null;
  let consentDone = false;
  if (c.patient_id) {
    const { data: p } = await supabase.from("patient").select("id, name, phone").eq("id", c.patient_id).maybeSingle();
    if (p) {
      const d = digitsOf(p.phone ?? "");
      patient = {
        id: String(p.id),
        name: p.name as string,
        maskedName: maskMiddle(p.name as string),
        maskedPhone: maskPhone(p.phone as string),
        hasPhone: /^01\d{9}$/.test(d),
      };
      const { data: consent } = await admin
        .from("patient_invitations")
        .select("id")
        .eq("patient_id", p.id)
        .eq("consent_given", true)
        .limit(1);
      consentDone = (consent ?? []).length > 0;
    }
  }
  const parts = parseCareParts((c.content as string) ?? "");
  return {
    ok: true,
    ctx: {
      consultationId: String(c.id),
      consultedAt: c.created_at as string,
      careName: careNameFor(institutionName, settings.care_name),
      institutionName,
      parts,
      toggles: { ...defaultToggles(parts), contact: settings.include_contact && !!settings.contact_phone },
      prescriptions: ((c.prescriptions as string[] | null) ?? []).filter(Boolean),
      patient,
      consentDone,
      contactPhone: settings.contact_phone,
      senders: senders.options,
      defaultSender: senders.defaultKey,
      alreadySent: !!c.sms_sent_at,
    },
  };
}

// ── ③ 보내기 ────────────────────────────────────────────────────────

export async function sendCare(params: {
  consultationId: string;
  toggles: CareToggles;
  senderKey?: string | null;
  consent: boolean;
  consentMethod?: ConsentMethod;
  /** 쉬운 말로 다듬은 직원 메모(켰을 때만) */
  memo?: string[];
  /** spec 046 — 받는 사람(없으면 환자 본인만) */
  recipients?: RecipientPicks;
}): Promise<{ ok: true; shareId: string; link: string | null; results: DeliveryResult[] } | (Fail & { needConsent?: boolean; needSender?: boolean })> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const r = await getCareContext(params.consultationId);
  if (!r.ok) return r;
  const ctx = r.ctx;
  if (!ctx.patient) return { ok: false, message: "먼저 환자를 연결해 주세요." };
  const picks: RecipientPicks = params.recipients ?? { self: true, family: [], staff: [], contacts: [] };
  if (pickCount(picks) === 0) return { ok: false, message: "받는 사람을 한 명 이상 골라 주세요." };
  if (picks.self && !ctx.patient.hasPhone) return { ok: false, message: "환자 휴대폰 번호(010)가 없어요. 환자 본인을 빼고 보호자에게 보내 주세요." };
  if (picks.self && !ctx.consentDone && !params.consent) {
    return { ok: false, message: "처음 보내는 환자예요 — 받기 동의를 확인해 주세요.", needConsent: true };
  }

  const memo = params.memo?.map((l) => String(l).replace(/<[^>]*>/g, "").trim().slice(0, 500)).filter(Boolean).slice(0, 60);
  const doc: CareDoc = buildCareDoc({
    parts: memo ? { ...ctx.parts, memo } : ctx.parts,
    toggles: params.toggles,
    careName: ctx.careName,
    institutionName: ctx.institutionName,
    prescriptions: ctx.prescriptions,
    contactPhone: ctx.contactPhone,
  });
  if (isCareEmpty(doc)) return { ok: false, message: "보낼 내용이 비어 있어요 — 하나 이상 켜 주세요." };
  if (hasCareLeak(doc)) return { ok: false, message: "휴대폰·주민번호처럼 보이는 글이 있어요. 직원 메모를 끄거나 그 글을 지운 뒤 보내 주세요." };

  const admin = createAdminSupabaseClient();
  const sender = await resolveSender(admin, auth.institutionId, params.senderKey);
  if (!sender.ok) return { ok: false, message: sender.message, needSender: true };

  const { data: p } = await admin.from("patient").select("phone").eq("id", ctx.patient.id).maybeSingle();
  const phone = digitsOf(p?.phone ?? "");
  const resolved = await resolveTargets({ admin, institutionId: auth.institutionId, userId: auth.userId, patient: { id: ctx.patient.id, name: ctx.patient.name, phone }, picks });
  if (!resolved.ok) return resolved;
  if (resolved.targets.length === 0) {
    return { ok: false, message: `보낼 수 있는 사람이 없어요${resolved.skipped.length ? ` — ${resolved.skipped.map((x) => `${x.label}: ${x.error}`).join(", ")}` : ""}.` };
  }

  const { author_name } = await getMyAuthorInfo().catch(() => ({ author_name: null }));
  const now = new Date().toISOString();
  const token = picks.self ? newCareToken() : null;

  const base = {
    institution_id: auth.institutionId,
    patient_id: ctx.patient.id,
    consultation_id: ctx.consultationId,
    title: ctx.careName,
    content: careToHtml(doc),
    prescriptions: doc.prescriptions,
    created_by: auth.userId,
    author_name,
    sent_at: now,
  };
  const { data: share, error } = await admin
    .from("patient_shares")
    .insert({ ...base, kind: "care", care: doc, share_token: token, link_expires_at: token ? careLinkExpiry() : null, sender_phone: sender.phone })
    .select("id")
    .single();
  if (error || !share) {
    const sqlMissing = error?.code === "42703" || /column/i.test(error?.message ?? "");
    return { ok: false, message: sqlMissing ? "새 기능 SQL을 먼저 실행해 주세요(spec 045)." : `저장 실패: ${error?.message ?? "원인 미상"}` };
  }

  // 본인에게 보낼 때만 — 동의 기록 + 포털 연결용 초대(로그인하면 '받은 케어'에 모인다)
  let invId: string | null = null;
  if (picks.self) {
    const inv = await insertInvitation(admin, {
      institution_id: auth.institutionId,
      patient_id: ctx.patient.id,
      phone,
      consent_given: ctx.consentDone || params.consent,
      invited_by: auth.userId,
      share_id: share.id,
    });
    if (inv.ok) {
      invId = inv.id;
      if (params.consent && params.consentMethod) await admin.from("patient_invitations").update({ consent_method: params.consentMethod }).eq("id", inv.id);
    }
  }

  const results = await deliverCare(
    {
      admin,
      institutionId: auth.institutionId,
      userId: auth.userId,
      shareId: share.id as string,
      patient: { id: ctx.patient.id, name: ctx.patient.name, phone },
      selfToken: token,
      careName: ctx.careName,
      institutionName: ctx.institutionName,
      when: koreanMonthDay(ctx.consultedAt),
      contactPhone: doc.contactPhone,
      from: sender.from,
      picks,
    },
    resolved.targets,
  );
  const all = [...results, ...resolved.skipped];
  if (!results.some((x) => x.ok)) {
    if (invId) await admin.from("patient_invitations").delete().eq("id", invId);
    await admin.from("patient_shares").delete().eq("id", share.id);
    return { ok: false, message: results.find((x) => x.error)?.error ?? "보내지 못했어요." };
  }
  const selfOk = results.some((x) => x.kind === "patient" && x.ok);
  if (picks.self && !selfOk) {
    // 본인 문자만 실패 — 본인 링크는 꺼 두고(받지 못한 링크) 나머지는 그대로
    await admin.from("patient_shares").update({ share_token: null }).eq("id", share.id);
    if (invId) await admin.from("patient_invitations").delete().eq("id", invId);
  }

  // 가입·알림 허용한 환자에게는 푸시도(비차단)
  if (selfOk) {
    void (async () => {
      const { sendPushToPatient } = await import("@/app/actions/patient-portal");
      const { data: links } = await admin.from("patient_account_links").select("patient_account_id").eq("patient_id", ctx.patient!.id);
      for (const l of links ?? []) {
        await sendPushToPatient(l.patient_account_id as string, {
          title: `${ctx.careName}가 도착했어요`,
          body: `${ctx.institutionName}에서 보낸 오늘의 케어`,
          url: `/portal/s/${share.id}`,
        }).catch(() => {});
      }
    })().catch(() => {});
  }

  const supabase = await createServerSupabaseClient();
  await supabase.from("consultation").update({ sms_sent_at: now }).eq("id", ctx.consultationId);
  revalidatePath("/");
  revalidatePath(`/patients/${ctx.patient.id}`);
  return { ok: true, shareId: share.id as string, link: selfOk && token ? careLinkUrl(token) : null, results: all };
}

// ── ④ 안 보낸 케어 ──────────────────────────────────────────────────

export type UnsentCare = {
  id: string;
  createdAt: string;
  chairName: string | null;
  patientId: string | null;
  patientName: string | null;
  maskedName: string | null;
  images: number;
  videos: number;
  stories: number;
  author: string | null;
};

const CARE_FILTER = 'content.ilike."%<img%",content.ilike."%[케어%",content.ilike."%[주의사항%",content.ilike."%(영상)%"';

export async function listUnsentCare(days = 7): Promise<{ ok: true; items: UnsentCare[]; sentToday: number; openedToday: number } | (Fail & { sqlMissing?: boolean })> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const supabase = await createServerSupabaseClient();
  const since = new Date(Date.now() - Math.min(30, Math.max(1, days)) * 86400_000).toISOString();
  const { data, error } = await supabase
    .from("consultation")
    .select("id, created_at, content, patient_id, author_name, chairs(name), patient(name)")
    .eq("institution_id", auth.institutionId)
    .gte("created_at", since)
    .is("sms_sent_at", null)
    .is("care_skipped_at", null)
    .or(CARE_FILTER)
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) return { ok: false, message: "안 보낸 케어를 불러오지 못했어요.", sqlMissing: /care_skipped_at/.test(error.message) };
  const items: UnsentCare[] = (data ?? []).map((r) => {
    const parts = parseCareParts((r.content as string) ?? "");
    const pat = r.patient as unknown as { name?: string } | null;
    const chair = r.chairs as unknown as { name?: string } | null;
    return {
      id: String(r.id),
      createdAt: r.created_at as string,
      chairName: chair?.name ?? null,
      patientId: r.patient_id ? String(r.patient_id) : null,
      patientName: pat?.name ?? null,
      maskedName: pat?.name ? maskMiddle(pat.name) : null,
      images: parts.images.length,
      videos: parts.videos.length,
      stories: parts.stories.length,
      author: (r.author_name as string | null) ?? null,
    };
  });
  // 오늘 보낸 케어 · 열어 본 수(한국 날짜 기준)
  const kstDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const todayStart = new Date(`${kstDate}T00:00:00+09:00`).toISOString();
  const admin = createAdminSupabaseClient();
  const { data: sent } = await admin
    .from("patient_shares")
    .select("first_viewed_at")
    .eq("institution_id", auth.institutionId)
    .gte("sent_at", todayStart);
  return {
    ok: true,
    items,
    sentToday: (sent ?? []).length,
    openedToday: (sent ?? []).filter((s) => s.first_viewed_at).length,
  };
}

export async function countUnsentCare(): Promise<number> {
  const auth = await requireStaff();
  if (!auth.ok) return 0;
  const supabase = await createServerSupabaseClient();
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { count, error } = await supabase
    .from("consultation")
    .select("id", { count: "exact", head: true })
    .eq("institution_id", auth.institutionId)
    .gte("created_at", since)
    .is("sms_sent_at", null)
    .is("care_skipped_at", null)
    .or(CARE_FILTER);
  return error ? 0 : (count ?? 0);
}

/** 보드 푸터용 — 케어 이름 + 안 보낸 케어 수(가벼운 1회 조회) */
export async function getCareBoardInfo(): Promise<{ careName: string; unsent: number }> {
  const auth = await requireStaff();
  if (!auth.ok) return { careName: "케어", unsent: 0 };
  const admin = createAdminSupabaseClient();
  const [{ data: inst }, unsent] = await Promise.all([
    admin.from("institutions").select("name, consult_settings").eq("id", auth.institutionId).maybeSingle(),
    countUnsentCare(),
  ]);
  const settings = parseConsultSettings(inst?.consult_settings);
  return { careName: careNameFor((inst?.name as string) ?? "병원", settings.care_name), unsent };
}

export async function skipCare(consultationId: string, undo = false): Promise<{ ok: true } | Fail> {
  const auth = await requireStaff();
  if (!auth.ok) return auth;
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase
    .from("consultation")
    .update({ care_skipped_at: undo ? null : new Date().toISOString() })
    .eq("id", consultationId)
    .eq("institution_id", auth.institutionId);
  if (error) return { ok: false, message: /care_skipped_at/.test(error.message) ? "새 기능 SQL을 먼저 실행해 주세요(spec 045)." : error.message };
  revalidatePath("/");
  return { ok: true };
}

// ── ⑤ 케어 링크(공개) ────────────────────────────────────────────────

export type PublicCare = {
  id: string;
  doc: CareDoc;
  patientName: string; // 링크로 볼 땐 가린 이름, 본인 로그인이면 전체
  sentAt: string;
  owner: boolean; // 로그인한 본인(링크 끄기 가능)
  linkOn: boolean;
  isCare: boolean; // spec 045로 보낸 케어(아니면 예전 '상담 안내')
  token: string | null;
  /** spec 046 — 누구의 링크로 열었나(가족·외부 = 환자 요청으로 받은 사람) */
  via: "patient" | "family" | "contact";
  /** spec 047 ④ — 이름 없이 등록한 분이 본인 링크로 열었을 때 성함 남기기 칸(이미 남겼으면 false) */
  askName: boolean;
};

async function myPatientIds(): Promise<string[]> {
  const session = await getPatientSession();
  if (!session) return [];
  const admin = createAdminSupabaseClient();
  const { data } = await admin.from("patient_account_links").select("patient_id").eq("patient_account_id", session.patientAccountId);
  return (data ?? []).map((l) => String(l.patient_id));
}

function fallbackDoc(row: Record<string, unknown>, institutionName: string): CareDoc {
  const parts = parseCareParts((row.content as string) ?? "");
  return buildCareDoc({
    parts,
    toggles: { ...defaultToggles(parts), memo: true },
    careName: careNameFor(institutionName),
    institutionName,
    prescriptions: ((row.prescriptions as string[] | null) ?? []).filter(Boolean),
    contactPhone: "",
  });
}

const SHARE_COLS = "id, institution_id, patient_id, care, content, prescriptions, sent_at, created_at, share_token, link_expires_at";

async function toPublic(row: Record<string, unknown>, owner: boolean): Promise<PublicCare> {
  const admin = createAdminSupabaseClient();
  const [{ data: inst }, { data: pat }] = await Promise.all([
    admin.from("institutions").select("name").eq("id", row.institution_id as string).maybeSingle(),
    admin.from("patient").select("*").eq("id", row.patient_id as number).maybeSingle(),
  ]);
  const instName = (inst?.name as string) ?? "병원";
  const doc = (row.care as CareDoc | null)?.v === 1 ? (row.care as CareDoc) : fallbackDoc(row, instName);
  const name = (pat?.name as string) ?? "";
  return {
    id: row.id as string,
    doc,
    patientName: realName(name) ? (owner ? name : maskMiddle(name)) : "", // 이름 없이 등록 = 이름 빼고
    sentAt: ((row.sent_at as string) ?? (row.created_at as string)) || new Date().toISOString(),
    owner,
    linkOn: !!row.share_token,
    isCare: (row.care as CareDoc | null)?.v === 1,
    token: owner ? ((row.share_token as string | null) ?? null) : null,
    via: "patient",
    // name_suggested 칼럼이 없으면(SQL 전) 칸을 띄우지 않음 — 남겨도 저장할 곳이 없으므로
    askName: isPlaceholderName(name) && !!pat && "name_suggested" in pat && !(pat as Record<string, unknown>).name_suggested,
  };
}

/**
 * spec 047 ④ — 이름 없이 등록한 분이 케어 링크에서 성함을 남김. 바로 바꾸지 않고 "제안"으로만 둔다
 *   (확인되지 않은 입력 — 직원이 [맞아요]를 눌러야 이름이 바뀜). 본인 링크(patient_shares.share_token)로만.
 */
export async function suggestCareName(token: string, name: string): Promise<{ ok: true } | Fail> {
  if (!isCareToken(token)) return { ok: false, message: "열 수 없는 링크예요." };
  const n = name.trim().replace(/\s+/g, " ").replace(/[<>]/g, "").slice(0, 20);
  if (n.length < 2) return { ok: false, message: "성함을 두 글자 이상 적어 주세요." };
  const admin = createAdminSupabaseClient();
  const { data: share } = await admin.from("patient_shares").select("patient_id, link_expires_at").eq("share_token", token).maybeSingle();
  if (!share) return { ok: false, message: "열 수 없는 링크예요." };
  if (share.link_expires_at && new Date(share.link_expires_at as string).getTime() < Date.now()) return { ok: false, message: "링크 기한이 지났어요." };
  const { data: p } = await admin.from("patient").select("*").eq("id", share.patient_id as number).maybeSingle();
  if (!p || !isPlaceholderName(p.name as string)) return { ok: true }; // 이미 이름이 있으면 조용히 끝
  if ((p as Record<string, unknown>).name_suggested) return { ok: true };
  const { error } = await admin.from("patient").update({ name_suggested: n, name_suggested_at: new Date().toISOString() }).eq("id", p.id as number);
  return error ? { ok: false, message: "지금은 남길 수 없어요. 병원에 알려 주세요." } : { ok: true };
}

/** 링크로 열기 — 로그인 없이. 기한이 지났으면 expired(로그인하면 계속 볼 수 있음) */
export async function openCareByToken(
  token: string,
): Promise<{ ok: true; care: PublicCare } | { ok: false; reason: "notfound" | "expired" | "expired_shared" }> {
  if (!isCareToken(token)) return { ok: false, reason: "notfound" };
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.from("patient_shares").select(SHARE_COLS).eq("share_token", token).maybeSingle();
  if (!error && !data) return openRecipientToken(token);
  if (error || !data || !data.sent_at) return { ok: false, reason: "notfound" };
  const mine = (await myPatientIds()).includes(String(data.patient_id));
  const expired = data.link_expires_at && new Date(data.link_expires_at as string).getTime() < Date.now();
  if (expired && !mine) return { ok: false, reason: "expired" };

  const h = await headers();
  const ua = h.get("user-agent");
  if (!isBotUa(ua)) {
    const jar = await cookies();
    let dev = jar.get("cl_dev")?.value;
    if (!dev) {
      dev = randomBytes(12).toString("base64url");
      try {
        jar.set("cl_dev", dev, { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 24 * 365, path: "/c" });
      } catch {
        /* 서버 컴포넌트에서는 쿠키를 못 쓴다 — ip+ua로 */
      }
    }
    const key = dev ?? `${h.get("x-forwarded-for") ?? ""}|${ua ?? ""}`;
    await recordCareView(data.id as string, key);
  }
  return { ok: true, care: await toPublic(data, mine) };
}

/** spec 046 — 가족·외부 연락처가 받은 자기 링크(기한 뒤 로그인 이어 보기 없음 → 병원에 다시 요청) */
async function openRecipientToken(token: string): Promise<{ ok: true; care: PublicCare } | { ok: false; reason: "notfound" | "expired_shared" }> {
  const admin = createAdminSupabaseClient();
  const { data: rc, error } = await admin.from("care_recipients").select("id, share_id, kind, link_expires_at").eq("token", token).maybeSingle();
  if (error || !rc) return { ok: false, reason: "notfound" };
  if (rc.link_expires_at && new Date(rc.link_expires_at as string).getTime() < Date.now()) return { ok: false, reason: "expired_shared" };
  const { data } = await admin.from("patient_shares").select(SHARE_COLS).eq("id", rc.share_id as string).maybeSingle();
  if (!data || !data.sent_at) return { ok: false, reason: "notfound" };
  const h = await headers();
  const ua = h.get("user-agent");
  if (!isBotUa(ua)) {
    const jar = await cookies();
    const key = jar.get("cl_dev")?.value ?? `${h.get("x-forwarded-for") ?? ""}|${ua ?? ""}`;
    await recordRecipientView(rc.id as string, key);
  }
  const care = await toPublic(data, false);
  return { ok: true, care: { ...care, linkOn: true, via: rc.kind === "contact" ? "contact" : "family", askName: false } };
}

/** 포털(로그인)에서 한 건 */
export async function openMyCare(id: string): Promise<{ ok: true; care: PublicCare } | { ok: false; login?: boolean }> {
  const ids = await myPatientIds();
  if (ids.length === 0) return { ok: false, login: true };
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false };
  const admin = createAdminSupabaseClient();
  const { data } = await admin.from("patient_shares").select(SHARE_COLS).eq("id", id).maybeSingle();
  if (!data || !ids.includes(String(data.patient_id))) return { ok: false };
  return { ok: true, care: await toPublic(data, true) };
}

/** 링크 켜기·끄기·새로 만들기 — 본인(로그인 환자) 또는 그 병원 직원 */
export async function setCareLink(
  shareId: string,
  action: "on" | "off" | "regen",
): Promise<{ ok: true; link: string | null } | Fail> {
  if (!/^[0-9a-f-]{36}$/.test(shareId)) return { ok: false, message: "찾을 수 없어요." };
  const admin = createAdminSupabaseClient();
  const { data } = await admin.from("patient_shares").select("id, institution_id, patient_id, share_token").eq("id", shareId).maybeSingle();
  if (!data) return { ok: false, message: "찾을 수 없어요." };
  const mine = (await myPatientIds()).includes(String(data.patient_id));
  let staff = false;
  if (!mine) {
    const inst = await getMyInstitutionId().catch(() => null);
    staff = !!inst && inst === data.institution_id;
  }
  if (!mine && !staff) return { ok: false, message: "권한이 없어요." };
  const patch: Record<string, unknown> = {};
  if (action === "off") patch.share_token = null;
  else if (action === "regen" || !data.share_token) {
    patch.share_token = newCareToken();
    patch.link_expires_at = careLinkExpiry();
  } else patch.link_expires_at = careLinkExpiry();
  const { error } = await admin.from("patient_shares").update(patch).eq("id", shareId);
  if (error) return { ok: false, message: error.message };
  const token = action === "off" ? null : ((patch.share_token as string | undefined) ?? (data.share_token as string));
  return { ok: true, link: token ? careLinkUrl(token) : null };
}

/** 이 환자에게 받기 동의를 받은 적 있는가(환자분이 직접 모드에서 동의 단계를 건너뛸지) */
export async function careConsentDone(patientId: string): Promise<boolean> {
  const auth = await requireStaff();
  if (!auth.ok) return false;
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("patient_invitations")
    .select("id")
    .eq("patient_id", patientId)
    .eq("institution_id", auth.institutionId)
    .eq("consent_given", true)
    .limit(1);
  return (data ?? []).length > 0;
}
