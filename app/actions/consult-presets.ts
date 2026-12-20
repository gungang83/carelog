"use server";

// spec 045 §3 — 상담 세트: "이 설명엔 늘 이것들" 묶음(문구 + 자료 사진 + 영상 + 주의사항).
//   읽기 = 멤버(보드) · 쓰기 = 상담자료 관리 권한(consult_assets.manage).
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getMyInstitutionId } from "@/lib/auth/institution";
import { requireFeature } from "@/lib/auth/feature-gate";
import { FEATURES } from "@/lib/permissions";
import type { ConsultPreset, PresetAsset } from "@/lib/care/preset";

type Fail = { ok: false; message: string };
const COLS = "id, group_name, title, body, asset_ids, video_links, caution, display_order, active, use_count";

async function resolveAssets(ids: string[]): Promise<Map<string, PresetAsset>> {
  if (ids.length === 0) return new Map();
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.from("consult_assets").select("id, title, image_url, kind, link_url").in("id", ids.slice(0, 500));
  return new Map(
    (data ?? []).map((a) => [
      a.id as string,
      { id: a.id as string, title: a.title as string, image_url: (a.image_url as string | null) ?? null, kind: a.kind as string, link_url: (a.link_url as string | null) ?? null },
    ]),
  );
}

function toPreset(r: Record<string, unknown>, assets: Map<string, PresetAsset>): ConsultPreset {
  return {
    id: r.id as string,
    group_name: (r.group_name as string) ?? "",
    title: r.title as string,
    body: (r.body as string) ?? "",
    asset_ids: ((r.asset_ids as string[] | null) ?? []).filter(Boolean),
    assets: ((r.asset_ids as string[] | null) ?? []).map((id) => assets.get(id)).filter((a): a is PresetAsset => !!a),
    video_links: Array.isArray(r.video_links) ? (r.video_links as { title: string; url: string }[]).filter((v) => v && v.url) : [],
    caution: (r.caution as string) ?? "",
    display_order: (r.display_order as number) ?? 0,
    active: r.active !== false,
    use_count: (r.use_count as number) ?? 0,
  };
}

/** 보드용 — 켜진 세트(자주 쓰는 순 정렬은 화면에서) */
export async function listPresets(): Promise<{ ok: true; presets: ConsultPreset[] } | (Fail & { sqlMissing?: boolean })> {
  const institutionId = await getMyInstitutionId();
  if (!institutionId) return { ok: false, message: "기관 정보를 찾을 수 없습니다." };
  // getMyInstitutionId = 로그인 + 멤버십 확인 끝 → 그 기관 것만 서버 키로 읽는다(쓰기와 같은 길)
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("consult_presets")
    .select(COLS)
    .eq("institution_id", institutionId)
    .eq("active", true)
    .order("display_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return { ok: false, message: "상담 세트를 불러오지 못했어요.", sqlMissing: /consult_presets/.test(error.message) };
  const rows = data ?? [];
  const assets = await resolveAssets([...new Set(rows.flatMap((r) => (r.asset_ids as string[] | null) ?? []))]);
  return { ok: true, presets: rows.map((r) => toPreset(r, assets)) };
}

export async function listPresetsForManage(): Promise<ConsultPreset[]> {
  const g = await requireFeature(FEATURES.CONSULT_ASSETS_MANAGE);
  if (!g.ok) return [];
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("consult_presets")
    .select(COLS)
    .eq("institution_id", g.institutionId)
    .order("display_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return [];
  const rows = data ?? [];
  const assets = await resolveAssets([...new Set(rows.flatMap((r) => (r.asset_ids as string[] | null) ?? []))]);
  return rows.map((r) => toPreset(r, assets));
}

export type PresetInput = {
  id?: string;
  group_name: string;
  title: string;
  body: string;
  asset_ids: string[];
  video_links: { title: string; url: string }[];
  caution: string;
  active?: boolean;
};

export async function savePreset(input: PresetInput): Promise<{ ok: true; preset: ConsultPreset } | Fail> {
  const g = await requireFeature(FEATURES.CONSULT_ASSETS_MANAGE);
  if (!g.ok) return g;
  const title = input.title.trim().slice(0, 60);
  if (!title) return { ok: false, message: "세트 이름을 넣어 주세요." };
  const row = {
    institution_id: g.institutionId,
    group_name: input.group_name.trim().slice(0, 20),
    title,
    body: input.body.trim().slice(0, 4000),
    asset_ids: [...new Set(input.asset_ids)].slice(0, 12),
    video_links: input.video_links
      .map((v) => ({ title: (v.title || "").trim().slice(0, 60) || "영상", url: (v.url || "").trim() }))
      .filter((v) => /^https:\/\//.test(v.url))
      .slice(0, 4),
    caution: input.caution.trim().slice(0, 3000),
    active: input.active !== false,
    updated_at: new Date().toISOString(),
  };
  const admin = createAdminSupabaseClient();
  const q = input.id
    ? admin.from("consult_presets").update(row).eq("id", input.id).eq("institution_id", g.institutionId)
    : admin.from("consult_presets").insert({ ...row, created_by: g.userId });
  const { data, error } = await q.select(COLS).single();
  if (error || !data) {
    return { ok: false, message: /consult_presets/.test(error?.message ?? "") ? "새 기능 SQL을 먼저 실행해 주세요(spec 045)." : `저장 실패: ${error?.message ?? ""}` };
  }
  revalidatePath("/settings");
  return { ok: true, preset: toPreset(data, await resolveAssets(row.asset_ids)) };
}

export async function deletePreset(id: string): Promise<{ ok: true } | Fail> {
  const g = await requireFeature(FEATURES.CONSULT_ASSETS_MANAGE);
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  const { error } = await admin.from("consult_presets").delete().eq("id", id).eq("institution_id", g.institutionId);
  return error ? { ok: false, message: error.message } : { ok: true };
}

export async function reorderPresets(ids: string[]): Promise<{ ok: true } | Fail> {
  const g = await requireFeature(FEATURES.CONSULT_ASSETS_MANAGE);
  if (!g.ok) return g;
  const admin = createAdminSupabaseClient();
  await Promise.all(ids.map((id, i) => admin.from("consult_presets").update({ display_order: i }).eq("id", id).eq("institution_id", g.institutionId)));
  return { ok: true };
}

/** 보드에서 썼다 — 자주 쓰는 세트 순서용(비차단) */
export async function bumpPresetUse(id: string): Promise<void> {
  try {
    const institutionId = await getMyInstitutionId();
    if (!institutionId) return;
    const admin = createAdminSupabaseClient();
    const { data } = await admin.from("consult_presets").select("use_count").eq("id", id).eq("institution_id", institutionId).maybeSingle();
    if (!data) return;
    await admin.from("consult_presets").update({ use_count: ((data.use_count as number) ?? 0) + 1 }).eq("id", id);
  } catch {
    /* 비차단 */
  }
}
