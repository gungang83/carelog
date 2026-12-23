"use server";

// spec 047 — 이름 미지정 환자(번호만으로 먼저 등록한 "고객님(1234)") 정리.
//   ① 이름 넣기 · 이미 있는 환자와 같은 분이면 합치기 ② 모아 보기 ③ 보낸 직후 넣기 ④ 환자분이 링크에서 남긴 성함 → 직원 확인
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyInstitutionId } from "@/lib/auth/institution";
import { isPlaceholderName, maskPhone } from "@/lib/care/mask";

type Fail = { ok: false; message: string };
const NO_TABLE = new Set(["42P01", "PGRST205"]); // 아직 SQL을 실행하지 않은 표
const PLACEHOLDER_LIKE = "고객님(%)";
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

async function staffGate(): Promise<{ ok: true; institutionId: string; userId: string } | Fail> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "로그인이 필요합니다." };
  const institutionId = await getMyInstitutionId();
  if (!institutionId) return { ok: false, message: "기관 정보를 찾을 수 없습니다." };
  return { ok: true, institutionId, userId: user.id };
}

export type UnnamedPatient = {
  id: string;
  last4: string;
  maskedPhone: string;
  createdAt: string;
  lastConsultAt: string | null;
  chairName: string | null;
  consultCount: number;
  suggested: string | null; // 환자분이 링크에서 남긴 성함(확인 전)
};

/** 홈 한 줄 — 가볍게 세기 */
export async function countUnnamedPatients(): Promise<number> {
  const g = await staffGate();
  if (!g.ok) return 0;
  const supabase = await createServerSupabaseClient();
  const { count } = await supabase
    .from("patient")
    .select("id", { count: "exact", head: true })
    .eq("institution_id", g.institutionId)
    .like("name", PLACEHOLDER_LIKE);
  return count ?? 0;
}

/** 이름 미지정 환자 모아 보기(최근 상담 순) */
export async function listUnnamedPatients(): Promise<{ ok: true; items: UnnamedPatient[] } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  let { data: pats, error } = await admin
    .from("patient")
    .select("id, name, phone, created_at, name_suggested")
    .eq("institution_id", g.institutionId)
    .like("name", PLACEHOLDER_LIKE)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    // ④ SQL 실행 전 — 제안 칼럼 없이
    const r = await admin
      .from("patient")
      .select("id, name, phone, created_at")
      .eq("institution_id", g.institutionId)
      .like("name", PLACEHOLDER_LIKE)
      .order("created_at", { ascending: false })
      .limit(100);
    pats = (r.data ?? []) as typeof pats;
    error = r.error;
  }
  if (error) return { ok: false, message: error.message };
  const rows = (pats ?? []).filter((p) => isPlaceholderName(p.name as string));
  const ids = rows.map((p) => p.id as number);
  const { data: cons } = ids.length
    ? await admin.from("consultation").select("patient_id, created_at, chairs(name)").in("patient_id", ids).order("created_at", { ascending: false }).limit(500)
    : { data: [] as Record<string, unknown>[] };
  const items = rows.map((p) => {
    const mine = (cons ?? []).filter((c) => String(c.patient_id) === String(p.id));
    const last = mine[0];
    const chair = (last?.chairs as unknown as { name?: string } | null) ?? null;
    return {
      id: String(p.id),
      last4: digits(p.phone as string).slice(-4) || (p.name as string).replace(/\D/g, ""),
      maskedPhone: maskPhone(p.phone as string),
      createdAt: p.created_at as string,
      lastConsultAt: (last?.created_at as string | undefined) ?? null,
      chairName: chair?.name ?? null,
      consultCount: mine.length,
      suggested: ((p as Record<string, unknown>).name_suggested as string | null) ?? null,
    };
  });
  items.sort((a, b) => (b.lastConsultAt ?? b.createdAt).localeCompare(a.lastConsultAt ?? a.createdAt));
  return { ok: true, items };
}

export type NameMatch = { id: string; name: string; maskedPhone: string; chartNo: string | null; hasPhone: boolean; samePhone: boolean };

/** 이름을 치는 동안 — 같은 이름의 기존 환자(이름 미지정 제외) */
export async function findPatientsByName(q: string, forPatientId: string): Promise<{ ok: true; hits: NameMatch[] } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const name = q.trim().replace(/[%_,()]/g, "");
  if (name.length < 2) return { ok: true, hits: [] };
  const admin = createAdminSupabaseClient();
  const [{ data: me }, { data }] = await Promise.all([
    admin.from("patient").select("phone").eq("id", forPatientId).eq("institution_id", g.institutionId).maybeSingle(),
    admin
      .from("patient")
      .select("id, name, phone, chart_no")
      .eq("institution_id", g.institutionId)
      .ilike("name", `%${name}%`)
      .neq("id", forPatientId)
      .order("created_at", { ascending: false })
      .limit(12),
  ]);
  const myPhone = digits(me?.phone as string);
  return {
    ok: true,
    hits: (data ?? [])
      .filter((p) => !isPlaceholderName(p.name as string))
      .slice(0, 8)
      .map((p) => ({
        id: String(p.id),
        name: p.name as string,
        maskedPhone: maskPhone(p.phone as string),
        chartNo: (p.chart_no as string | null) ?? null,
        hasPhone: digits(p.phone as string).length >= 10,
        samePhone: !!myPhone && digits(p.phone as string) === myPhone,
      })),
  };
}

function touch(ids: string[]) {
  revalidatePath("/");
  revalidatePath("/records");
  revalidatePath("/patients/unnamed");
  for (const id of ids) revalidatePath(`/patients/${id}`);
}

/** 이름 넣기(새 이름으로) — 환자분이 남긴 성함 확인도 이것 */
export async function namePatient(patientId: string, name: string): Promise<{ ok: true; name: string } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const n = name.trim().replace(/\s+/g, " ").slice(0, 20);
  if (n.length < 2) return { ok: false, message: "성함을 두 글자 이상 넣어 주세요." };
  if (isPlaceholderName(n)) return { ok: false, message: "성함을 넣어 주세요." };
  const admin = createAdminSupabaseClient();
  const { error } = await admin.from("patient").update({ name: n }).eq("id", patientId).eq("institution_id", g.institutionId);
  if (error) return { ok: false, message: error.message };
  await admin.from("patient").update({ name_suggested: null, name_suggested_at: null }).eq("id", patientId); // ④ 칼럼 없으면 조용히
  touch([patientId]);
  return { ok: true, name: n };
}

/** 환자분이 남긴 성함이 아니에요 — 제안만 지움 */
export async function dismissNameSuggestion(patientId: string): Promise<{ ok: true } | Fail> {
  const g = await staffGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  await admin.from("patient").update({ name_suggested: null, name_suggested_at: null }).eq("id", patientId).eq("institution_id", g.institutionId);
  touch([patientId]);
  return { ok: true };
}

/**
 * 합치기 — 이름 미지정 환자의 기록을 이미 있는 환자에게 모두 옮기고 이름 미지정 환자는 지운다.
 *   옮기는 것: 상담 기록 · 보낸 상담 안내/케어 · 받기 동의(초대) · 환자 포털 연결 · 잇몸 기록 · 가족 연락처 · 기공 의뢰 · 활동 기록.
 *   번호: 기존 환자에게 번호가 없으면 채움. 서로 다르면 기존 번호를 그대로 두고(confirm 필요) 이미 보낸 링크는 계속 열린다.
 *   하나라도 옮기지 못하면 지우지 않고 멈춘다(지우면 남은 기록이 같이 지워지므로).
 */
export async function mergePatientInto(
  fromId: string,
  toId: string,
  confirmPhoneDiff = false,
): Promise<{ ok: true; name: string; moved: number } | (Fail & { phoneDiff?: { from: string; to: string } })> {
  const g = await staffGate();
  if (!g.ok) return g;
  if (fromId === toId) return { ok: false, message: "같은 환자예요." };
  const admin = createAdminSupabaseClient();
  const [{ data: from }, { data: to }] = await Promise.all([
    admin.from("patient").select("id, name, phone").eq("id", fromId).eq("institution_id", g.institutionId).maybeSingle(),
    admin.from("patient").select("id, name, phone").eq("id", toId).eq("institution_id", g.institutionId).maybeSingle(),
  ]);
  if (!from || !to) return { ok: false, message: "환자를 찾을 수 없어요." };
  if (!isPlaceholderName(from.name as string)) return { ok: false, message: "이름 미지정 환자만 합칠 수 있어요." };
  const fp = digits(from.phone as string);
  const tp = digits(to.phone as string);
  if (fp && tp && fp !== tp && !confirmPhoneDiff) {
    return { ok: false, message: "번호가 달라요.", phoneDiff: { from: maskPhone(fp), to: maskPhone(tp) } };
  }

  let moved = 0;
  const fail: string[] = [];
  const move = async (table: string) => {
    const { error, count } = await admin.from(table).update({ patient_id: Number(toId) }, { count: "exact" }).eq("patient_id", Number(fromId));
    if (error && !NO_TABLE.has(error.code)) fail.push(`${table}: ${error.message}`);
    moved += count ?? 0;
  };

  // 가족 연락처 — 같은 번호가 이미 있으면 옮기지 않고 지움(unique patient_id+phone)
  const { data: fc } = await admin.from("patient_contacts").select("id, phone").eq("patient_id", Number(fromId));
  if (fc?.length) {
    const { data: tc } = await admin.from("patient_contacts").select("phone").eq("patient_id", Number(toId));
    const have = new Set((tc ?? []).map((x) => x.phone as string));
    const dup = fc.filter((x) => have.has(x.phone as string) || digits(x.phone as string) === tp).map((x) => x.id as string);
    if (dup.length) await admin.from("patient_contacts").delete().in("id", dup);
  }
  // 포털 연결 — 같은 계정이 이미 기존 환자에 연결돼 있으면 지움(unique patient_account_id+patient_id)
  const { data: fl } = await admin.from("patient_account_links").select("id, patient_account_id").eq("patient_id", Number(fromId));
  if (fl?.length) {
    const { data: tl } = await admin.from("patient_account_links").select("patient_account_id").eq("patient_id", Number(toId));
    const have = new Set((tl ?? []).map((x) => String(x.patient_account_id)));
    const dup = fl.filter((x) => have.has(String(x.patient_account_id))).map((x) => x.id);
    if (dup.length) await admin.from("patient_account_links").delete().in("id", dup);
  }

  for (const t of ["consultation", "patient_shares", "patient_invitations", "patient_account_links", "oral_exams", "patient_contacts", "lab_orders"]) await move(t);
  if (fail.length) return { ok: false, message: `일부를 옮기지 못해 합치기를 멈췄어요(지운 것은 없어요 — 다시 누르면 이어서 옮겨요). ${fail[0]}` };
  await admin.from("activity_logs").update({ patient_id: Number(toId) }).eq("patient_id", Number(fromId)); // 기록용(실패해도 계속)

  // 남은 게 정말 없는지 한 번 더(지우면 cascade로 같이 지워지므로)
  const left = await Promise.all(
    // 환자를 지우면 같이 지워지는 표 전부. 세지 못했으면(오류·null) 남은 것으로 보고 멈춘다. 표 자체가 없으면(42P01·PGRST205) 넘어감
    ["consultation", "patient_shares", "patient_invitations", "patient_account_links", "oral_exams", "patient_contacts"].map((t) =>
      admin.from(t).select("id", { count: "exact" }).eq("patient_id", Number(fromId)).limit(1),
    ),
  );
  if (left.some((r) => (r.error ? !NO_TABLE.has(r.error.code) : r.count !== 0))) return { ok: false, message: "기록이 남아 있어 이름 미지정 환자를 지우지 않았어요. 다시 시도해 주세요." };

  if (fp && !tp) {
    const { error: pe } = await admin.from("patient").update({ phone: from.phone }).eq("id", toId);
    if (pe) return { ok: false, message: `기록은 옮겼지만 번호를 채우지 못해 이름 미지정 환자를 지우지 않았어요: ${pe.message}` };
  }
  const { error: de } = await admin.from("patient").delete().eq("id", fromId).eq("institution_id", g.institutionId);
  if (de) return { ok: false, message: `기록은 옮겼지만 이름 미지정 환자를 지우지 못했어요: ${de.message}` };
  touch([fromId, toId]);
  return { ok: true, name: to.name as string, moved };
}

/** 이름 넣기 창이 열릴 때 — 환자분이 남긴 성함(④ SQL 전이면 null) */
export async function getNameSuggestion(patientId: string): Promise<string | null> {
  const g = await staffGate();
  if (!g.ok) return null;
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.from("patient").select("name_suggested").eq("id", patientId).eq("institution_id", g.institutionId).maybeSingle();
  if (error || !data) return null;
  return (data.name_suggested as string | null) ?? null;
}
