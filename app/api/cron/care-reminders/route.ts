import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/auth/institution";
import { isSuperAdmin } from "@/lib/admin";
import { parseConsultSettings, type CareReminder } from "@/lib/consult-settings";
import { sendSlackChannel, sendSlackDm, slackLine } from "@/lib/messenger/slack";
import { sendPushToUser } from "@/app/actions/push";

// spec 045 §8 — 안 보낸 케어 알림(10분마다).
//   ① 만든 뒤 N분(기본 60) 지나도 안 보낸 케어 → 한 번만 알림(care_nudged_at) — 상담한 직원 푸시 · 슬랙 채널 · (선택) 슬랙 개인 메시지
//   ② 마감 시각에 오늘 남은 것 요약(선택)
//   알림 시간대(시작~마감) · 요일 밖이면 보내지 않는다. 환자 이름·내용은 싣지 않는다(건수 + 링크).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const stripBom = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
const CARE_FILTER = 'content.ilike."%<img%",content.ilike."%[케어%",content.ilike."%[주의사항%",content.ilike."%(영상)%"';
const STEP_MIN = 10;

async function authorize(req: NextRequest): Promise<boolean> {
  const secret = stripBom(process.env.CRON_SECRET ?? "");
  if (secret) {
    if (req.headers.get("authorization") === `Bearer ${secret}`) return true;
    const user = await getSessionUser().catch(() => null);
    return isSuperAdmin(user?.email);
  }
  return true;
}

function kstNow(): { day: number; minutes: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  return { day, minutes: Number(get("hour")) * 60 + Number(get("minute")), date };
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

type Admin = ReturnType<typeof createAdminSupabaseClient>;

/** 기록을 만든 직원(체어 감사 로그의 record_created) */
async function authorsOf(admin: Admin, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { data } = await admin
    .from("chair_audit_logs")
    .select("actor_user_id")
    .in("consultation_id", ids)
    .eq("event_type", "record_created");
  return [...new Set((data ?? []).map((r) => r.actor_user_id as string).filter(Boolean))];
}

async function emailsOf(admin: Admin, userIds: string[]): Promise<{ id: string; email: string | null }[]> {
  const out: { id: string; email: string | null }[] = [];
  for (const id of userIds.slice(0, 20)) {
    const { data } = await admin.auth.admin.getUserById(id);
    out.push({ id, email: data.user?.email ?? null });
  }
  return out;
}

async function notify(admin: Admin, institutionId: string, r: CareReminder, ids: string[], text: string) {
  const authors = await authorsOf(admin, ids);
  if (r.push) {
    await Promise.allSettled(
      authors.map((u) => sendPushToUser(u, { title: "안 보낸 케어가 있어요", body: text, url: "/care/unsent", kind: "care_unsent" })),
    );
  }
  if (r.slack_channel) await sendSlackChannel(admin, institutionId, slackLine(text, "/care/unsent"));
  if (r.slack_dm && authors.length) await sendSlackDm(admin, institutionId, await emailsOf(admin, authors), slackLine(text, "/care/unsent"));
}

export async function GET(req: NextRequest) {
  if (!(await authorize(req))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const admin = createAdminSupabaseClient();
  const now = kstNow();
  const todayStart = new Date(`${now.date}T00:00:00+09:00`).toISOString();
  const { data: insts } = await admin.from("institutions").select("id, consult_settings");
  let nudged = 0;
  let digests = 0;

  for (const inst of insts ?? []) {
    const r = parseConsultSettings(inst.consult_settings).care_reminder;
    if (!r.enabled || !r.days.includes(now.day)) continue;
    if (!r.push && !r.slack_channel && !r.slack_dm) continue;
    const start = toMin(r.start);
    const end = toMin(r.end);
    const institutionId = inst.id as string;

    // ① N분 지난 안 보낸 케어 — 시간대 안에서만, 건마다 한 번
    if (now.minutes >= start && now.minutes < end) {
      const cutoff = new Date(Date.now() - r.after_minutes * 60_000).toISOString();
      const { data, error } = await admin
        .from("consultation")
        .select("id")
        .eq("institution_id", institutionId)
        .gte("created_at", todayStart)
        .lte("created_at", cutoff)
        .is("sms_sent_at", null)
        .is("care_skipped_at", null)
        .is("care_nudged_at", null)
        .or(CARE_FILTER)
        .limit(50);
      if (error) continue; // SQL 실행 전
      const ids = (data ?? []).map((c) => String(c.id));
      if (ids.length) {
        const mins = r.after_minutes >= 60 && r.after_minutes % 60 === 0 ? `${r.after_minutes / 60}시간` : `${r.after_minutes}분`;
        await notify(admin, institutionId, r, ids, `만든 지 ${mins}이 지난 안 보낸 케어 ${ids.length}건이 있어요`);
        await admin.from("consultation").update({ care_nudged_at: new Date().toISOString() }).in("id", ids);
        nudged += ids.length;
      }
    }

    // ② 마감 시각 요약 — 마감 시각부터 10분 안에 한 번
    if (r.digest && now.minutes >= end && now.minutes < end + STEP_MIN) {
      const { data, error } = await admin
        .from("consultation")
        .select("id")
        .eq("institution_id", institutionId)
        .gte("created_at", todayStart)
        .is("sms_sent_at", null)
        .is("care_skipped_at", null)
        .or(CARE_FILTER)
        .limit(100);
      if (error) continue;
      const ids = (data ?? []).map((c) => String(c.id));
      if (ids.length) {
        await notify(admin, institutionId, r, ids, `오늘 안 보낸 케어 ${ids.length}건이 남아 있어요`);
        digests++;
      }
    }
  }
  return NextResponse.json({ ok: true, nudged, digests });
}
