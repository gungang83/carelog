// spec 045 §3 — 상담 세트 타입 + 빈칸({치아} · {선택: a|b}) 다루기(순수 함수).
import { CARE_LABEL, CAUTION_LABEL } from "@/lib/care/doc";

export type PresetAsset = { id: string; title: string; image_url: string | null; kind: string; link_url: string | null };

export type ConsultPreset = {
  id: string;
  group_name: string;
  title: string;
  body: string;
  asset_ids: string[];
  assets: PresetAsset[];
  video_links: { title: string; url: string }[];
  caution: string;
  display_order: number;
  active: boolean;
  use_count: number;
};

export type Blank = { key: string; kind: "tooth" } | { key: string; kind: "choice"; options: string[] };
export type Segment = { kind: "text"; text: string } | { kind: "blank"; blank: Blank };

const BLANK_RE = /\{(치아|선택\s*:\s*([^}]+))\}/g;

export function presetSegments(body: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  let i = 0;
  for (const m of body.matchAll(BLANK_RE)) {
    if (m.index! > last) out.push({ kind: "text", text: body.slice(last, m.index) });
    const key = `b${i++}`;
    if (m[1] === "치아") out.push({ kind: "blank", blank: { key, kind: "tooth" } });
    else {
      const options = m[2].split("|").map((s) => s.trim()).filter(Boolean).slice(0, 6);
      out.push({ kind: "blank", blank: { key, kind: "choice", options } });
    }
    last = m.index! + m[0].length;
  }
  if (last < body.length) out.push({ kind: "text", text: body.slice(last) });
  return out;
}

export function presetBlanks(body: string): Blank[] {
  return presetSegments(body).flatMap((s) => (s.kind === "blank" ? [s.blank] : []));
}

/** 치아 번호 목록 → "16 · 17번" */
export function teethLabel(teeth: string[]): string {
  return teeth.length ? `${teeth.join(" · ")}번` : "";
}

/** 빈칸을 채운 문구. 안 채운 칸은 자연스럽게 비운다(치아 → "해당", 선택 → 첫 보기) */
export function fillPreset(body: string, values: Record<string, string>): string {
  return presetSegments(body)
    .map((s) => {
      if (s.kind === "text") return s.text;
      const v = values[s.blank.key];
      if (v) return s.blank.kind === "tooth" ? v.replace(/번$/, "") : v;
      return s.blank.kind === "tooth" ? "해당" : (s.blank.options[0] ?? "");
    })
    .join("");
}

/** 기록 본문에 넣을 글 줄(케어 블록 · 영상 줄 · 주의사항 블록) — 그림은 따로 넣는다 */
export function presetLines(p: ConsultPreset, values: Record<string, string>): { story: string[]; videos: string[]; caution: string[] } {
  const filled = fillPreset(p.body, values)
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const videos = [
    ...p.video_links.map((v) => `▶ ${v.title} (영상): ${v.url}`),
    ...p.assets.filter((a) => a.kind === "video_link" && a.link_url).map((a) => `▶ ${a.title} (영상): ${a.link_url}`),
  ];
  const cautionLines = p.caution
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  return {
    story: filled.length ? [`[${CARE_LABEL} · ${p.title}]`, ...filled] : [],
    videos,
    caution: cautionLines.length ? [`[${CAUTION_LABEL} · ${p.title}]`, ...cautionLines] : [],
  };
}

/** FDI 치아 번호(환자 기준) — 위: 18…11 21…28 / 아래: 48…41 31…38 */
export const FDI_UPPER = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];
export const FDI_LOWER = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
