import { redirect } from "next/navigation";
import Link from "next/link";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSuperAdmin } from "@/lib/admin";
import { getSmsAdminData, listPendingSenders } from "@/app/actions/sms-admin";
import { SmsDefaultSender } from "@/components/admin/sms-default-sender";

// 슈퍼어드민 — 문자 발신(케어로그 기본 발신번호).
export default async function AdminMessagingPage() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!isSuperAdmin(user.email)) redirect("/");

  const [r, pending] = await Promise.all([getSmsAdminData(), listPendingSenders()]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">문자 발신</h1>
          <p className="mt-1 text-sm text-slate-500">케어로그 기본 발신번호 — 병원 번호를 따로 고르지 않은 워크스페이스가 쓰는 번호입니다. (최고 관리자 전용)</p>
        </div>
        <Link href="/admin" className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50">
          ← 슈퍼어드민
        </Link>
      </div>
      {r.ok ? <SmsDefaultSender data={r.data} /> : <p className="text-sm text-red-600">{r.message}</p>}
      {/* spec 045 §7 — 병원이 넣었지만 솔라피에 아직 없는 번호 */}
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-800">등록 기다리는 병원 번호 {pending.length ? `· ${pending.length}` : ""}</h2>
        <p className="text-xs text-slate-500">솔라피 콘솔에서 발신번호로 등록하면, 병원이 설정에서 [다시 확인] → 테스트 문자로 마무리합니다.</p>
        {pending.length === 0 ? (
          <p className="py-3 text-center text-sm text-slate-400">기다리는 번호가 없어요.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {pending.map((p) => (
              <li key={`${p.institution}-${p.phone}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="font-semibold tabular-nums text-slate-800">{p.phone}</span>
                <span className="text-slate-600">{p.institution}</span>
                <span className="text-xs text-slate-400">{p.label}</span>
                <span className="ml-auto text-xs">
                  {p.registered === true ? <span className="text-emerald-700">솔라피 등록됨 — 병원 확인 대기</span> : p.registered === false ? <span className="text-amber-700">솔라피 미등록</span> : <span className="text-slate-400">확인 못함</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
