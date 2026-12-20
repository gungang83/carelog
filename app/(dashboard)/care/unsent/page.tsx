import { UnsentCareList } from "@/components/care/unsent-care";

// spec 045 §6 — 안 보낸 케어(마감 알림·슬랙 링크가 여는 곳)
export default function UnsentCarePage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-[22px] font-bold text-[#1F2328]">안 보낸 케어</h1>
      <p className="mb-5 mt-1 text-[14px] text-[#5B6470]">사진·세트·영상을 담았는데 아직 환자에게 보내지 않은 상담 기록이에요.</p>
      <UnsentCareList />
    </div>
  );
}
