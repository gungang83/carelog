import { NameSuggest } from "@/components/care/name-suggest";
import type { Metadata } from "next";
import Link from "next/link";
import { openCareByToken } from "@/app/actions/care";
import { CareCard } from "@/components/care/care-card";
import { ShareBar } from "@/components/care/share-bar";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { isCareToken, careLinkUrl } from "@/lib/care/link";

type PageProps = { params: Promise<{ token: string }> };

export const dynamic = "force-dynamic";

// 미리보기(문자 앱·카카오톡)에는 병원 이름만 — 환자 이름·내용은 미리보기 서버로 보내지 않는다 · 검색 노출 금지
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  let title = "케어가 도착했어요";
  if (isCareToken(token)) {
    const admin = createAdminSupabaseClient();
    let { data } = await admin.from("patient_shares").select("title, institution_id").eq("share_token", token).maybeSingle();
    if (!data) {
      // spec 046 — 가족·외부 연락처가 받은 자기 링크
      const { data: rc } = await admin.from("care_recipients").select("share_id").eq("token", token).maybeSingle();
      if (rc) ({ data } = await admin.from("patient_shares").select("title, institution_id").eq("id", rc.share_id as string).maybeSingle());
    }
    if (data) {
      const { data: inst } = await admin.from("institutions").select("name").eq("id", data.institution_id as string).maybeSingle();
      title = `${(data.title as string) || "케어"}가 도착했어요${inst?.name ? ` · ${inst.name}` : ""}`;
    }
  }
  return {
    title,
    description: "오늘 나눈 이야기를 정리해 드려요",
    robots: { index: false, follow: false },
    openGraph: { title, description: "오늘 나눈 이야기를 정리해 드려요", siteName: "케어로그" },
  };
}

// spec 045 — 케어 링크(EO 굿샷 패턴): 링크를 가진 사람은 로그인 없이 · 기한이 지나면 로그인해서 계속 보기
export default async function CareLinkPage({ params }: PageProps) {
  const { token } = await params;
  const r = await openCareByToken(token);
  if (!r.ok && r.reason === "expired_shared") {
    return (
      <div className="flex min-h-screen items-center justify-center px-5">
        <div className="w-full max-w-sm rounded-2xl border border-[#E4E2DC] bg-white p-8 text-center">
          <h1 className="text-[20px] font-bold text-[#1F2328]">링크 기한이 지났어요</h1>
          <p className="mt-3 text-[15px] leading-7 text-[#5B6470]">다시 보시려면 병원에 요청해 주세요. 환자분 본인은 휴대폰 번호로 로그인해 언제든 볼 수 있어요.</p>
        </div>
      </div>
    );
  }
  if (!r.ok) {
    return (
      <div className="flex min-h-screen items-center justify-center px-5">
        <div className="w-full max-w-sm rounded-2xl border border-[#E4E2DC] bg-white p-8 text-center">
          <h1 className="text-[20px] font-bold text-[#1F2328]">{r.reason === "expired" ? "링크 기한이 지났어요" : "열 수 없는 링크예요"}</h1>
          <p className="mt-3 text-[15px] leading-7 text-[#5B6470]">
            {r.reason === "expired"
              ? "휴대폰 번호로 로그인하면 받은 케어를 언제든 다시 볼 수 있어요."
              : "링크가 꺼졌거나 새 링크로 바뀌었을 수 있어요. 휴대폰 번호로 로그인해 보세요."}
          </p>
          <Link href="/portal/login" className="mt-6 flex h-12 items-center justify-center rounded-xl bg-[#B04B32] text-[16px] font-bold text-white">
            휴대폰 번호로 로그인
          </Link>
        </div>
      </div>
    );
  }
  const { care } = r;
  return (
    <main className="mx-auto w-full max-w-[520px] pb-10 sm:py-8">
      <div className="overflow-hidden sm:rounded-3xl sm:border sm:border-[#E4E2DC] sm:shadow-[0_20px_60px_-30px_rgba(31,35,40,0.35)]">
        <CareCard
          doc={care.doc}
          patientName={care.patientName}
          sentAt={care.sentAt}
          footer={
            <>
              {care.askName && care.via === "patient" && <NameSuggest token={token} />}
              <ShareBar shareId={care.id} title={care.doc.careName} owner={care.owner} linkOn={care.linkOn} link={careLinkUrl(token)} />
              {care.via !== "patient" && (
                <p className="bg-[#FAF9F6] px-6 py-5 text-center text-[13.5px] leading-6 text-[#5B6470]">
                  이 안내는 {care.patientName ? `${care.patientName}님` : "환자분"}의 요청으로 보내 드렸어요.
                  <br />
                  그만 받으시려면 병원에 알려 주세요.
                </p>
              )}
              {!care.owner && care.via === "patient" && (
                <div className="bg-[#FAF9F6] px-6 py-5 text-center">
                  <p className="text-[14px] text-[#5B6470]">휴대폰 번호로 로그인하면 지난 케어를 모아 볼 수 있어요.</p>
                  <Link href="/portal/login" className="mt-3 inline-flex h-11 items-center rounded-xl border border-[#E4E2DC] bg-white px-5 text-[14px] font-semibold text-[#1F2328]">
                    받은 케어 모아 보기
                  </Link>
                </div>
              )}
            </>
          }
        />
      </div>
      <p className="mt-6 text-center text-[12px] text-[#A3A8AE]">케어로그로 보낸 상담 내용이에요</p>
    </main>
  );
}
