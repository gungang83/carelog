-- spec 046 — 케어 받는 사람 늘리기: 가족·보호자 · 직원 · 외부 연락처 · 받는 사람 명단 · 사람마다 따로 링크
--   모든 새 테이블은 RLS 켬. 읽기 정책은 환자 연락처(멤버)만, 나머지는 서버액션(service_role) 전용.

-- ① 이 환자의 가족·보호자 — 연락처마다 환자 동의(제3자 제공) 기록
create table if not exists public.patient_contacts (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  patient_id     bigint not null references public.patient(id) on delete cascade,
  name           text not null default '',
  phone          text not null,                                   -- 숫자만
  relation       text not null default 'guardian'
                 check (relation in ('guardian', 'spouse', 'child', 'parent', 'sibling', 'other')),
  always         boolean not null default false,                  -- 늘 같이 받기
  consent_at     timestamptz,
  consent_method text check (consent_method in ('self_kiosk', 'staff', 'guardian')),
  consent_by     uuid references auth.users(id),
  active         boolean not null default true,                   -- 끄기 = 동의 철회
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (patient_id, phone)
);
create index if not exists idx_patient_contacts_patient on public.patient_contacts(patient_id, active);
alter table public.patient_contacts enable row level security;
drop policy if exists "member reads patient contacts" on public.patient_contacts;
create policy "member reads patient contacts" on public.patient_contacts
  for select to authenticated
  using (institution_id in (select public.my_institution_ids()));

-- ② 병원 외부 연락처 — 협진 병원·기공소 등(명단에 넣을 수 있는 병원 밖 번호)
create table if not exists public.care_contacts (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  name           text not null default '',
  phone          text not null,
  memo           text not null default '',
  opted_out      boolean not null default false,                  -- 받지 않음
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, phone)
);
alter table public.care_contacts enable row level security;

-- ③ 받는 사람 명단(프리셋) — 직원 + 외부 연락처 묶음
create table if not exists public.care_recipient_lists (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  name           text not null,
  description    text not null default '',
  always         boolean not null default false,                  -- 늘 같이 받기(직원만 있는 명단만)
  display_order  integer not null default 0,
  used_at        timestamptz,
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, name)
);
alter table public.care_recipient_lists enable row level security;

create table if not exists public.care_recipient_list_members (
  id          uuid primary key default gen_random_uuid(),
  list_id     uuid not null references public.care_recipient_lists(id) on delete cascade,
  member_type text not null check (member_type in ('staff', 'contact')),
  user_id     uuid references auth.users(id) on delete cascade,
  contact_id  uuid references public.care_contacts(id) on delete cascade,
  created_at  timestamptz not null default now(),
  check ((member_type = 'staff' and user_id is not null) or (member_type = 'contact' and contact_id is not null))
);
create unique index if not exists uq_list_member_staff on public.care_recipient_list_members(list_id, user_id) where user_id is not null;
create unique index if not exists uq_list_member_contact on public.care_recipient_list_members(list_id, contact_id) where contact_id is not null;
alter table public.care_recipient_list_members enable row level security;

-- ④ 보낸 한 사람 한 줄 — 사람마다 따로 링크(끄기·열람을 사람별로)
create table if not exists public.care_recipients (
  id                 uuid primary key default gen_random_uuid(),
  share_id           uuid not null references public.patient_shares(id) on delete cascade,
  institution_id     uuid not null references public.institutions(id) on delete cascade,
  kind               text not null check (kind in ('patient', 'family', 'staff', 'contact')),
  name               text not null default '',
  relation           text,
  phone              text,                                         -- 숫자(서버 안에서만) · 직원 알림은 null
  user_id            uuid references auth.users(id) on delete set null,
  patient_contact_id uuid references public.patient_contacts(id) on delete set null,
  contact_id         uuid references public.care_contacts(id) on delete set null,
  token              text,                                         -- null = 링크 꺼짐(본인은 patient_shares.share_token)
  link_expires_at    timestamptz,
  channel            text not null default 'sms' check (channel in ('sms', 'push')),
  status             text not null default 'sent' check (status in ('sent', 'failed', 'skipped')),
  error              text,
  consent_method     text,
  consent_at         timestamptz,
  created_by         uuid references auth.users(id),
  sent_at            timestamptz,
  first_viewed_at    timestamptz,
  last_viewed_at     timestamptz,
  view_count         integer not null default 0,
  created_at         timestamptz not null default now()
);
create index if not exists idx_care_recipients_share on public.care_recipients(share_id);
create unique index if not exists uq_care_recipients_token on public.care_recipients(token) where token is not null;
alter table public.care_recipients enable row level security;

-- 받는 사람별 열람(기기·하루 1회, 해시만)
create table if not exists public.care_recipient_views (
  recipient_id uuid not null references public.care_recipients(id) on delete cascade,
  day          date not null,
  device       text not null,
  created_at   timestamptz not null default now(),
  primary key (recipient_id, day, device)
);
alter table public.care_recipient_views enable row level security;
