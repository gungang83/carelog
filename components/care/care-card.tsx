// spec 045 §5-3 — 환자가 받는 "○○의 케어" 화면(서버·클라이언트 공용, 훅 없음).
//   테라코타 띠 + 명조 제목(편지 같은 느낌) · 칸이 비면 그 칸은 아예 그리지 않는다.
import type { CareDoc, CareSection } from "@/lib/care/doc";
import { youtubeThumb } from "@/lib/care/doc";

const serif = { fontFamily: "var(--font-care-serif), 'Gowun Batang', 'Nanum Myeongjo', 'AppleMyungjo', serif" };

function dateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" }).format(d);
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-[19px] font-bold text-[#1F2328]" style={serif}>
      {children}
    </h2>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <div className="space-y-2 text-[16px] leading-[1.75] text-[#33383E]">
      {lines.map((l, i) => (
        <p key={i}>{l.replace(/^[-·•]\s*/, "")}</p>
      ))}
    </div>
  );
}

function Section({ s, showTitle }: { s: CareSection; showTitle: boolean }) {
  return (
    <div>
      {showTitle && <p className="mb-1.5 text-[13px] font-semibold text-[#B04B32]">{s.title}</p>}
      <Lines lines={s.lines} />
    </div>
  );
}

export function CareCard({
  doc,
  patientName,
  sentAt,
  footer,
  compact = false,
}: {
  doc: CareDoc;
  patientName: string;
  sentAt: string;
  footer?: React.ReactNode;
  compact?: boolean;
}) {
  const block = compact ? "px-5 py-5" : "px-6 py-6";
  return (
    <article className="overflow-hidden bg-white text-[#1F2328]" style={{ fontFamily: "var(--font-care-sans), 'IBM Plex Sans KR', system-ui, sans-serif" }}>
      <header className={`border-b border-[#F0DDD3] bg-[#FBF0EB] ${compact ? "px-5 pb-6 pt-5" : "px-6 pb-8 pt-7"}`}>
        <p className="text-[13px] font-semibold tracking-wide text-[#8E3A25]">{doc.institutionName}</p>
        <p className="mt-5 text-[16px] text-[#5B4A43]">{patientName ? `${patientName}님을 위한` : "오늘의"}</p>
        <h1 className="mt-0.5 text-[32px] font-bold leading-tight text-[#1F2328]" style={serif}>
          {doc.careName}
        </h1>
        <p className="mt-2 text-[14px] text-[#8E7B72]">{dateLabel(sentAt)}</p>
      </header>

      <div className={`${block} border-b border-[#F1EFEA]`}>
        <p className="text-[16px] leading-[1.75] text-[#33383E]">
          오늘 {doc.institutionName}에서 나눈 이야기를 정리해 드려요. 궁금한 점이 생기면 언제든 편하게 물어봐 주세요.
        </p>
      </div>

      {doc.stories.length > 0 && (
        <section className={`${block} border-b border-[#F1EFEA]`}>
          <Heading>오늘 나눈 이야기</Heading>
          <div className="space-y-5">
            {doc.stories.map((s, i) => (
              <Section key={i} s={s} showTitle={doc.stories.length > 1 || s.title !== "오늘 나눈 이야기"} />
            ))}
          </div>
        </section>
      )}

      {doc.images.length > 0 && (
        <section className={`${block} border-b border-[#F1EFEA]`}>
          <Heading>함께 본 사진</Heading>
          <div className="space-y-3">
            {doc.images.map((u) => (
              <a key={u} href={u} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-[#EEEBE5] bg-[#F6F5F2]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt="상담 때 함께 본 사진" className="block w-full" loading="lazy" />
              </a>
            ))}
            <p className="text-[13px] text-[#8A919A]">사진을 누르면 크게 볼 수 있어요.</p>
          </div>
        </section>
      )}

      {doc.videos.length > 0 && (
        <section className={`${block} border-b border-[#F1EFEA]`}>
          <Heading>영상으로 한 번 더</Heading>
          <div className="space-y-3">
            {doc.videos.map((v) => {
              const thumb = youtubeThumb(v.url);
              return (
                <a key={v.url} href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border border-[#EEEBE5] p-2.5 hover:bg-[#FAF9F6]">
                  <span className="relative block h-[66px] w-[112px] shrink-0 overflow-hidden rounded-lg bg-[#2B2F33]">
                    {thumb && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumb} alt="" className="h-full w-full object-cover opacity-90" loading="lazy" />
                    )}
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90">
                        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="#B04B32" />
                        </svg>
                      </span>
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold leading-snug">{v.title}</span>
                    <span className="text-[13px] text-[#8A919A]">눌러서 보기</span>
                  </span>
                </a>
              );
            })}
          </div>
        </section>
      )}

      {doc.cautions.length > 0 && (
        <section className={`${block} border-b border-[#F1EFEA] bg-[#FDF7F4]`}>
          <Heading>꼭 지켜 주세요</Heading>
          <div className="space-y-5">
            {doc.cautions.map((s, i) => (
              <div key={i}>
                {s.title !== "꼭 지켜 주세요" && <p className="mb-1.5 text-[13px] font-semibold text-[#B04B32]">{s.title}</p>}
                <ol className="space-y-2 text-[16px] leading-[1.7] text-[#33383E]">
                  {s.lines.map((l, j) => (
                    <li key={j} className="flex gap-3">
                      <span className="mt-[3px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#E2C3B6] text-[12px] font-bold text-[#8E3A25]">{j + 1}</span>
                      <span>{l.replace(/^[-·•\d.)\s]+/, "")}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>
      )}

      {doc.estimate.length > 0 && (
        <section className={`${block} border-b border-[#F1EFEA]`}>
          <Heading>안내드린 치료비</Heading>
          {doc.estimate.map((s, i) => (
            <div key={i} className="rounded-xl bg-[#F6F5F2] p-4 text-[15px] leading-7 tabular-nums text-[#33383E]">
              {s.lines.map((l, j) => (
                <p key={j}>{l}</p>
              ))}
            </div>
          ))}
          <p className="mt-2 text-[12.5px] text-[#8A919A]">상담 때 안내드린 금액이에요. 치료 계획에 따라 달라질 수 있어요.</p>
        </section>
      )}

      {(doc.rx.length > 0 || doc.prescriptions.length > 0) && (
        <section className={`${block} border-b border-[#F1EFEA]`}>
          <Heading>집에서 쓰실 제품</Heading>
          {doc.prescriptions.length > 0 && (
            <ul className="mb-3 flex flex-wrap gap-2">
              {doc.prescriptions.map((p) => (
                <li key={p} className="rounded-full border border-[#E4E2DC] px-3 py-1.5 text-[14px]">
                  {p}
                </li>
              ))}
            </ul>
          )}
          {doc.rx.map((s, i) => (
            <Lines key={i} lines={s.lines} />
          ))}
        </section>
      )}

      {doc.memo.length > 0 && (
        <section className={`${block} border-b border-[#F1EFEA]`}>
          <Heading>함께 적어 둔 말</Heading>
          <Lines lines={doc.memo} />
        </section>
      )}

      {doc.contactPhone && (
        <div className={block}>
          <a
            href={`tel:${doc.contactPhone.replace(/\D/g, "")}`}
            className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#B04B32] text-[17px] font-bold text-white hover:bg-[#8E3A25]"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6.5 3.5h3l1.5 4-2 1.2a10 10 0 0 0 4.3 4.3l1.2-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 4.5 5.5a2 2 0 0 1 2-2Z" />
            </svg>
            {doc.institutionName}에 전화하기
          </a>
          <p className="mt-2 text-center text-[13px] tabular-nums text-[#8A919A]">{doc.contactPhone}</p>
        </div>
      )}

      {footer}
    </article>
  );
}
