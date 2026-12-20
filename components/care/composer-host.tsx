"use client";

// 케어 보내기 창을 화면 맨 위(대시보드 레이아웃)에 한 번만 띄운다.
//   카드 안에 두면 [번호로 연결] 뒤 목록이 새로 고쳐질 때(미연결 → 연결 기록으로 이동) 카드가 다시 그려지면서 창이 같이 닫혔다.
//   창은 열 때만 불러온다(목록 로딩에 영향 없음).
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const CareComposer = dynamic(() => import("@/components/care/care-composer").then((m) => m.CareComposer), { ssr: false });

type Req = { consultationId: string; onDone?: (sent: boolean) => void };
let open: ((r: Req) => void) | null = null;

export function openCareComposer(r: Req) {
  open?.(r);
}

export function CareComposerHost() {
  const [req, setReq] = useState<Req | null>(null);
  useEffect(() => {
    open = setReq;
    return () => {
      open = null;
    };
  }, []);
  if (!req) return null;
  const done = (sent: boolean) => {
    setReq(null);
    req.onDone?.(sent);
  };
  return <CareComposer key={req.consultationId} consultationId={req.consultationId} onClose={() => done(false)} onSent={() => done(true)} />;
}
