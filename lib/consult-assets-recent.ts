// spec 044 §7 — 최근 사용 상담 자료(이 브라우저 기억, 최대 12개). 서버 왕복 없음 → 상담보드에 바로 작은 썸네일.
//   자료 정보(제목·이미지 주소)를 함께 저장해 보드가 서버를 기다리지 않고 그린다. 픽커는 서버 목록과 대조해 지운 자료를 거른다.
import type { ConsultAsset } from "@/lib/consult-assets";

const KEY = "carelog_recent_assets_v2";
const OLD_KEY = "carelog_recent_assets"; // §6(id만) — 읽기 호환 안 함, 정리만
const MAX = 12;
export const RECENT_EVENT = "carelog:recent-assets";

export type RecentAsset = Pick<
  ConsultAsset,
  "id" | "institution_id" | "kind" | "title" | "category" | "image_url" | "link_url" | "caption"
>;

export function readRecentAssets(): RecentAsset[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is RecentAsset => !!x && typeof x.id === "string") : [];
  } catch {
    return [];
  }
}

export function pushRecentAsset(a: RecentAsset): void {
  try {
    const rec: RecentAsset = {
      id: a.id,
      institution_id: a.institution_id,
      kind: a.kind,
      title: a.title,
      category: a.category,
      image_url: a.image_url,
      link_url: a.link_url,
      caption: a.caption,
    };
    const next = [rec, ...readRecentAssets().filter((x) => x.id !== a.id)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    localStorage.removeItem(OLD_KEY);
    window.dispatchEvent(new Event(RECENT_EVENT));
  } catch {
    /* 저장 불가(사생활 모드 등) — 무시 */
  }
}

/** 지금 기관(과 Carelog 제공) 자료 중 삭제·숨김된 것을 최근 목록에서 뺀다. 다른 기관 자료는 그대로 둔다(기관 전환 대비). */
export function pruneRecentAssets(knownIds: Set<string>, institutionId: string | null): void {
  try {
    const cur = readRecentAssets();
    const mine = (x: RecentAsset) => x.institution_id === null || (!!institutionId && x.institution_id === institutionId);
    const next = cur.filter((x) => !mine(x) || knownIds.has(x.id));
    if (next.length !== cur.length) {
      localStorage.setItem(KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(RECENT_EVENT));
    }
  } catch {
    /* 무시 */
  }
}
