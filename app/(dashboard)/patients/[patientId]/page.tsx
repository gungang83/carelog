import Link from "next/link";
import { getPatientById } from "@/app/actions/patients";
import { getConsultationsByPatientId, searchConsultations } from "@/app/actions/consultations";
import { getPatientPortalStatus } from "@/app/actions/patient-status";
import { PatientConsultations } from "@/components/patients/patient-consultations";
import { PatientOralExams } from "@/components/patients/patient-oral-exams";
import { PatientEditForm } from "@/components/patient-edit-form";
import { PatientPortalStatus } from "@/components/patient/patient-portal-status";
import { PatientContacts } from "@/components/patients/patient-contacts";
import { NamePatientHeaderAction } from "@/components/patients/name-patient";
import { isPlaceholderName } from "@/lib/care/mask";
import { formatPhoneForList } from "@/lib/patient-search";
import { formatResidentNoForList } from "@/lib/rrn-core";

type PageProps = {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ edit?: string }>;
};

export default async function PatientConsultationPage({
  params,
  searchParams,
}: PageProps) {
  const { patientId } = await params;
  const { edit } = await searchParams;

  if (!patientId || patientId.trim() === "" || patientId === "undefined") {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-red-600">
          환자 ID가 올바르지 않습니다: {String(patientId)}
        </p>
        <Link href="/" className="mt-4 inline-block text-sky-700 underline">
          처음으로
        </Link>
      </div>
    );
  }

  let patientIdBigint: bigint;
  try {
    patientIdBigint = BigInt(patientId);
  } catch {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-red-600">
          환자 ID 숫자 변환 실패: {String(patientId)}
        </p>
        <Link href="/" className="mt-4 inline-block text-sky-700 underline">
          처음으로
        </Link>
      </div>
    );
  }

  const res = await getPatientById(String(patientIdBigint));

  if (!res.ok) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-red-600">{res.message}</p>
        <Link href="/" className="mt-4 inline-block text-sky-700 underline">
          처음으로
        </Link>
      </div>
    );
  }

  const { patient } = res;
  // 상담 기록 = 홈과 같은 카드 데이터(searchConsultations) + 이전 방식 데이터(이미지 첨부·임시저장)
  const [cardRes, consultRes, portalStatusRes] = await Promise.all([
    searchConsultations({ patientId: String(patient.id), status: "all", limit: 100 }),
    getConsultationsByPatientId(patient.id),
    getPatientPortalStatus(patient.id),
  ]);

  const consultations = consultRes.ok ? consultRes.consultations : [];
  const cardRows = cardRes.ok ? cardRes.rows : [];
  const portalStatus = portalStatusRes.ok
    ? portalStatusRes.status
    : { isActive: false, linkedAt: null, consentAt: null, smsHistory: [] };
  const phoneMasked = formatPhoneForList(patient.phone);
  const rrnMasked = formatResidentNoForList(patient.resident_no);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 pb-16">
      <div className="flex items-center gap-4">
        <Link
          href="/"
          className="text-sm font-medium text-sky-700 underline-offset-4 hover:underline"
        >
          ← 환자 검색
        </Link>
      </div>

      <header className="rounded-2xl border border-sky-100 bg-white px-6 py-5 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-sky-600">
          상담 기록
        </p>
        {isPlaceholderName(patient.name) ? (
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-slate-900">이름 미지정</h1>
            <NamePatientHeaderAction patientId={String(patient.id)} last4={patient.name.replace(/\D/g, "")} />
          </div>
        ) : (
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            {patient.name}
          </h1>
        )}
        <p className="mt-1 text-sm text-slate-600">
          {patient.chart_no ? `차트번호 ${patient.chart_no}` : "차트번호 없음"}
          {phoneMasked ? ` · ${phoneMasked}` : " · 연락처 없음"}
          {rrnMasked ? ` · 주민번호: ${rrnMasked}` : ""}
        </p>
      </header>

      <PatientEditForm patient={patient} initialOpen={edit === "1"} />

      {/* 상담 기록 — 홈과 같은 카드·같은 상담보드(저장하면 이 환자에게 바로 연결) */}
      <section className="rounded-2xl border border-sky-100 bg-white p-6 shadow-sm shadow-sky-100/60">
        <PatientConsultations
          patientId={String(patient.id)}
          patientName={patient.name}
          rows={cardRows}
          legacy={consultations}
          hasMore={cardRes.ok ? cardRes.hasMore : false}
        />
      </section>

      {/* spec 040 — 잇몸 기록(치주 차트) 회차 — 상담 없이도 시작 가능 */}
      <section className="rounded-2xl border border-rose-100 bg-white p-6 shadow-sm shadow-rose-100/60">
        <PatientOralExams patientId={String(patient.id)} patientName={patient.name} />
      </section>

      {/* spec 046 — 케어를 같이 받을 가족·보호자(동의 기록) */}
      <section className="rounded-2xl border border-sky-100 bg-white p-6 shadow-sm shadow-sky-100/60">
        <PatientContacts patientId={String(patient.id)} patientName={patient.name} />
      </section>

      <section className="rounded-2xl border border-sky-100 bg-white p-6 shadow-sm shadow-sky-100/60">
        <p className="mb-4 text-xs font-medium uppercase tracking-wide text-sky-600">
          환자 포털
        </p>
        <PatientPortalStatus
          patientId={patient.id}
          phone={patient.phone}
          hasRrn={!!patient.resident_no}
          status={portalStatus}
        />
      </section>
    </div>
  );
}
