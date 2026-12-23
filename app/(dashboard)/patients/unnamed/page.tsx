import { UnnamedPatientsList } from "@/components/patients/unnamed-patients";

// spec 047 ② — 번호로만 먼저 등록한 환자(이름 미지정) 모아 보기
export default function UnnamedPatientsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-[22px] font-bold text-slate-900">이름 미지정 환자</h1>
      <p className="mb-5 mt-1 text-[14px] text-slate-500">체어에서 번호로만 먼저 케어를 보낸 분이에요. 이름을 넣거나, 이미 있는 환자와 같은 분이면 합쳐 주세요.</p>
      <UnnamedPatientsList />
    </div>
  );
}
