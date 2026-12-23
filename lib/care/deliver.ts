// spec 046 — 케어를 받는 사람마다 따로 보내기(사람마다 자기 링크 · 결과는 한 줄씩 care_recipients).
//   환자 본인 = patient_shares.share_token(spec 045) · 가족·외부 연락처 = 새 토큰 + 문자 · 직원 = 케어로그 알림(푸시·알림함).
//   본인 외에는 동의가 있어야 보낸다(가족 = 연락처에 기록된 동의 · 외부 연락처 = 이번 보내기의 동의).
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { careLinkExpiry, careLinkUrl, newCareToken } from "@/lib/care/link";
import { maskMiddle, maskPhone, realName } from "@/lib/care/mask";
import { MAX_CARE_RECIPIENTS, relationLabel, type DeliveryResult, type RecipientPicks } from "@/lib/care/recipients";
import { sendSms } from "@/lib/sms/solapi";

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const isMobile = (d: string) => /^01\d{8,9}$/.test(d);

export type DeliverInput = {
  admin: SupabaseClient;
  institutionId: string;
  userId: string;
  shareId: string;
  patient: { id: string; name: string; phone: string };
  selfToken: string | null; // 본인에게 보낼 때 patient_shares.share_token
  careName: string;
  institutionName: string;
  when: string; // "12월 20일"
  contactPhone: string; // 문의 번호(켰을 때만)
  from: string | null | undefined; // 보내는 번호
  picks: RecipientPicks;
};

type Target =
  | { kind: "patient"; label: string; phone: string }
  | { kind: "family"; label: string; phone: string; name: string; relation: string; patientContactId: string; consentMethod: string | null; consentAt: string | null }
  | { kind: "contact"; label: string; phone: string; name: string; contactId: string; consentMethod: string }
  | { kind: "staff"; label: string; userId: string; name: string };

/** 고른 받는 사람을 서버 기준으로 다시 확인(동의·받지 않음·같은 번호·최대 인원) */
export async function resolveTargets(i: Omit<DeliverInput, "shareId" | "selfToken" | "careName" | "institutionName" | "when" | "contactPhone" | "from">): Promise<
  { ok: true; targets: Target[]; skipped: DeliveryResult[] } | { ok: false; message: string }
> {
  const { admin, institutionId, patient, picks } = i;
  const targets: Target[] = [];
  const skipped: DeliveryResult[] = [];
  const seen = new Set<string>();
  const pPhone = digits(patient.phone);

  if (picks.self) {
    if (!isMobile(pPhone)) return { ok: false, message: "환자 휴대폰 번호(010)가 없어요. 환자 본인을 빼고 보호자에게 보내 주세요." };
    targets.push({ kind: "patient", label: `${maskMiddle(patient.name)} (환자 본인)`, phone: pPhone });
    seen.add(pPhone);
  }

  const fam = [...new Set(picks.family)].filter((x) => /^[0-9a-f-]{36}$/.test(x));
  if (fam.length) {
    const { data, error } = await admin
      .from("patient_contacts")
      .select("id, name, phone, relation, active, consent_at, consent_method")
      .eq("institution_id", institutionId)
      .eq("patient_id", patient.id)
      .in("id", fam);
    if (error) return { ok: false, message: "새 기능 SQL을 먼저 실행해 주세요(spec 046)." };
    for (const c of data ?? []) {
      const label = c.name ? `${c.name} (${relationLabel(c.relation as string)})` : relationLabel(c.relation as string);
      const ph = digits(c.phone as string);
      if (!c.active) { skipped.push({ label, kind: "family", ok: false, error: "꺼 둔 연락처" }); continue; }
      if (!c.consent_at) { skipped.push({ label, kind: "family", ok: false, error: "동의 기록 없음" }); continue; }
      if (!isMobile(ph) || seen.has(ph)) { skipped.push({ label, kind: "family", ok: false, error: seen.has(ph) ? "같은 번호" : "휴대폰 아님" }); continue; }
      seen.add(ph);
      targets.push({ kind: "family", label, phone: ph, name: (c.name as string) ?? "", relation: c.relation as string, patientContactId: c.id as string, consentMethod: (c.consent_method as string) ?? null, consentAt: (c.consent_at as string) ?? null });
    }
  }

  const cts = picks.contacts.filter((x) => /^[0-9a-f-]{36}$/.test(x.id));
  if (cts.length) {
    const { data, error } = await admin
      .from("care_contacts")
      .select("id, name, phone, opted_out")
      .eq("institution_id", institutionId)
      .in("id", cts.map((x) => x.id));
    if (error) return { ok: false, message: "새 기능 SQL을 먼저 실행해 주세요(spec 046)." };
    for (const c of data ?? []) {
      const pick = cts.find((x) => x.id === c.id)!;
      const label = (c.name as string) || `번호 ${maskPhone(c.phone as string)}`;
      const ph = digits(c.phone as string);
      if (c.opted_out) { skipped.push({ label, kind: "contact", ok: false, error: "받지 않음" }); continue; }
      if (!["self_kiosk", "staff", "guardian"].includes(pick.consent)) { skipped.push({ label, kind: "contact", ok: false, error: "동의 기록 없음" }); continue; }
      if (!isMobile(ph) || seen.has(ph)) { skipped.push({ label, kind: "contact", ok: false, error: seen.has(ph) ? "같은 번호" : "휴대폰 아님" }); continue; }
      seen.add(ph);
      targets.push({ kind: "contact", label, phone: ph, name: (c.name as string) ?? "", contactId: c.id as string, consentMethod: pick.consent });
    }
  }

  const st = [...new Set(picks.staff)].filter((x) => /^[0-9a-f-]{36}$/.test(x));
  if (st.length) {
    const { data } = await admin
      .from("institution_members")
      .select("user_id, display_name, is_active")
      .eq("institution_id", institutionId)
      .in("user_id", st);
    for (const m of data ?? []) {
      if (!m.is_active) continue;
      const name = (m.display_name as string) || "직원";
      targets.push({ kind: "staff", label: `${name} (직원)`, userId: m.user_id as string, name });
    }
  }

  if (targets.length > MAX_CARE_RECIPIENTS) return { ok: false, message: `한 번에 ${MAX_CARE_RECIPIENTS}명까지 보낼 수 있어요(환자 본인 포함).` };
  return { ok: true, targets, skipped };
}

/** 실제 보내기 — 한 사람씩. 실패해도 다른 사람은 계속. */
export async function deliverCare(i: DeliverInput, targets: Target[]): Promise<DeliveryResult[]> {
  const { admin, institutionId, userId, shareId, patient } = i;
  // 이름 없이 등록한 분(고객님(1234))은 문자에 이름 대신 "환자분"
  const named = realName(patient.name);
  const who = named ? `${maskMiddle(named)}님` : "환자분";
  const tail = i.contactPhone ? `\n문의: ${i.institutionName} ${i.contactPhone}` : "";
  const now = new Date().toISOString();
  const out: DeliveryResult[] = [];

  for (const t of targets) {
    if (t.kind === "staff") {
      const row = { share_id: shareId, institution_id: institutionId, kind: "staff", name: t.name, user_id: t.userId, channel: "push", status: "sent", created_by: userId, sent_at: now };
      await admin.from("care_recipients").insert(row);
      void notifyStaff(admin, institutionId, t.userId, `${who} 케어를 보냈어요`, `${i.careName} · 케어로그에서 함께 보기`, `/patients/${patient.id}`);
      out.push({ label: t.label, kind: "staff", ok: true });
      continue;
    }
    const own = t.kind === "patient";
    const token = own ? i.selfToken : newCareToken();
    if (!token) { out.push({ label: t.label, kind: t.kind, ok: false, error: "링크 없음" }); continue; }
    const link = careLinkUrl(token);
    const text = own
      ? `[${i.institutionName}] ${named ? `${named}님` : "안녕하세요"}, ${i.when ? `${i.when} ` : ""}나눈 이야기를 '${i.careName}'로 담아 보내 드려요. 아래에서 확인해 주세요.\n${link}${tail}`
      : `[${i.institutionName}] ${who}이 함께 보시도록 요청하신 '${i.careName}'예요. ${i.when ? `${i.when} ` : ""}상담 내용이에요.\n${link}${tail}`;
    const sms = await sendSms(t.phone, text, { from: i.from });
    const base = {
      share_id: shareId,
      institution_id: institutionId,
      kind: t.kind,
      name: own ? patient.name : t.name,
      relation: t.kind === "family" ? t.relation : null,
      phone: t.phone,
      patient_contact_id: t.kind === "family" ? t.patientContactId : null,
      contact_id: t.kind === "contact" ? t.contactId : null,
      token: own ? null : sms.ok ? token : null,
      link_expires_at: own ? null : careLinkExpiry(),
      channel: "sms",
      status: sms.ok ? "sent" : "failed",
      error: sms.ok ? null : (sms.message ?? "문자 실패").slice(0, 200),
      consent_method: t.kind === "family" ? t.consentMethod : t.kind === "contact" ? t.consentMethod : null,
      consent_at: t.kind === "family" ? t.consentAt : t.kind === "contact" ? now : null,
      created_by: userId,
      sent_at: sms.ok ? now : null,
    };
    await admin.from("care_recipients").insert(base);
    out.push({ label: t.label, kind: t.kind, ok: sms.ok, error: sms.ok ? undefined : (sms.message ?? "문자 실패") });
  }
  return out;
}

async function notifyStaff(admin: SupabaseClient, institutionId: string, uid: string, title: string, body: string, url: string) {
  try {
    const { sendPushToUser } = await import("@/app/actions/push");
    await sendPushToUser(uid, { title, body, url, kind: "care_sent" }).catch(() => {});
    const { data } = await admin.auth.admin.getUserById(uid);
    const email = data?.user?.email;
    if (email) {
      const { sendNotification } = await import("@/lib/notifications");
      await sendNotification({ title, body, type: "care_sent", link: url, recipients: email, institutionId, push: false });
    }
  } catch {
    /* 비차단 */
  }
}
