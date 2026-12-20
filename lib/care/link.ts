// spec 045 — 케어 링크(EO 굿샷 공유 링크 패턴 이식).
//   링크를 가진 사람은 로그인 없이 열람 · 기한(기본 90일)이 지나면 로그인해야 봄 · 끄기/새로 만들기 가능.
//   열람은 기기·하루 1번만 센다(미리보기 봇 제외, 일별 salt 해시만 저장).
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { siteUrl } from "@/lib/site-url";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const CARE_LINK_DAYS = 90;
const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;

export const newCareToken = (): string => randomBytes(24).toString("base64url"); // 32자
export const isCareToken = (t: string): boolean => TOKEN_RE.test(t) && !/^[0-9a-f-]{36}$/.test(t);
export const careLinkUrl = (token: string): string => `${siteUrl()}/c/${token}`;
export const careLinkExpiry = (from = new Date()): string =>
  new Date(from.getTime() + CARE_LINK_DAYS * 86400_000).toISOString();

/** 문자 앱·메신저 미리보기 봇(카카오톡·슬랙 등) — 열람으로 세지 않는다 */
export function isBotUa(ua: string | null | undefined): boolean {
  return /bot|crawler|spider|preview|kakaotalk-scrap|facebookexternalhit|slackbot|slack-imgproxy|discordbot|twitterbot|whatsapp|telegrambot|line\//i.test(
    ua ?? "",
  );
}

function kstDay(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(d);
}

/** 열람 한 번 기록(기기·하루 1번). 실패해도 화면엔 영향 없음. */
export async function recordCareView(shareId: string, deviceKey: string): Promise<void> {
  try {
    const admin = createAdminSupabaseClient();
    const day = kstDay();
    const device = createHash("sha256").update(`carelog-care-view:${day}:${deviceKey}`).digest("hex").slice(0, 32);
    const { error } = await admin.from("patient_share_views").insert({ share_id: shareId, day, device });
    if (error) return; // 같은 기기·같은 날(중복) 또는 SQL 실행 전
    const { data } = await admin
      .from("patient_shares")
      .select("first_viewed_at, view_count")
      .eq("id", shareId)
      .maybeSingle();
    const now = new Date().toISOString();
    await admin
      .from("patient_shares")
      .update({
        first_viewed_at: (data?.first_viewed_at as string | null) ?? now,
        last_viewed_at: now,
        view_count: ((data?.view_count as number | null) ?? 0) + 1,
      })
      .eq("id", shareId);
  } catch {
    /* 비차단 */
  }
}

/** spec 046 — 가족·외부 연락처 링크 열람(받는 사람별) */
export async function recordRecipientView(recipientId: string, deviceKey: string): Promise<void> {
  try {
    const admin = createAdminSupabaseClient();
    const day = kstDay();
    const device = createHash("sha256").update(`carelog-care-rview:${day}:${deviceKey}`).digest("hex").slice(0, 32);
    const { error } = await admin.from("care_recipient_views").insert({ recipient_id: recipientId, day, device });
    if (error) return;
    const { data } = await admin.from("care_recipients").select("first_viewed_at, view_count").eq("id", recipientId).maybeSingle();
    const now = new Date().toISOString();
    await admin
      .from("care_recipients")
      .update({ first_viewed_at: (data?.first_viewed_at as string | null) ?? now, last_viewed_at: now, view_count: ((data?.view_count as number | null) ?? 0) + 1 })
      .eq("id", recipientId);
  } catch {
    /* 비차단 */
  }
}
