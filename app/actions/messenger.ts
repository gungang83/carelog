"use server";

// spec 045 §8 — 메신저(슬랙) 연결 상태 · 테스트 · 끊기. 연결 자체는 /api/slack/install → 슬랙 창 → /api/slack/callback.
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyInstitutionId } from "@/lib/auth/institution";
import { getSlackConnection, sendSlackChannel, slackConfigured, slackLine } from "@/lib/messenger/slack";

type Fail = { ok: false; message: string };

export type MessengerState = {
  configured: boolean; // 슬랙 앱 키가 서버에 있는가
  tableReady: boolean;
  slack: null | {
    teamName: string | null;
    channelName: string | null;
    status: "ok" | "broken";
    lastError: string | null;
    connectedName: string | null;
    connectedAt: string;
  };
};

async function adminGate(): Promise<{ ok: true; institutionId: string } | Fail> {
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
    return { ok: false, message: "기관 대표 또는 관리자만 바꿀 수 있습니다." };
  }
  return { ok: true, institutionId };
}

export async function getMessengerState(): Promise<MessengerState | null> {
  const g = await adminGate();
  if (!g.ok) return null;
  const admin = createAdminSupabaseClient();
  const probe = await admin.from("messenger_connections").select("id").limit(1);
  const conn = probe.error ? null : await getSlackConnection(admin, g.institutionId);
  return {
    configured: slackConfigured(),
    tableReady: !probe.error,
    slack: conn
      ? {
          teamName: conn.team_name,
          channelName: conn.channel_name,
          status: conn.status,
          lastError: conn.last_error,
          connectedName: conn.connected_name,
          connectedAt: conn.connected_at,
        }
      : null,
  };
}

export async function testSlack(): Promise<{ ok: true } | Fail> {
  const g = await adminGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const r = await sendSlackChannel(admin, g.institutionId, slackLine("케어로그 연결 테스트예요. 안 보낸 케어가 있으면 여기로 알려 드릴게요", "/care/unsent"));
  revalidatePath("/settings");
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}

export async function disconnectSlack(): Promise<{ ok: true } | Fail> {
  const g = await adminGate();
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const conn = await getSlackConnection(admin, g.institutionId);
  if (!conn) return { ok: true };
  for (const ref of [conn.token_ref, conn.webhook_ref]) {
    if (ref) await admin.rpc("carelog_secret_delete", { p_id: ref });
  }
  // 슬랙 쪽 토큰도 거둬들인다(실패해도 우리 쪽 연결은 끊음)
  await admin.from("messenger_connections").delete().eq("id", conn.id);
  revalidatePath("/settings");
  return { ok: true };
}
