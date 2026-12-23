// spec 045 §9-6 — 환자 앞 화면 가림: 이름 가운데(송*현 · 송* · 남궁*희), 번호 가운데(010-****-1431).
// 번호만 받고 이름 없이 등록한 분 = "고객님(1431)". 가리면 "고**"처럼 실제 성씨로 보여 헷갈리므로 "이름 미지정"으로.
export const UNNAMED = "이름 미지정";
export const isPlaceholderName = (name: string | null | undefined): boolean => /^고객님\(\d{4}\)$/.test((name || "").trim());
/** 환자에게 보이는 이름 — 임시 이름이면 빈 글자(문구에서 "환자분"으로) */
export const realName = (name: string | null | undefined): string => (isPlaceholderName(name) ? "" : (name || "").trim());

/** 가린 이름 + 님 — 이름 미지정이면 "환자분" */
export const nim = (masked: string | null | undefined): string => (!masked || masked === UNNAMED ? "환자분" : `${masked}님`);

export function maskMiddle(name: string): string {
  const n = (name || "").trim();
  if (isPlaceholderName(n)) return UNNAMED;
  if (n.length <= 1) return n;
  if (n.length === 2) return `${n[0]}*`;
  return `${n[0]}${"*".repeat(n.length - 2)}${n[n.length - 1]}`;
}

export function maskPhone(raw: string | null | undefined): string {
  const d = (raw || "").replace(/\D/g, "");
  if (d.length < 8) return "";
  return `${d.slice(0, 3)}-****-${d.slice(-4)}`;
}
