"use client";

// spec 045 §9 — 케어 화면 공용: 선 아이콘(1.6px · 둥근 끝) · 바탕 · 버튼.
//   색 역할: 파랑 #1D5F99 = 직원 조작 · 테라코타 #B04B32 = 환자에게 가는 것. 화면에 이모지는 쓰지 않는다.
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const C = {
  ground: "#F6F5F2",
  line: "#E4E2DC",
  ink: "#1F2328",
  muted: "#5B6470",
  staff: "#1D5F99",
  staffTint: "#F4F8FC",
  care: "#B04B32",
  careDeep: "#8E3A25",
  careTint: "#FDF7F4",
  careTint2: "#FBF0EB",
  ok: "#2F6B2C",
  wait: "#8A5A0A",
};

type IconName =
  | "phone"
  | "user"
  | "check"
  | "back"
  | "close"
  | "send"
  | "image"
  | "play"
  | "alert"
  | "clock"
  | "link"
  | "share"
  | "hash"
  | "layers"
  | "erase"
  | "chev"
  | "eye"
  | "plus";

const PATHS: Record<IconName, ReactNode> = {
  phone: <path d="M6.5 3.5h3l1.5 4-2 1.2a10 10 0 0 0 4.3 4.3l1.2-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 4.5 5.5a2 2 0 0 1 2-2Z" />,
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </>
  ),
  check: <path d="m5 12.5 4.2 4.2L19 7" />,
  back: <path d="M14.5 5.5 8 12l6.5 6.5" />,
  chev: <path d="M9.5 5.5 16 12l-6.5 6.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  send: <path d="M4 11.5 20 4l-6.5 16-2.6-6.9L4 11.5Z" />,
  image: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4.5 17.5 5-4.5 3.5 3 2.5-2 4 3.5" />
    </>
  ),
  play: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="3" />
      <path d="m10.5 9.5 4 2.5-4 2.5v-5Z" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4 21 19.5H3L12 4Z" />
      <path d="M12 10v4M12 16.8v.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  link: <path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" />,
  share: (
    <>
      <path d="M12 4v11M7.5 8.5 12 4l4.5 4.5" />
      <path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" />
    </>
  ),
  hash: <path d="M9.5 4 8 20M16 4l-1.5 16M4.5 9h15M4 15h15" />,
  layers: (
    <>
      <path d="m12 4 8.5 4.5L12 13 3.5 8.5 12 4Z" />
      <path d="m3.5 12.5 8.5 4.5 8.5-4.5" />
      <path d="m3.5 16.5 8.5 4.5 8.5-4.5" />
    </>
  ),
  erase: (
    <>
      <path d="M9 5.5h10.5v13H9L3.5 12 9 5.5Z" />
      <path d="m12 9.5 5 5M17 9.5l-5 5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
};

export function Icon({ name, size = 18, className, strokeWidth = 1.6 }: { name: IconName; size?: number; className?: string; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {PATHS[name]}
    </svg>
  );
}

/** 보드 위에 뜨는 큰 창(포털) — z는 보드(50)·그리기 위 */
export function Sheet({
  onClose,
  children,
  wide = false,
  label,
  full = false,
}: {
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  label: string;
  full?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-stretch justify-center bg-[#1F2328]/45 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={label}>
      <div
        className={`relative flex w-full flex-col overflow-hidden bg-[#F6F5F2] text-[#1F2328] shadow-2xl sm:rounded-2xl ${
          full ? "h-full max-w-none sm:h-[min(92vh,900px)] sm:max-w-6xl" : wide ? "max-h-full sm:max-h-[92vh] sm:max-w-5xl" : "max-h-full sm:max-h-[92vh] sm:max-w-xl"
        }`}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function SheetHead({ title, sub, onClose, right }: { title: string; sub?: ReactNode; onClose: () => void; right?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-[#E4E2DC] bg-white px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="truncate text-[17px] font-bold">{title}</h2>
        {sub && <p className="truncate text-[12.5px] text-[#5B6470]">{sub}</p>}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {right}
        <button
          type="button"
          onClick={onClose}
          aria-label="닫기"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-[#5B6470] hover:bg-[#F6F5F2]"
        >
          <Icon name="close" size={20} />
        </button>
      </div>
    </div>
  );
}

/** 켜기·끄기 스위치(보기 좋은 44px 터치) */
export function Switch({ on, onChange, label, tone = "care" }: { on: boolean; onChange: (v: boolean) => void; label: string; tone?: "care" | "staff" }) {
  const color = tone === "care" ? C.care : C.staff;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="flex h-11 w-14 shrink-0 items-center justify-center"
    >
      <span className="relative inline-block h-6 w-10 rounded-full transition-colors" style={{ background: on ? color : "#D3D0C8" }}>
        <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all" style={{ left: on ? 18 : 2 }} />
      </span>
    </button>
  );
}
