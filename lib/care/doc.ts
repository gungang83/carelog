// spec 045 — "○○의 케어" 문서(순수 함수 · 서버·브라우저 공용).
//   상담 기록 본문(HTML)을 케어 항목으로 나눈다:
//     [케어 · 제목]        → 오늘 나눈 이야기 (환자에게 감, 기본 켬)
//     [주의사항 · 제목]    → 꼭 지켜 주세요   (기본 켬)
//     [치료비 견적 …]      → 안내드린 치료비   (기본 켬)
//     [치간칫솔 처방 …]    → 관리 제품        (기본 켬)
//     ▶ 제목 (영상): URL    → 영상             (기본 켬)
//     <img>                → 사진             (기본 켬)
//     그 밖의 글            → 직원 메모         (기본 끔 — 직원끼리 보려고 적은 말)
//   내부 표시([이어서 상담 — …] 등)는 어디에도 넣지 않는다.

import { htmlToLines, recordImages } from "@/lib/patient-share";

export type CareSection = { title: string; lines: string[] };
export type CareVideo = { title: string; url: string };

export type CareDoc = {
  v: 1;
  careName: string;
  institutionName: string;
  stories: CareSection[];
  images: string[];
  videos: CareVideo[];
  cautions: CareSection[];
  estimate: CareSection[];
  rx: CareSection[];
  prescriptions: string[];
  memo: string[];
  contactPhone: string;
};

export type CareParts = Omit<CareDoc, "v" | "careName" | "institutionName" | "contactPhone" | "prescriptions">;

export const CARE_LABEL = "케어";
export const CAUTION_LABEL = "주의사항";

const VIDEO_RE = /^▶\s*(.+?)\s*\(영상\)\s*:\s*(https?:\/\/\S+)\s*$/;
const INTERNAL_RE = /^(이어서 상담|상세 요약 추가|통역)/;
const SUMMARY_HEAD_RE = /상담 기록 요약|Carelog/i;

type Kind = "story" | "caution" | "estimate" | "rx" | "memo" | "skip";

function kindOf(label: string | null): Kind {
  if (!label) return "memo";
  if (label.startsWith(CARE_LABEL)) return "story";
  if (label.startsWith("주의")) return "caution";
  if (/치료비|견적/.test(label)) return "estimate";
  if (/처방|치간칫솔/.test(label)) return "rx";
  if (INTERNAL_RE.test(label)) return "skip";
  return "memo";
}

/** "[케어 · 치경부 파절]" → "치경부 파절" */
function titleOf(label: string, kind: Kind): string {
  const t = label.replace(/^(케어|주의사항|주의)\s*[·:—-]?\s*/, "").trim();
  if (kind === "story") return t || "오늘 나눈 이야기";
  if (kind === "caution") return t || "꼭 지켜 주세요";
  return label;
}

export function parseCareParts(html: string): CareParts {
  const out: CareParts = { stories: [], images: recordImages(html), videos: [], cautions: [], estimate: [], rx: [], memo: [] };
  let cur: { kind: Kind; section: CareSection | null } = { kind: "memo", section: null };
  for (const line of htmlToLines(html)) {
    const v = VIDEO_RE.exec(line);
    if (v) {
      if (!out.videos.some((x) => x.url === v[2])) out.videos.push({ title: v[1], url: v[2] });
      continue;
    }
    const m = /^\[([^\]]{1,60})\]\s*(.*)$/.exec(line);
    if (m && !/^\d+$/.test(m[1])) {
      // '이어서 상담' 구분 줄은 그 줄만 건너뛴다(아래는 새 상담 내용 → 직원 메모 쪽)
      if (/^이어서 상담/.test(m[1].trim())) {
        cur = { kind: "memo", section: null };
        continue;
      }
      const kind = kindOf(m[1].trim());
      const section: CareSection = { title: titleOf(m[1].trim(), kind), lines: m[2] ? [m[2]] : [] };
      cur = { kind, section };
      if (kind === "story") out.stories.push(section);
      else if (kind === "caution") out.cautions.push(section);
      else if (kind === "estimate") out.estimate.push(section);
      else if (kind === "rx") out.rx.push(section);
      else if (kind === "memo" && m[2]) out.memo.push(`${m[1]} ${m[2]}`.trim());
      else if (kind === "memo") out.memo.push(m[1]);
      continue;
    }
    if (cur.kind === "skip") continue;
    if (cur.kind === "memo" || !cur.section) {
      if (!cur.section && SUMMARY_HEAD_RE.test(line) && out.memo.length === 0) continue;
      out.memo.push(line);
      continue;
    }
    cur.section.lines.push(line);
  }
  return out;
}

/** 본문에 담을 것이 있는가(안 보낸 케어 판단 · 서버 쿼리와 같은 기준) */
export function hasCareContent(html: string): boolean {
  if (!html) return false;
  return /<img\s/i.test(html) || /\[케어\b|\[주의사항|\(영상\)\s*:/.test(html);
}

export type CareToggles = {
  stories: boolean;
  images: string[]; // 켠 사진 주소
  videos: boolean;
  cautions: boolean;
  estimate: boolean;
  rx: boolean;
  prescriptions: boolean;
  memo: boolean;
  contact: boolean;
};

export function defaultToggles(p: CareParts): CareToggles {
  return {
    stories: true,
    images: [...p.images],
    videos: true,
    cautions: true,
    estimate: true,
    rx: true,
    prescriptions: true,
    memo: false,
    contact: true,
  };
}

export function buildCareDoc(input: {
  parts: CareParts;
  toggles: CareToggles;
  careName: string;
  institutionName: string;
  prescriptions: string[];
  contactPhone: string;
}): CareDoc {
  const { parts: p, toggles: t } = input;
  return {
    v: 1,
    careName: input.careName,
    institutionName: input.institutionName,
    stories: t.stories ? p.stories : [],
    images: p.images.filter((u) => t.images.includes(u) && /^https:\/\//.test(u)),
    videos: t.videos ? p.videos.filter((x) => /^https:\/\//.test(x.url)) : [],
    cautions: t.cautions ? p.cautions : [],
    estimate: t.estimate ? p.estimate : [],
    rx: t.rx ? p.rx : [],
    prescriptions: t.prescriptions ? input.prescriptions : [],
    memo: t.memo ? p.memo : [],
    contactPhone: t.contact ? input.contactPhone : "",
  };
}

export function isCareEmpty(d: CareDoc): boolean {
  return (
    !d.stories.length &&
    !d.images.length &&
    !d.videos.length &&
    !d.cautions.length &&
    !d.estimate.length &&
    !d.rx.length &&
    !d.prescriptions.length &&
    !d.memo.length
  );
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 예전 화면·포털 목록용 HTML(patient_shares.content) */
export function careToHtml(d: CareDoc): string {
  const sec = (s: CareSection) => `<p><strong>${esc(s.title)}</strong></p>${s.lines.map((l) => `<p>${esc(l)}</p>`).join("")}`;
  return [
    ...d.stories.map(sec),
    ...d.images.map((u) => `<p><img src="${esc(u)}" alt=""></p>`),
    ...d.videos.map((v) => `<p>▶ ${esc(v.title)} (영상): ${esc(v.url)}</p>`),
    ...d.cautions.map(sec),
    ...d.estimate.map(sec),
    ...d.rx.map(sec),
    d.memo.length ? `<p><strong>함께 적어 둔 말</strong></p>${d.memo.map((l) => `<p>${esc(l)}</p>`).join("")}` : "",
  ].join("");
}

/** 유튜브 주소 → 썸네일(없으면 null) */
export function youtubeThumb(url: string): string | null {
  const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([A-Za-z0-9_-]{6,15})/.exec(url);
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : null;
}

/** 공개 링크에 실으면 안 되는 것(EO hasSketchLeak 패턴) — 휴대폰 번호·주민번호 모양 */
export function hasCareLeak(d: CareDoc): boolean {
  const s = JSON.stringify({ ...d, contactPhone: "" });
  return /01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/.test(s) || /\d{6}[-\s]?[1-4]\d{6}/.test(s);
}
