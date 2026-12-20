"use server";

// spec 046 — 케어 받는 사람: 가족·보호자(환자에게 딸림) · 직원 · 외부 연락처 · 받는 사람 명단 · 보낸 뒤 더하기 · 사람별 링크 끄기.
//   번호는 화면에 뒷자리 4개만 · 원 번호는 서버 안에서만. 명단·외부 연락처 고치기/지우기 = 대표·관리자.
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyInstitutionId } from "@/lib/auth/institution";
import { parseConsultSettings, careNameFor } from "@/lib/consult-settings";
import { careLinkExpiry, careLinkUrl, newCareToken } from "@/lib/care/link";
import { maskMiddle, maskPhone } from "@/lib/care/mask";
import { deliverCare, resolveTargets } from "@/lib/care/deliver";
import { koreanMonthDay } from "@/lib/patient-invite";
import { resolveSender, senderOptions } from "@/lib/sms/senders";
import {
  pickCount,
  relationLabel as rel,
  type CareContactView,
  type ConsentMethod,
  type DeliveryResult,
  type PatientContactView,
  type RecipientListView,
  type RecipientOptions,
  type RecipientPicks,
  type Relation,
  type SentCareView,
  type StaffView,
} from "@/lib/care/recipients";

type Fail = { ok: false; message: string };
const SQL_MSG = "새 기능 SQL을 먼저 실행해 주세요(spec 046).";
const UUID = /^[0-9a-f-]{36}$/;
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const isMobile = (d: string) => /^01\d{8,9}$/.test(d);
const RELS: Relation[] = ["guardian", "spouse", "child", "parent", "sibling", "other"];
const METHODS: ConsentMethod[] = ["self_kiosk", "staff", "guardian"];

async function staffGate(): Promise<{ ok: true; institutionId: string; userId: string; role: string } | Fail> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "로그인이 필요합니다." };
  const institutionId = await getMyInstitutionId();
  if (!institutionId) return { ok: false, message: "기관 정보를 찾을 수 없습니다." };
  const { data: m } = await supabase
    .from("institution_members")
    .select("role")
    .eq("user_id", user.id)
    .eq("institution_id", institutionId)
    .eq("is_active", true)
    .maybeSingle();
  if (!m) return { ok: false, message: "이 기관 직원만 할 수 있어요." };
  return { ok: true, institutionId, userId: user.id, role: m.role as string };
}
async function manageGate() {
  const g = await staffGate();
  if (!g.ok) return g;
  if (g.role !== "owner" && g.role !== "admin") return { ok: false as const, message: "명단은 기관 대표·관리자가 만들고 고칠 수 있어요." };
  return g;
}

const toPatientContact = (r: Record<string, unknown>): PatientContactView => ({
  id: r.id as string,
  name: (r.name as string) ?? "",
  relation: (r.relation as Relation) ?? "other",
  maskedPhone: maskPhone(r.phone as string),
  always: !!r.always,
  active: r.active !== false,
  consentAt: (r.consent_at as string | null) ?? null,
  consentMethod: (r.consent_method as ConsentMethod | null) ?? null,
});
const toCareContact = (r: Record<string, unknown>): CareContactView => ({
  id: r.id as string,
  name: (r.name as string) ?? "",
  memo: (r.memo as string) ?? "",
  maskedPhone: maskPhone(r.phone as string),
  optedOut: !!r.opted_out,
});

async function staffOf(institutionId: string): Promise<StaffView[]> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("institution_members")
    .select("user_id, display_name, joined_at")
    .eq("institution_id", institutionId)
    .eq("is_active", true)
    .order("joined_at", { ascending: true });
  const rows = data ?? [];
  const missing = rows.filter((r) => !r.display_name);
  const emails = new Map<string, string>();
  // 이름(display_name)이 없는 직원만 이메일 앞부분으로(보통 몇 명뿐)
  await Promise.all(
    missing.slice(0, 30).map(async (m) => {
      const { data: u } = await admin.auth.admin.getUserById(m.user_id as string);
      emails.set(m.user_id as string, u?.user?.email ?? "");
    }),
  );
  return rows.map((r) => ({
    userId: r.user_id as string,
    name: (r.display_name as string) || (emails.get(r.user_id as string) ?? "").split("@")[0] || "직원",
  }));
}

async function listsOf(institutionId: string, staff: StaffView[]): Promise<{ ok: boolean; lists: RecipientListView[]; contacts: CareContactView[] }> {
  const admin = createAdminSupabaseClient();
  const [{ data: lists, error }, { data: contacts }] = await Promise.all([
    admin.from("care_recipient_lists").select("id, name, description, always, display_order, used_at").eq("institution_id", institutionId).order("display_order").order("created_at"),
    admin.from("care_contacts").select("id, name, phone, memo, opted_out").eq("institution_id", institutionId).order("name"),
  ]);
  if (error) return { ok: false, lists: [], contacts: [] };
  const ids = (lists ?? []).map((l) => l.id as string);
  const { data: members } = ids.length
    ? await admin.from("care_recipient_list_members").select("list_id, member_type, user_id, contact_id").in("list_id", ids)
    : { data: [] as Record<string, unknown>[] };
  const cv = (contacts ?? []).map(toCareContact);
  const byStaff = new Map(staff.map((s) => [s.userId, s]));
  const byContact = new Map(cv.map((c) => [c.id, c]));
  return {
    ok: true,
    contacts: cv,
    lists: (lists ?? []).map((l) => {
      const ms = (members ?? []).filter((m) => m.list_id === l.id);
      return {
        id: l.id as string,
        name: l.name as string,
        description: (l.description as string) ?? "",
        always: !!l.always,
        usedAt: (l.used_at as string | null) ?? null,
        staff: ms.map((m) => byStaff.get(m.user_id as string)).filter((x): x is StaffView => !!x),
        contacts: ms.map((m) => byContact.get(m.contact_id as string)).filter((x): x is CareContactView => !!x),
      };
    }),
  };
}

/** 보내기 화면 — 이 환자의 가족·보호자 · 직원 · 명단 · 외부 연락처 */
export async function getRecipientOptions(patientId: string | null): Promise<{ ok: true; options: RecipientOptions } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  let family: PatientContactView[] = [];
  let ready = true;
  if (patientId) {
    const { data, error } = await admin
      .from("patient_contacts")
      .select("id, name, phone, relation, always, active, consent_at, consent_method")
      .eq("institution_id", g.institutionId)
      .eq("patient_id", patientId)
      .eq("active", true)
      .order("created_at");
    if (error) ready = false;
    family = (data ?? []).map(toPatientContact);
  }
  const staff = await staffOf(g.institutionId);
  const l = await listsOf(g.institutionId, staff);
  return {
    ok: true,
    options: { family, staff, lists: l.lists, contacts: l.contacts, canManage: g.role === "owner" || g.role === "admin", tableReady: ready && l.ok },
  };
}

// ── 가족·보호자(환자에게 딸린 연락처) ───────────────────────────────

/** 번호가 누구인지 — 이 환자 가족 · 외부 연락처 · 다른 환자(경고) · 새 번호 */
export async function classifyNumber(
  phone: string,
  patientId: string | null,
): Promise<
  | { ok: true; type: "self" | "new" }
  | { ok: true; type: "family"; contact: PatientContactView }
  | { ok: true; type: "contact"; contact: CareContactView }
  | { ok: true; type: "otherPatient"; maskedName: string }
  | Fail
> {
  const g = await staffGate();
  if (!g.ok) return g;
  const d = digits(phone);
  if (!isMobile(d)) return { ok: false, message: "휴대폰 번호(010)를 끝까지 눌러 주세요." };
  const admin = createAdminSupabaseClient();
  if (patientId) {
    const { data: me } = await admin.from("patient").select("phone").eq("id", patientId).maybeSingle();
    if (digits(me?.phone as string) === d) return { ok: true, type: "self" };
    const { data: fam } = await admin
      .from("patient_contacts")
      .select("id, name, phone, relation, always, active, consent_at, consent_method")
      .eq("patient_id", patientId)
      .eq("phone", d)
      .maybeSingle();
    if (fam) return { ok: true, type: "family", contact: toPatientContact(fam) };
  }
  const { data: ct } = await admin.from("care_contacts").select("id, name, phone, memo, opted_out").eq("institution_id", g.institutionId).eq("phone", d).maybeSingle();
  if (ct) return { ok: true, type: "contact", contact: toCareContact(ct) };
  // 다른 환자 번호(형식이 섞여 있어 뒤 4자리로 좁힌 뒤 숫자 비교)
  const { data: hits } = await admin
    .from("patient")
    .select("id, name, phone")
    .eq("institution_id", g.institutionId)
    .eq("phone_last4", d.slice(-4))
    .limit(30);
  const other = (hits ?? []).find((p) => digits(p.phone as string) === d && String(p.id) !== patientId);
  if (other) return { ok: true, type: "otherPatient", maskedName: maskMiddle(other.name as string) };
  return { ok: true, type: "new" };
}

/** 가족·보호자 추가 — 동의 없이는 저장하지 않는다(제3자 제공) */
export async function addPatientContact(input: {
  patientId: string;
  phone: string;
  relation: Relation;
  name?: string;
  consentMethod: ConsentMethod;
  always?: boolean;
}): Promise<{ ok: true; contact: PatientContactView } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const d = digits(input.phone);
  if (!isMobile(d)) return { ok: false, message: "휴대폰 번호(010)를 끝까지 눌러 주세요." };
  if (!RELS.includes(input.relation)) return { ok: false, message: "관계를 골라 주세요." };
  if (!METHODS.includes(input.consentMethod)) return { ok: false, message: "환자분 동의를 먼저 받아 주세요." };
  const admin = createAdminSupabaseClient();
  const { data: p } = await admin.from("patient").select("id, phone").eq("id", input.patientId).eq("institution_id", g.institutionId).maybeSingle();
  if (!p) return { ok: false, message: "환자를 찾을 수 없어요." };
  if (digits(p.phone as string) === d) return { ok: false, message: "환자 본인 번호예요." };
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("patient_contacts")
    .upsert(
      {
        institution_id: g.institutionId,
        patient_id: input.patientId,
        phone: d,
        relation: input.relation,
        name: (input.name ?? "").trim().slice(0, 20),
        always: !!input.always,
        consent_at: now,
        consent_method: input.consentMethod,
        consent_by: g.userId,
        active: true,
        created_by: g.userId,
        updated_at: now,
      },
      { onConflict: "patient_id,phone" },
    )
    .select("id, name, phone, relation, always, active, consent_at, consent_method")
    .single();
  if (error || !data) return { ok: false, message: /patient_contacts/.test(error?.message ?? "") ? SQL_MSG : `저장 실패: ${error?.message ?? ""}` };
  revalidatePath(`/patients/${input.patientId}`);
  return { ok: true, contact: toPatientContact(data) };
}

/** 환자 페이지 — 연락처 목록(꺼 둔 것 포함) */
export async function listPatientContacts(patientId: string): Promise<{ ok: true; contacts: PatientContactView[] } | (Fail & { sqlMissing?: boolean })> {
  const g = await staffGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("patient_contacts")
    .select("id, name, phone, relation, always, active, consent_at, consent_method")
    .eq("institution_id", g.institutionId)
    .eq("patient_id", patientId)
    .order("active", { ascending: false })
    .order("created_at");
  if (error) return { ok: false, message: SQL_MSG, sqlMissing: true };
  return { ok: true, contacts: (data ?? []).map(toPatientContact) };
}

/** 고치기 — 이름·관계·늘 같이 받기·끄기(= 동의 철회) */
export async function updatePatientContact(
  id: string,
  patch: { name?: string; relation?: Relation; always?: boolean; active?: boolean },
): Promise<{ ok: true; contact: PatientContactView } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  if (!UUID.test(id)) return { ok: false, message: "찾을 수 없어요." };
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) row.name = patch.name.trim().slice(0, 20);
  if (patch.relation && RELS.includes(patch.relation)) row.relation = patch.relation;
  if (patch.always !== undefined) row.always = patch.always;
  if (patch.active !== undefined) {
    row.active = patch.active;
    if (!patch.active) row.always = false;
  }
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("patient_contacts")
    .update(row)
    .eq("id", id)
    .eq("institution_id", g.institutionId)
    .select("id, name, phone, relation, always, active, consent_at, consent_method, patient_id")
    .single();
  if (error || !data) return { ok: false, message: error?.message ?? "찾을 수 없어요." };
  if (patch.active === true && !data.consent_at) return { ok: false, message: "동의 기록이 없는 연락처예요. 다시 추가해 주세요." };
  revalidatePath(`/patients/${data.patient_id}`);
  return { ok: true, contact: toPatientContact(data) };
}

// ── 외부 연락처 ─────────────────────────────────────────────────────

/** 보내기 화면의 [+ 번호로] — 새 외부 연락처(모든 직원). 같은 번호면 그 연락처 그대로 */
export async function addCareContact(input: { phone: string; name?: string; memo?: string }): Promise<{ ok: true; contact: CareContactView } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const d = digits(input.phone);
  if (!isMobile(d)) return { ok: false, message: "휴대폰 번호(010)를 끝까지 눌러 주세요." };
  const admin = createAdminSupabaseClient();
  const { data: had } = await admin.from("care_contacts").select("id, name, phone, memo, opted_out").eq("institution_id", g.institutionId).eq("phone", d).maybeSingle();
  if (had) return { ok: true, contact: toCareContact(had) };
  const { data, error } = await admin
    .from("care_contacts")
    .insert({ institution_id: g.institutionId, phone: d, name: (input.name ?? "").trim().slice(0, 30), memo: (input.memo ?? "").trim().slice(0, 60), created_by: g.userId })
    .select("id, name, phone, memo, opted_out")
    .single();
  if (error || !data) return { ok: false, message: /care_contacts/.test(error?.message ?? "") ? SQL_MSG : `저장 실패: ${error?.message ?? ""}` };
  return { ok: true, contact: toCareContact(data) };
}

/** 설정 — 명단·외부 연락처 한 번에 */
export async function getRecipientSettings(): Promise<{ ok: true; lists: RecipientListView[]; contacts: CareContactView[]; staff: StaffView[] } | (Fail & { sqlMissing?: boolean })> {
  const g = await manageGate();
  if (!g.ok) return g;
  const staff = await staffOf(g.institutionId);
  const l = await listsOf(g.institutionId, staff);
  if (!l.ok) return { ok: false, message: SQL_MSG, sqlMissing: true };
  return { ok: true, lists: l.lists, contacts: l.contacts, staff };
}

export async function saveCareContact(input: { id?: string; phone?: string; name: string; memo: string; optedOut: boolean }): Promise<{ ok: true; contact: CareContactView } | Fail> {
  const g = await manageGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const row: Record<string, unknown> = {
    name: input.name.trim().slice(0, 30),
    memo: input.memo.trim().slice(0, 60),
    opted_out: !!input.optedOut,
    updated_at: new Date().toISOString(),
  };
  if (input.id) {
    if (!UUID.test(input.id)) return { ok: false, message: "찾을 수 없어요." };
    const { data, error } = await admin.from("care_contacts").update(row).eq("id", input.id).eq("institution_id", g.institutionId).select("id, name, phone, memo, opted_out").single();
    if (error || !data) return { ok: false, message: error?.message ?? "찾을 수 없어요." };
    return { ok: true, contact: toCareContact(data) };
  }
  const d = digits(input.phone);
  if (!isMobile(d)) return { ok: false, message: "휴대폰 번호(010)를 넣어 주세요." };
  const { data, error } = await admin
    .from("care_contacts")
    .upsert({ ...row, institution_id: g.institutionId, phone: d, created_by: g.userId }, { onConflict: "institution_id,phone" })
    .select("id, name, phone, memo, opted_out")
    .single();
  if (error || !data) return { ok: false, message: /care_contacts/.test(error?.message ?? "") ? SQL_MSG : `저장 실패: ${error?.message ?? ""}` };
  return { ok: true, contact: toCareContact(data) };
}

export async function deleteCareContact(id: string): Promise<{ ok: true } | Fail> {
  const g = await manageGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { error } = await admin.from("care_contacts").delete().eq("id", id).eq("institution_id", g.institutionId);
  return error ? { ok: false, message: error.message } : { ok: true };
}

// ── 받는 사람 명단 ──────────────────────────────────────────────────

export async function saveRecipientList(input: {
  id?: string;
  name: string;
  description: string;
  always: boolean;
  staff: string[];
  contacts: string[];
}): Promise<{ ok: true; lists: RecipientListView[] } | Fail> {
  const g = await manageGate();
  if (!g.ok) return g;
  const name = input.name.trim().slice(0, 30);
  if (!name) return { ok: false, message: "명단 이름을 넣어 주세요." };
  const staff = [...new Set(input.staff)].filter((x) => UUID.test(x)).slice(0, 20);
  const contacts = [...new Set(input.contacts)].filter((x) => UUID.test(x)).slice(0, 20);
  if (!staff.length && !contacts.length) return { ok: false, message: "명단에 한 명 이상 넣어 주세요." };
  // 늘 같이 받기 = 직원만 있는 명단만(외부 사람은 매번 동의가 필요)
  const always = input.always && contacts.length === 0;
  const admin = createAdminSupabaseClient();
  const row = { name, description: input.description.trim().slice(0, 60), always, updated_at: new Date().toISOString() };
  let id = input.id && UUID.test(input.id) ? input.id : null;
  if (!id) {
    // 같은 이름이면 고치기(EO 명단 패턴)
    const { data: same } = await admin.from("care_recipient_lists").select("id").eq("institution_id", g.institutionId).eq("name", name).maybeSingle();
    id = (same?.id as string | undefined) ?? null;
  }
  if (id) {
    const { error } = await admin.from("care_recipient_lists").update(row).eq("id", id).eq("institution_id", g.institutionId);
    if (error) return { ok: false, message: /duplicate|unique/i.test(error.message) ? "같은 이름의 명단이 있어요." : error.message };
  } else {
    const { count } = await admin.from("care_recipient_lists").select("id", { count: "exact", head: true }).eq("institution_id", g.institutionId);
    const { data, error } = await admin
      .from("care_recipient_lists")
      .insert({ ...row, institution_id: g.institutionId, display_order: count ?? 0, created_by: g.userId })
      .select("id")
      .single();
    if (error || !data) return { ok: false, message: /care_recipient_lists/.test(error?.message ?? "") ? SQL_MSG : `저장 실패: ${error?.message ?? ""}` };
    id = data.id as string;
  }
  await admin.from("care_recipient_list_members").delete().eq("list_id", id);
  const members = [
    ...staff.map((u) => ({ list_id: id, member_type: "staff", user_id: u })),
    ...contacts.map((c) => ({ list_id: id, member_type: "contact", contact_id: c })),
  ];
  const { error: me } = await admin.from("care_recipient_list_members").insert(members);
  if (me) return { ok: false, message: me.message };
  revalidatePath("/settings");
  const l = await listsOf(g.institutionId, await staffOf(g.institutionId));
  return { ok: true, lists: l.lists };
}

export async function deleteRecipientList(id: string): Promise<{ ok: true } | Fail> {
  const g = await manageGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { error } = await admin.from("care_recipient_lists").delete().eq("id", id).eq("institution_id", g.institutionId);
  return error ? { ok: false, message: error.message } : { ok: true };
}

export async function reorderRecipientLists(ids: string[]): Promise<{ ok: true } | Fail> {
  const g = await manageGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  await Promise.all(ids.filter((x) => UUID.test(x)).map((id, i) => admin.from("care_recipient_lists").update({ display_order: i }).eq("id", id).eq("institution_id", g.institutionId)));
  return { ok: true };
}

/** 쓴 명단 표시(마지막으로 쓴 날) */
async function touchLists(institutionId: string, listIds: string[]) {
  if (!listIds.length) return;
  const admin = createAdminSupabaseClient();
  await admin.from("care_recipient_lists").update({ used_at: new Date().toISOString() }).eq("institution_id", institutionId).in("id", listIds.filter((x) => UUID.test(x)));
}
export async function markListsUsed(listIds: string[]): Promise<void> {
  const g = await staffGate();
  if (!g.ok) return;
  await touchLists(g.institutionId, listIds);
}

// ── 보낸 케어 — 누구에게 갔는지 · 사람별 링크 끄기 · 보낸 뒤 더하기 ─────

export async function listSentCare(consultationId: string): Promise<{ ok: true; cares: SentCareView[] } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { data: shares } = await admin
    .from("patient_shares")
    .select("id, title, sent_at, share_token, view_count, patient_id")
    .eq("institution_id", g.institutionId)
    .eq("consultation_id", consultationId)
    .eq("kind", "care")
    .order("sent_at", { ascending: false })
    .limit(5);
  const ids = (shares ?? []).map((s) => s.id as string);
  const { data: recs } = ids.length
    ? await admin.from("care_recipients").select("id, share_id, kind, name, relation, phone, channel, status, error, view_count, token").in("share_id", ids).order("created_at")
    : { data: [] as Record<string, unknown>[] };
  return {
    ok: true,
    cares: (shares ?? []).map((s) => {
      const rows = (recs ?? []).filter((r) => r.share_id === s.id);
      const views = rows.map((r) => {
        const kind = r.kind as SentCareView["recipients"][number]["kind"];
        const own = kind === "patient";
        return {
          id: own ? null : (r.id as string),
          kind,
          label: own ? `${maskMiddle((r.name as string) ?? "")} (환자 본인)` : kind === "family" ? (r.name ? `${r.name} (${rel(r.relation as string)})` : rel(r.relation as string)) : kind === "staff" ? `${r.name} (직원)` : (r.name as string) || "외부 연락처",
          maskedPhone: r.phone ? maskPhone(r.phone as string) : "",
          channel: (r.channel as "sms" | "push") ?? "sms",
          status: (r.status as "sent" | "failed" | "skipped") ?? "sent",
          error: (r.error as string | null) ?? null,
          viewed: own ? ((s.view_count as number) ?? 0) : ((r.view_count as number) ?? 0),
          linkOn: own ? !!s.share_token : !!r.token,
        };
      });
      // spec 045로 보낸 예전 케어(받는 사람 줄이 없음) = 환자 본인 한 명
      if (!rows.length) views.push({ id: null, kind: "patient", label: "환자 본인", maskedPhone: "", channel: "sms", status: "sent", error: null, viewed: (s.view_count as number) ?? 0, linkOn: !!s.share_token });
      return { shareId: s.id as string, sentAt: (s.sent_at as string) ?? "", title: (s.title as string) ?? "케어", recipients: views };
    }),
  };
}

/** 받는 사람 한 명의 링크 끄기 · 새로 만들기(문자는 다시 안 감 — 새 링크는 직원이 전해 줌) */
export async function setRecipientLink(recipientId: string, action: "off" | "regen"): Promise<{ ok: true; link: string | null } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  if (!UUID.test(recipientId)) return { ok: false, message: "찾을 수 없어요." };
  const admin = createAdminSupabaseClient();
  const patch = action === "off" ? { token: null } : { token: newCareToken(), link_expires_at: careLinkExpiry() };
  const { data, error } = await admin
    .from("care_recipients")
    .update(patch)
    .eq("id", recipientId)
    .eq("institution_id", g.institutionId)
    .neq("kind", "staff")
    .select("token")
    .single();
  if (error || !data) return { ok: false, message: error?.message ?? "찾을 수 없어요." };
  return { ok: true, link: data.token ? careLinkUrl(data.token as string) : null };
}

/** 보낸 뒤 더하기 — 같은 케어를 그 사람에게만 새 링크로 */
export async function addCareRecipients(shareId: string, picks: RecipientPicks): Promise<{ ok: true; results: DeliveryResult[] } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  if (!UUID.test(shareId)) return { ok: false, message: "찾을 수 없어요." };
  const p: RecipientPicks = { ...picks, self: false };
  if (pickCount(p) === 0) return { ok: false, message: "더할 사람을 골라 주세요." };
  const admin = createAdminSupabaseClient();
  const { data: share } = await admin
    .from("patient_shares")
    .select("id, patient_id, title, care, consultation_id, created_at, sender_phone")
    .eq("id", shareId)
    .eq("institution_id", g.institutionId)
    .maybeSingle();
  if (!share) return { ok: false, message: "보낸 케어를 찾을 수 없어요." };
  const { data: pat } = await admin.from("patient").select("id, name, phone").eq("id", share.patient_id as number).maybeSingle();
  if (!pat) return { ok: false, message: "환자를 찾을 수 없어요." };
  const { count } = await admin.from("care_recipients").select("id", { count: "exact", head: true }).eq("share_id", shareId);
  const patient = { id: String(pat.id), name: pat.name as string, phone: digits(pat.phone as string) };
  const resolved = await resolveTargets({ admin, institutionId: g.institutionId, userId: g.userId, patient, picks: p });
  if (!resolved.ok) return resolved;
  // 이미 받은 사람은 빼기
  const { data: had } = await admin.from("care_recipients").select("phone, user_id").eq("share_id", shareId).eq("status", "sent");
  const hadPhones = new Set((had ?? []).map((h) => h.phone as string).filter(Boolean));
  const hadUsers = new Set((had ?? []).map((h) => h.user_id as string).filter(Boolean));
  const targets = resolved.targets.filter((t) => (t.kind === "staff" ? !hadUsers.has(t.userId) : !hadPhones.has(t.phone)));
  if (!targets.length) return { ok: false, message: "이미 받은 사람이에요." };
  if ((count ?? 1) + targets.length > 6) return { ok: false, message: "한 케어는 6명까지 보낼 수 있어요." };

  const [{ data: inst }, sender] = await Promise.all([
    admin.from("institutions").select("name, consult_settings").eq("id", g.institutionId).maybeSingle(),
    senderOptions(admin, g.institutionId).then(({ options }) =>
      // 처음 보낸 번호 그대로(그 번호를 지금 쓸 수 없으면 기본 번호)
      resolveSender(admin, g.institutionId, options.find((o) => o.phone === share.sender_phone)?.key ?? null),
    ),
  ]);
  const settings = parseConsultSettings(inst?.consult_settings);
  const institutionName = (inst?.name as string) ?? "병원";
  const doc = share.care as { contactPhone?: string; careName?: string } | null;
  const { data: c } = await admin.from("consultation").select("created_at").eq("id", share.consultation_id as string).maybeSingle();
  const results = await deliverCare(
    {
      admin,
      institutionId: g.institutionId,
      userId: g.userId,
      shareId,
      patient,
      selfToken: null,
      careName: doc?.careName || (share.title as string) || careNameFor(institutionName, settings.care_name),
      institutionName,
      when: koreanMonthDay((c?.created_at as string) ?? (share.created_at as string)),
      contactPhone: doc?.contactPhone ?? "",
      from: sender.ok ? sender.from : undefined,
      picks: p,
    },
    targets,
  );
  return { ok: true, results: [...results, ...resolved.skipped] };
}
