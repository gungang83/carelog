// spec 045 §7 — 보내는 번호 여러 개(EO 커뮤니티 SMS senderOptions 패턴).
//   · 하나면 고를 것 없이 그 번호 · 여럿이면 고르기(기본이 미리 골라짐)
//   · 기본 번호를 지금 쓸 수 없으면 다른 번호로 몰래 보내지 않는다 → 고르라고 묻는다
//   · 서버가 보낼 때 한 번 더 확인(목록에 있는지 · 솔라피 활성인지)
//   표(institution_sms_senders)가 없으면(SQL 실행 전) 예전 칸(institutions.sms_sender_phone)으로.
import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { activeSenderNumbers, defaultSenderPhone } from "@/lib/sms/solapi";

type Admin = ReturnType<typeof createAdminSupabaseClient>;

export const PLATFORM = "platform"; // 케어로그 기본 번호

export type SenderRow = {
  id: string;
  phone: string;
  label: string;
  status: "ready" | "pending";
  verified_at: string | null;
  is_default: boolean;
};

export type SenderOption = { key: string; phone: string; label: string; isDefault: boolean };

export async function listSenderRows(admin: Admin, institutionId: string): Promise<{ rows: SenderRow[]; tableReady: boolean }> {
  const { data, error } = await admin
    .from("institution_sms_senders")
    .select("id, phone, label, status, verified_at, is_default")
    .eq("institution_id", institutionId)
    .order("created_at", { ascending: true });
  if (!error) return { rows: (data ?? []) as SenderRow[], tableReady: true };
  // SQL 실행 전 — 예전 한 칸
  const { data: inst } = await admin
    .from("institutions")
    .select("sms_sender_phone, sms_sender_verified_at")
    .eq("id", institutionId)
    .maybeSingle();
  const row = (inst ?? {}) as { sms_sender_phone?: string | null; sms_sender_verified_at?: string | null };
  const phone = String(row.sms_sender_phone ?? "").replace(/\D/g, "");
  if (phone && row.sms_sender_verified_at) {
    return {
      rows: [{ id: "legacy", phone, label: "병원 번호", status: "ready", verified_at: row.sms_sender_verified_at, is_default: true }],
      tableReady: false,
    };
  }
  return { rows: [], tableReady: false };
}

/** 보낼 때 고를 수 있는 번호(테스트 확인된 병원 번호 + 케어로그 기본 번호) */
export async function senderOptions(admin: Admin, institutionId: string): Promise<{ options: SenderOption[]; defaultKey: string }> {
  const { rows } = await listSenderRows(admin, institutionId);
  const ready = rows.filter((r) => r.status === "ready");
  const platform = await defaultSenderPhone();
  const hasClinicDefault = ready.some((r) => r.is_default);
  const options: SenderOption[] = [
    ...ready.map((r) => ({ key: r.id, phone: r.phone, label: r.label || "병원 번호", isDefault: r.is_default })),
    ...(platform ? [{ key: PLATFORM, phone: platform, label: "케어로그 기본 번호", isDefault: !hasClinicDefault }] : []),
  ];
  const def = options.find((o) => o.isDefault) ?? options[0];
  return { options, defaultKey: def?.key ?? PLATFORM };
}

export type ResolvedSender =
  | { ok: true; from: string | null; phone: string }
  | { ok: false; message: string; needChoice: true };

/**
 * 고른 번호(없으면 기본)를 서버에서 다시 확인. from=null이면 솔라피 기본 발신번호.
 *   병원 번호가 솔라피에서 비활성으로 바뀌었으면 몰래 바꾸지 않고 다시 고르라고 돌려준다.
 */
export async function resolveSender(admin: Admin, institutionId: string, chosenKey?: string | null): Promise<ResolvedSender> {
  const { options, defaultKey } = await senderOptions(admin, institutionId);
  const key = chosenKey || defaultKey;
  const opt = options.find((o) => o.key === key);
  if (!opt) {
    return { ok: false, needChoice: true, message: "고른 번호를 지금 쓸 수 없어요. 다른 번호를 골라 주세요." };
  }
  if (opt.key === PLATFORM) return { ok: true, from: null, phone: opt.phone };
  const active = await activeSenderNumbers();
  if (active && !active.includes(opt.phone)) {
    return {
      ok: false,
      needChoice: true,
      message: `${opt.isDefault ? "기본 번호" : "고른 번호"} ${formatPhone(opt.phone)}을(를) 지금 쓸 수 없어요 — 솔라피 등록이 풀렸을 수 있어요. 다른 번호를 골라 주세요.`,
    };
  }
  return { ok: true, from: opt.phone, phone: opt.phone };
}

export function formatPhone(d: string): string {
  const s = (d || "").replace(/\D/g, "");
  if (/^1[5-9]\d{6}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4)}`;
  if (s.startsWith("02")) return s.length > 9 ? `02-${s.slice(2, 6)}-${s.slice(6)}` : `02-${s.slice(2, 5)}-${s.slice(5)}`;
  if (s.length === 11) return `${s.slice(0, 3)}-${s.slice(3, 7)}-${s.slice(7)}`;
  if (s.length === 10) return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}`;
  return s;
}
