// spec 045 §8 — 슬랙 연결(EO 메신저 연동 패턴 이식, 읽기 전용 분석 기반).
//   · 연결: OAuth 한 번(슬랙 창에서 채널 고름) — incoming-webhook(채널) + bot token(개인 메시지).
//   · 토큰·웹훅은 Supabase Vault(carelog_secret_*), 표에는 참조 id만. 서버(service role)에서만 읽는다.
//   · 환자 정보 0: 보내기 전에 금지어·번호 모양 검사 — 걸리면 보내지 않는다.
//   · 끊김 감지: invalid_auth·channel_not_found 등 → status 'broken' + 설정에 안내(재시도 없음).
//   EO 결함 회피: 예약(cron) 발송도 같은 경로로 Vault를 직접 읽는다(EO slack-scheduled.ts는 조용히 실패).
import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/site-url";

export const SLACK_SCOPES = ["incoming-webhook", "chat:write", "im:write", "users:read", "users:read.email"];

export function slackConfigured(): boolean {
  return !!process.env.SLACK_CLIENT_ID && !!process.env.SLACK_CLIENT_SECRET;
}

export function slackRedirectUri(): string {
  return `${siteUrl()}/api/slack/callback`;
}

export function slackAuthorizeUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.SLACK_CLIENT_ID ?? "",
    scope: SLACK_SCOPES.join(","),
    redirect_uri: slackRedirectUri(),
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${q.toString()}`;
}

export type SlackOAuth = {
  ok: boolean;
  error?: string;
  access_token?: string;
  team?: { id: string; name: string };
  incoming_webhook?: { channel: string; channel_id: string; url: string };
};

export async function slackExchangeCode(code: string): Promise<SlackOAuth> {
  const body = new URLSearchParams({
    client_id: process.env.SLACK_CLIENT_ID ?? "",
    client_secret: process.env.SLACK_CLIENT_SECRET ?? "",
    code,
    redirect_uri: slackRedirectUri(),
  });
  const r = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  return (await r.json().catch(() => ({ ok: false, error: "bad_response" }))) as SlackOAuth;
}

// ── 환자 정보 0 가드 ────────────────────────────────────────────────

const FORBIDDEN = /주민|병명|진단|계좌|금액|급여|차트번호/;
const PHONE = /01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/;

/** 슬랙에 보내면 안 되는 글인지(환자 이름은 호출하는 쪽에서 아예 넣지 않는다) */
export function slackTextBlocked(text: string): string | null {
  if (FORBIDDEN.test(text)) return "금지어";
  if (PHONE.test(text)) return "전화번호 모양";
  return null;
}

/** 링크가 붙은 한 줄짜리 평문(mrkdwn) */
export function slackLine(text: string, path: string, linkText = "케어로그에서 보기"): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `${esc(text)} · <${siteUrl()}${path}|${linkText}>`;
}

// ── 연결 읽기·보내기 ────────────────────────────────────────────────

type Admin = ReturnType<typeof createAdminSupabaseClient>;

export type MessengerConnection = {
  id: string;
  institution_id: string;
  team_name: string | null;
  channel_id: string | null;
  channel_name: string | null;
  token_ref: string | null;
  webhook_ref: string | null;
  status: "ok" | "broken";
  last_error: string | null;
  connected_name: string | null;
  connected_at: string;
};

export async function getSlackConnection(admin: Admin, institutionId: string): Promise<MessengerConnection | null> {
  const { data, error } = await admin
    .from("messenger_connections")
    .select("id, institution_id, team_name, channel_id, channel_name, token_ref, webhook_ref, status, last_error, connected_name, connected_at")
    .eq("institution_id", institutionId)
    .eq("provider", "slack")
    .maybeSingle();
  if (error || !data) return null;
  return data as MessengerConnection;
}

async function readSecret(admin: Admin, id: string | null): Promise<string | null> {
  if (!id) return null;
  const { data, error } = await admin.rpc("carelog_secret_get", { p_id: id });
  if (error || typeof data !== "string" || !data) return null;
  return data;
}

const FATAL = /invalid_auth|token_revoked|account_inactive|channel_not_found|channel_is_archived|no_service|invalid_token|action_prohibited|not_authed|team_disabled/;

async function markBroken(admin: Admin, conn: MessengerConnection, err: string) {
  await admin.from("messenger_connections").update({ status: "broken", last_error: err.slice(0, 200) }).eq("id", conn.id);
}

async function markOk(admin: Admin, conn: MessengerConnection) {
  if (conn.status !== "ok" || conn.last_error) {
    await admin.from("messenger_connections").update({ status: "ok", last_error: null }).eq("id", conn.id);
  }
}

export type SlackSendResult = { ok: true } | { ok: false; message: string };

/** 연결된 채널로(웹훅) */
export async function sendSlackChannel(admin: Admin, institutionId: string, text: string): Promise<SlackSendResult> {
  const blocked = slackTextBlocked(text);
  if (blocked) {
    console.warn("[slack] 환자 정보 가드에 걸려 보내지 않음:", blocked);
    return { ok: false, message: "환자 정보가 들어 있을 수 있어 보내지 않았어요." };
  }
  const conn = await getSlackConnection(admin, institutionId);
  if (!conn) return { ok: false, message: "슬랙이 연결되어 있지 않아요." };
  const url = await readSecret(admin, conn.webhook_ref);
  if (!url) {
    await markBroken(admin, conn, "webhook_missing");
    return { ok: false, message: "슬랙 연결 정보를 읽지 못했어요 — 다시 연결해 주세요." };
  }
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
    });
    const body = await r.text();
    if (r.ok) {
      await markOk(admin, conn);
      return { ok: true };
    }
    if (FATAL.test(body) || [403, 404, 410].includes(r.status)) await markBroken(admin, conn, body || String(r.status));
    return { ok: false, message: `슬랙이 받지 않았어요(${body || r.status}).` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "슬랙 연결 실패" };
  }
}

async function slackApi(token: string, method: string, params: Record<string, string>): Promise<{ ok: boolean; error?: string; [k: string]: unknown }> {
  const r = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  return (await r.json().catch(() => ({ ok: false, error: "bad_response" }))) as { ok: boolean; error?: string };
}

/** 직원 개인 메시지 — 메일이 같은 슬랙 사용자에게(처음 한 번 찾아서 저장) */
export async function sendSlackDm(
  admin: Admin,
  institutionId: string,
  users: { id: string; email: string | null }[],
  text: string,
): Promise<number> {
  if (slackTextBlocked(text) || users.length === 0) return 0;
  const conn = await getSlackConnection(admin, institutionId);
  if (!conn || conn.status !== "ok") return 0;
  const token = await readSecret(admin, conn.token_ref);
  if (!token) return 0;
  const { data: links } = await admin
    .from("messenger_user_links")
    .select("user_id, external_user_id")
    .eq("connection_id", conn.id)
    .in("user_id", users.map((u) => u.id));
  const known = new Map((links ?? []).map((l) => [l.user_id as string, l.external_user_id as string]));
  let sent = 0;
  for (const u of users) {
    let sid = known.get(u.id);
    if (!sid && u.email) {
      const r = await slackApi(token, "users.lookupByEmail", { email: u.email });
      const found = (r.user as { id?: string } | undefined)?.id;
      if (r.ok && found) {
        sid = found;
        await admin.from("messenger_user_links").upsert({ connection_id: conn.id, user_id: u.id, external_user_id: found, linked_by: "email" });
      } else if (r.error && FATAL.test(r.error)) {
        await markBroken(admin, conn, r.error);
        return sent;
      }
    }
    if (!sid) continue;
    const r = await slackApi(token, "chat.postMessage", { channel: sid, text, unfurl_links: "false" });
    if (r.ok) sent++;
    else if (r.error && FATAL.test(r.error)) {
      await markBroken(admin, conn, r.error);
      return sent;
    }
  }
  return sent;
}
