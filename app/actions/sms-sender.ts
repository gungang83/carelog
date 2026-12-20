"use server";

// spec 045 §7 — 보내는 번호 여러 개(설정 · owner/admin).
//   번호를 넣는 길은 하나: 번호 + 테스트 받을 휴대폰 → 테스트 문자 → 실제로 나가면 목록(ready).
//   솔라피 미등록이면 '등록 기다리는 중'(pending) — 운영팀이 /admin/messaging에서 보고 등록, 병원은 [다시 확인].
//   라디오를 누르는 것 = 기본 번호 바꾸기(케어로그 기본 번호 포함).
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyInstitutionId } from "@/lib/auth/institution";
import { activeSenderNumbers, defaultSenderPhone, sendSms } from "@/lib/sms/solapi";
import { listSenderRows, PLATFORM, type SenderRow } from "@/lib/sms/senders";

export type SmsSendersState = {
  rows: SenderRow[];
  /** 케어로그 기본 번호(숫자) — 없으면 "" */
  platformPhone: string;
  /** 병원 번호 중 기본이 없으면 케어로그 기본 번호가 기본 */
  platformIsDefault: boolean;
  tableReady: boolean;
};

type Fail = { ok: false; message: string };
const digits = (s: string) => (s || "").replace(/\D/g, "");

async function adminGate(): Promise<{ ok: true; institutionId: string; userId: string } | Fail> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "로그인이 필요합니다." };
  const institutionId = await getMyInstitutionId();
  if (!institutionId) return { ok: false, message: "기관 정보를 찾을 수 없습니다." };
  const { data: member } = await supabase
    .from("institution_members")
    .select("role")
    .eq("user_id", user.id)
    .eq("institution_id", institutionId)
    .eq("is_active", true)
    .maybeSingle();
  if (!member || (member.role !== "owner" && member.role !== "admin")) {
    return { ok: false, message: "기관 대표 또는 관리자만 설정할 수 있습니다." };
  }
  return { ok: true, institutionId, userId: user.id };
}

async function state(institutionId: string): Promise<SmsSendersState> {
  const admin = createAdminSupabaseClient();
  const { rows, tableReady } = await listSenderRows(admin, institutionId);
  return {
    rows,
    platformPhone: await defaultSenderPhone(),
    platformIsDefault: !rows.some((r) => r.is_default && r.status === "ready"),
    tableReady,
  };
}

export async function getSmsSenders(): Promise<SmsSendersState | null> {
  const g = await adminGate();
  if (!g.ok) return null;
  return state(g.institutionId);
}

/** 번호 추가 — 테스트 문자가 나가면 ready(처음이면 기본), 미등록이면 pending */
export async function addSmsSender(input: {
  phone: string;
  label: string;
  testTo: string;
}): Promise<{ ok: true; state: SmsSendersState; pending: boolean } | (Fail & { unregistered?: boolean })> {
  const g = await adminGate();
  if (!g.ok) return g;
  const phone = digits(input.phone);
  const testTo = digits(input.testTo);
  if (phone.length < 8) return { ok: false, message: "보낼 번호를 확인해 주세요." };
  if (!/^01\d{8,9}$/.test(testTo)) return { ok: false, message: "테스트 문자를 받을 휴대폰 번호를 넣어 주세요." };
  const admin = createAdminSupabaseClient();
  const { rows, tableReady } = await listSenderRows(admin, g.institutionId);
  if (!tableReady) return { ok: false, message: "새 기능 SQL을 먼저 실행해 주세요(spec 045)." };
  const label = input.label.trim().slice(0, 20) || "병원 번호";

  const { data: inst } = await admin.from("institutions").select("name").eq("id", g.institutionId).maybeSingle();
  const name = (inst as { name?: string } | null)?.name ?? "우리 병원";
  const sent = await sendSms(testTo, `[케어로그] ${name} 보내는 번호 확인 문자입니다. 이 번호로 환자에게 문자를 보낼 수 있어요.`, { from: phone });
  const now = new Date().toISOString();
  if (!sent.ok) {
    const unregistered = /발신|sender|from|등록/i.test(sent.message);
    if (!unregistered) return { ok: false, message: sent.message };
    // 솔라피 미등록 → 등록 기다리는 번호로 남김(운영팀은 /admin/messaging에서 목록으로 본다)
    await admin
      .from("institution_sms_senders")
      .upsert({ institution_id: g.institutionId, phone, label, status: "pending", created_by: g.userId }, { onConflict: "institution_id,phone" });
    return { ok: true, state: await state(g.institutionId), pending: true };
  }
  const first = !rows.some((r) => r.status === "ready");
  if (first) await admin.from("institution_sms_senders").update({ is_default: false }).eq("institution_id", g.institutionId);
  const { error } = await admin.from("institution_sms_senders").upsert(
    { institution_id: g.institutionId, phone, label, status: "ready", verified_at: now, is_default: first, created_by: g.userId },
    { onConflict: "institution_id,phone" },
  );
  if (error) return { ok: false, message: `테스트 문자는 나갔지만 저장하지 못했어요: ${error.message}` };
  revalidatePath("/settings");
  return { ok: true, state: await state(g.institutionId), pending: false };
}

/** 기본 번호 바꾸기 — key = 번호 id 또는 'platform' */
export async function setDefaultSmsSender(key: string): Promise<{ ok: true; state: SmsSendersState } | Fail> {
  const g = await adminGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { rows, tableReady } = await listSenderRows(admin, g.institutionId);
  if (!tableReady) return { ok: false, message: "새 기능 SQL을 먼저 실행해 주세요(spec 045)." };
  if (key !== PLATFORM && !rows.some((r) => r.id === key && r.status === "ready")) {
    return { ok: false, message: "테스트 문자로 확인된 번호만 기본으로 쓸 수 있어요." };
  }
  await admin.from("institution_sms_senders").update({ is_default: false }).eq("institution_id", g.institutionId);
  if (key !== PLATFORM) {
    const { error } = await admin.from("institution_sms_senders").update({ is_default: true }).eq("id", key).eq("institution_id", g.institutionId);
    if (error) return { ok: false, message: error.message };
  }
  return { ok: true, state: await state(g.institutionId) };
}

export async function removeSmsSender(id: string): Promise<{ ok: true; state: SmsSendersState } | Fail> {
  const g = await adminGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { error } = await admin.from("institution_sms_senders").delete().eq("id", id).eq("institution_id", g.institutionId);
  if (error) return { ok: false, message: error.message };
  return { ok: true, state: await state(g.institutionId) };
}

/** 등록 기다리는 번호 — 솔라피에 등록됐는지 다시 보기(등록됐으면 테스트 문자로 마무리하라고 안내) */
export async function recheckSmsSender(id: string): Promise<{ ok: true; registered: boolean | null } | Fail> {
  const g = await adminGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { data } = await admin.from("institution_sms_senders").select("phone").eq("id", id).eq("institution_id", g.institutionId).maybeSingle();
  if (!data) return { ok: false, message: "번호를 찾을 수 없어요." };
  const list = await activeSenderNumbers();
  return { ok: true, registered: list === null ? null : list.includes(String(data.phone)) };
}
