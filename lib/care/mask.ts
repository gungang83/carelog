// spec 045 §9-6 — 환자 앞 화면 가림: 이름 가운데(송*현 · 송* · 남궁*희), 번호 가운데(010-****-1431).
export function maskMiddle(name: string): string {
  const n = (name || "").trim();
  if (n.length <= 1) return n;
  if (n.length === 2) return `${n[0]}*`;
  return `${n[0]}${"*".repeat(n.length - 2)}${n[n.length - 1]}`;
}

export function maskPhone(raw: string | null | undefined): string {
  const d = (raw || "").replace(/\D/g, "");
  if (d.length < 8) return "";
  return `${d.slice(0, 3)}-****-${d.slice(-4)}`;
}
