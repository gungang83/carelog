import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyAuthorInfo, getMyInstitutionId } from "@/lib/auth/institution";
import { slackExchangeCode } from "@/lib/messenger/slack";
import { siteUrl } from "@/lib/site-url";

// spec 045 §8 — 슬랙 창에서 [허용] 뒤 돌아오는 곳. 토큰·웹훅은 Vault에 넣고 표에는 참조만.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const back = (q: string) => {
    const res = NextResponse.redirect(`${siteUrl()}/settings?slack=${q}#send`);
    res.cookies.delete({ name: "cl_slack_state", path: "/api/slack" });
    return res;
  };
  const url = req.nextUrl;
  if (url.searchParams.get("error")) return back("cancelled");
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const [savedState, savedInst] = (req.cookies.get("cl_slack_state")?.value ?? "").split(".");
  if (!code || !state || state !== savedState) return back("bad_state");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const institutionId = await getMyInstitutionId();
  if (!user || !institutionId || institutionId !== savedInst) return back("bad_state");

  const r = await slackExchangeCode(code);
  if (!r.ok || !r.access_token || !r.incoming_webhook?.url) return back(r.error ? `error_${r.error}` : "error");

  const admin = createAdminSupabaseClient();
  const put = async (secret: string, name: string) => {
    const { data, error } = await admin.rpc("carelog_secret_put", { p_secret: secret, p_name: name });
    return error ? null : (data as string);
  };
  const tokenRef = await put(r.access_token, `slack_token_${institutionId}`);
  const webhookRef = await put(r.incoming_webhook.url, `slack_webhook_${institutionId}`);
  if (!tokenRef || !webhookRef) return back("vault");

  const { author_name } = await getMyAuthorInfo().catch(() => ({ author_name: null }));
  const { error } = await admin.from("messenger_connections").upsert(
    {
      institution_id: institutionId,
      provider: "slack",
      team_id: r.team?.id ?? null,
      team_name: r.team?.name ?? null,
      channel_id: r.incoming_webhook.channel_id,
      channel_name: r.incoming_webhook.channel,
      token_ref: tokenRef,
      webhook_ref: webhookRef,
      status: "ok",
      last_error: null,
      connected_by: user.id,
      connected_name: author_name ?? user.email ?? null,
      connected_at: new Date().toISOString(),
    },
    { onConflict: "institution_id,provider" },
  );
  if (error) return back("save");
  return back("connected");
}
