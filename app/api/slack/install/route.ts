import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getMyInstitutionId } from "@/lib/auth/institution";
import { slackAuthorizeUrl, slackConfigured } from "@/lib/messenger/slack";
import { siteUrl } from "@/lib/site-url";

// spec 045 §8 — [슬랙에 연결] → 슬랙 창(채널을 거기서 고름). state = 1회용 쿠키 값과 맞춘다.
export const dynamic = "force-dynamic";

export async function GET() {
  const back = (q: string) => NextResponse.redirect(`${siteUrl()}/settings?slack=${q}#send`);
  if (!slackConfigured()) return back("not_configured");
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${siteUrl()}/login`);
  const institutionId = await getMyInstitutionId();
  if (!institutionId) return back("no_institution");
  const { data: member } = await supabase
    .from("institution_members")
    .select("role")
    .eq("user_id", user.id)
    .eq("institution_id", institutionId)
    .eq("is_active", true)
    .maybeSingle();
  if (!member || (member.role !== "owner" && member.role !== "admin")) return back("forbidden");

  const state = randomBytes(18).toString("base64url");
  const res = NextResponse.redirect(slackAuthorizeUrl(state));
  res.cookies.set("cl_slack_state", `${state}.${institutionId}`, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 600,
    path: "/api/slack",
  });
  return res;
}
