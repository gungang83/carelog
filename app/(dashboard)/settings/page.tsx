import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getMyInstitution, getMyInstitutionPlan } from "@/lib/auth/institution";
import { PlanSection } from "@/components/settings/plan-section";
import { getStaffList } from "@/app/actions/admin";
import { getMyPatientLinkStatus } from "@/app/actions/patient-portal";
import { getChairs } from "@/app/actions/chairs";
import { getClinicMembers } from "@/app/actions/clinic-members";
import { StaffList } from "@/components/settings/staff-list";
import { StaffInviteForm } from "@/components/settings/staff-invite-form";
import { InstitutionNameForm } from "@/components/settings/institution-name-form";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { PatientAccountLink } from "@/components/settings/patient-account-link";
import { ChairSettings } from "@/components/settings/chair-settings";
import { ClinicMemberSettings } from "@/components/settings/clinic-member-settings";
import { ConsultAssetsManager } from "@/components/settings/consult-assets-manager";
import { listConsultAssetsForManage } from "@/app/actions/consult-assets";
import { TreatmentItemsManager } from "@/components/settings/treatment-items-manager";
import { listTreatmentItemsForManage } from "@/app/actions/treatment-items";
import { ConsultSafetySettings } from "@/components/settings/consult-safety-settings";
import { PatientMessageSettings } from "@/components/settings/patient-message-settings";
import { SmsSendersSettings } from "@/components/settings/sms-senders-settings";
import { getSmsSenders } from "@/app/actions/sms-sender";
import { MessengerSettings } from "@/components/settings/messenger-settings";
import { getMessengerState } from "@/app/actions/messenger";
import { CareSettings } from "@/components/settings/care-settings";
import { CareRecipientListsSettings } from "@/components/settings/care-recipient-lists-settings";
import { ConsultPresetsManager } from "@/components/settings/consult-presets-manager";
import { getConsultSettings } from "@/app/actions/consult-settings";
import {
  CollapsibleSection,
  SettingsGroupHeader,
} from "@/components/settings/collapsible-section";
import { listCategoriesForManage } from "@/app/actions/consult-assets";
import { getMyFeatureMap } from "@/lib/auth/feature-gate";
import { FEATURES } from "@/lib/permissions";
import { listMemberFeaturePermissions } from "@/app/actions/permissions";
import { FeaturePermissionsManager } from "@/components/settings/feature-permissions-manager";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ slack?: string }> }) {
  const { slack: slackResult } = await searchParams;
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const institutionData = await getMyInstitution();
  if (!institutionData) redirect("/onboarding");

  const { institution, role } = institutionData;

  const isOwnerOrAdmin = role === "owner" || role === "admin";

  const [staffResult, patientLinkStatus, chairs, clinicMembers, plan] = await Promise.all([
    isOwnerOrAdmin ? getStaffList() : Promise.resolve(null),
    getMyPatientLinkStatus(),
    isOwnerOrAdmin ? getChairs() : Promise.resolve([]),
    isOwnerOrAdmin ? getClinicMembers() : Promise.resolve([]),
    getMyInstitutionPlan(),
  ]);
  const consultSettings = await getConsultSettings();
  // spec 029 — 기능 권한(개인 오버라이드 포함) 기반 노출: staff도 개인 허용이면 관리 섹션이 보인다
  const featureMap = await getMyFeatureMap();
  const canManageAssets = featureMap[FEATURES.CONSULT_ASSETS_MANAGE] === true;
  const canManageItems = featureMap[FEATURES.TREATMENT_ITEMS_MANAGE] === true;
  const [consultAssets, assetCategories, treatmentItems] = await Promise.all([
    canManageAssets ? listConsultAssetsForManage() : Promise.resolve([]),
    canManageAssets ? listCategoriesForManage() : Promise.resolve([]),
    canManageItems ? listTreatmentItemsForManage() : Promise.resolve([]),
  ]);
  const permissionRows = isOwnerOrAdmin ? await listMemberFeaturePermissions() : [];
  const [smsSenders, messenger] = isOwnerOrAdmin ? await Promise.all([getSmsSenders(), getMessengerState()]) : [null, null];
  const members = staffResult?.ok ? staffResult.members : [];

  return (
    <div className="mx-auto max-w-3xl space-y-3 px-4 py-10 sm:px-6">
      <div className="pb-2">
        <h1 className="text-2xl font-bold text-slate-900">설정</h1>
        <p className="mt-1 text-sm text-slate-500">{institution.name}</p>
      </div>

      {/* 세션 66 — EO spec-054 설정 IA 벤치마킹: 성격 기준 그룹 + 접이식 섹션(제목·부제 스캔) */}

      <SettingsGroupHeader emoji="🙋" title="내 설정" desc="내 알림과 내 상담 기록" />

      <CollapsibleSection emoji="🔔" title="알림" subtitle="웹 푸시 · 알림 수신 설정">
        <NotificationSettings />
      </CollapsibleSection>

      <CollapsibleSection
        emoji="📂"
        title="내 상담 기록"
        subtitle="내 환자 계정과 연결해 상담 기록 직접 받아보기"
      >
        <PatientAccountLink initialLinked={patientLinkStatus.ok && patientLinkStatus.linked} />
      </CollapsibleSection>

      {(isOwnerOrAdmin || canManageAssets || canManageItems) && (
        <>
          <SettingsGroupHeader
            emoji="🩺"
            title="상담 운영"
            desc="체어 · 참여자 · 상담 자료 · 견적 · 안전망"
          />

          {isOwnerOrAdmin && (
          <CollapsibleSection emoji="🪑" title="체어 관리" subtitle="체어 추가 · 이름 변경 · 사용 여부">
            <ChairSettings initialChairs={chairs} />
          </CollapsibleSection>
          )}

          {isOwnerOrAdmin && (
          <CollapsibleSection
            emoji="🧑‍⚕️"
            title="멤버(참여자) 관리"
            subtitle="상담 참여자 선택에 쓰는 우리 기관 명단"
          >
            <ClinicMemberSettings initialMembers={clinicMembers} />
          </CollapsibleSection>
          )}

          {canManageAssets && (
            <CollapsibleSection
              emoji="📚"
              title="상담 자료"
              subtitle="카테고리 구성(Library에서 골라 담기) + 우리 기관 Library 관리"
            >
              <ConsultAssetsManager initialAssets={consultAssets} initialCategories={assetCategories} />
            </CollapsibleSection>
          )}

          {canManageAssets && (
            <CollapsibleSection
              emoji="🧺"
              title="상담 세트"
              subtitle="이야기 · 설명 자료 · 영상 · 주의사항을 한 묶음으로 — 보드에서 한 번에 담기"
            >
              <ConsultPresetsManager assets={consultAssets} />
            </CollapsibleSection>
          )}

          {canManageItems && (
            <CollapsibleSection
              emoji="₩"
              title="치료 항목 · 수가"
              subtitle="'₩ 견적' 빌더 프리셋 — 단가는 참고값, 견적마다 수정 가능"
            >
              <TreatmentItemsManager initialItems={treatmentItems} />
            </CollapsibleSection>
          )}

          {isOwnerOrAdmin && (
          <CollapsibleSection
            emoji="🛟"
            title="상담 안전망"
            subtitle="녹음 방치 감지 경고 · 자동 저장 기준"
          >
            <ConsultSafetySettings initial={consultSettings} />
          </CollapsibleSection>
          )}

          {isOwnerOrAdmin && (
          <CollapsibleSection
            id="send"
            emoji="📩"
            title="환자에게 보내기"
            subtitle="케어 이름 · 보내는 번호 · 받는 사람 명단 · 안 보낸 케어 알림 · 슬랙"
            defaultOpen={!!slackResult}
          >
            <CareSettings initial={consultSettings} institutionName={institution.name} slackConnected={!!messenger?.slack} />
            {smsSenders && <SmsSendersSettings initial={smsSenders} />}
            <CareRecipientListsSettings />
            <PatientMessageSettings initial={consultSettings} />
            {messenger && <MessengerSettings initial={messenger} result={slackResult} />}
          </CollapsibleSection>
          )}

          {isOwnerOrAdmin && (<>
          <SettingsGroupHeader emoji="👥" title="직원 · 권한" desc="계정 권한 · 활성화 · 초대 · 기능 권한" />

          <CollapsibleSection
            emoji="👤"
            title="직원 관리"
            subtitle={`계정 ${members.length}명 — 권한 변경 · 활성화 · 초대`}
          >
            <StaffList members={members} currentUserId={user.id} currentRole={role} />
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-semibold text-slate-700">직원 초대</h3>
              <StaffInviteForm />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            emoji="🔑"
            title="기능 권한"
            subtitle="직원별 기능 접근 — 기본값(역할) 위에 개인별 허용/차단"
          >
            <FeaturePermissionsManager initialRows={permissionRows} />
          </CollapsibleSection>
          </>)}
        </>
      )}

      <SettingsGroupHeader emoji="🏥" title="기관 · 요금" desc="기관 정보 · 플랜 · 사용 리포트" />

      {role === "owner" && (
        <CollapsibleSection emoji="🏷" title="기관 프로필" subtitle="기관 이름 변경 (대표 전용)">
          <InstitutionNameForm currentName={institution.name} />
        </CollapsibleSection>
      )}

      <CollapsibleSection emoji="💳" title="요금제" subtitle={`현재 플랜 확인`}>
        <PlanSection currentPlan={plan} />
      </CollapsibleSection>

      {isOwnerOrAdmin && (
        <a
          href="/reports/daily/today"
          className="flex items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3.5 transition hover:bg-sky-100"
        >
          <div className="flex items-center gap-3">
            <span className="text-base">📊</span>
            <div>
              <p className="text-sm font-semibold text-sky-800">일일 사용 리포트</p>
              <p className="mt-0.5 text-xs text-sky-600">
                화면 사용·AI 사용량을 직원·기능별로 — 매일 아침 알림으로도 받아요
              </p>
            </div>
          </div>
          <span className="shrink-0 text-sky-600">→</span>
        </a>
      )}

      {!isOwnerOrAdmin && (
        <p className="px-1 pt-3 text-xs text-slate-400">
          현재 역할: 직원 — 상담 운영·직원 관리 설정은 기관 대표 또는 관리자에게 보입니다.
        </p>
      )}
    </div>
  );
}
