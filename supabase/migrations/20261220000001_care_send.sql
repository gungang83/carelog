-- spec 045 — "○○의 케어" 보내기: 상담 세트 · 숫자패드 환자 연결 · 케어 링크 · 안 보낸 케어 · 보내는 번호 여러 개 · 메신저(슬랙) 연결
--   모든 새 테이블은 RLS 켬 + 읽기는 멤버십(필요한 것만) / 쓰기는 서버액션(service_role) 전용.

-- ① 상담 세트 — 문구(빈칸 {치아} {선택: a|b}) + 자료 사진 + 영상 + 주의사항
create table if not exists public.consult_presets (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  group_name     text not null default '',
  title          text not null,
  body           text not null default '',
  asset_ids      uuid[] not null default '{}',
  video_links    jsonb not null default '[]'::jsonb,   -- [{title,url}]
  caution        text not null default '',
  display_order  integer not null default 0,
  active         boolean not null default true,
  use_count      integer not null default 0,
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists idx_consult_presets_inst on public.consult_presets(institution_id, active, display_order);
alter table public.consult_presets enable row level security;
drop policy if exists "member reads consult presets" on public.consult_presets;
create policy "member reads consult presets" on public.consult_presets
  for select to authenticated
  using (institution_id in (select public.my_institution_ids()));

-- ② 안 보낸 케어 — [안 보내도 돼요] 표시 · 알림 한 번만
alter table public.consultation add column if not exists care_skipped_at timestamptz;
alter table public.consultation add column if not exists care_nudged_at timestamptz;

-- ③ 숫자패드 환자 찾기 — 전화번호 뒤 4자리(형식이 섞여 있어 숫자만 뽑은 생성 칼럼)
alter table public.patient add column if not exists phone_last4 text
  generated always as (right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 4)) stored;
create index if not exists idx_patient_phone_last4 on public.patient(institution_id, phone_last4);

-- ④ 보내는 번호 여러 개 — 기본 하나, 테스트 문자로 확인된 번호(ready)만 발신. 등록 기다리는 번호는 pending.
create table if not exists public.institution_sms_senders (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  phone          text not null,                         -- 숫자만
  label          text not null default '',
  status         text not null default 'ready' check (status in ('ready', 'pending')),
  verified_at    timestamptz,
  is_default     boolean not null default false,
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now(),
  unique (institution_id, phone)
);
create unique index if not exists uq_sms_senders_default
  on public.institution_sms_senders(institution_id) where is_default;
alter table public.institution_sms_senders enable row level security;
-- 정책 0 — 서버액션 전용

-- 기존 병원 번호(테스트 확인된 것)를 목록으로 옮긴다(한 번만)
insert into public.institution_sms_senders (institution_id, phone, label, status, verified_at, is_default)
select id, regexp_replace(sms_sender_phone, '\D', '', 'g'), '병원 번호', 'ready', sms_sender_verified_at, true
from public.institutions
where sms_sender_phone is not null and sms_sender_verified_at is not null
on conflict (institution_id, phone) do nothing;

-- ⑤ 케어 링크(EO 굿샷 패턴) — 링크를 가진 사람은 열람(로그인 불필요), 끄기·새로 만들기 가능, 기한 지나면 로그인으로
alter table public.patient_shares add column if not exists kind text not null default 'note';      -- note(기존 안내) | care
alter table public.patient_shares add column if not exists care jsonb;                              -- 화면용 구조(이야기·사진·영상·주의·치료비·메모)
alter table public.patient_shares add column if not exists share_token text;                        -- null = 링크 꺼짐
alter table public.patient_shares add column if not exists link_expires_at timestamptz;
alter table public.patient_shares add column if not exists sender_phone text;                       -- 보낸 번호(숫자)
create unique index if not exists uq_patient_shares_token on public.patient_shares(share_token) where share_token is not null;

-- 링크 열람(기기·하루 1회, 해시만 — 원 IP·기기 정보는 남기지 않음)
create table if not exists public.patient_share_views (
  share_id   uuid not null references public.patient_shares(id) on delete cascade,
  day        date not null,
  device     text not null,               -- sha256(일별 salt + 쿠키|ip+ua)
  created_at timestamptz not null default now(),
  primary key (share_id, day, device)
);
alter table public.patient_share_views enable row level security;

-- 환자가 화면에서 직접 동의했는지
alter table public.patient_invitations add column if not exists consent_method text;               -- staff | self_kiosk

-- ⑥ 메신저 연결(슬랙) — 토큰·웹훅은 Vault에, 표에는 참조 id만
create table if not exists public.messenger_connections (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  provider       text not null default 'slack',
  team_id        text,
  team_name      text,
  channel_id     text,
  channel_name   text,
  token_ref      uuid,                    -- vault.secrets id (bot token)
  webhook_ref    uuid,                    -- vault.secrets id (incoming webhook url)
  status         text not null default 'ok' check (status in ('ok', 'broken')),
  last_error     text,
  connected_by   uuid references auth.users(id),
  connected_name text,
  connected_at   timestamptz not null default now(),
  unique (institution_id, provider)
);
alter table public.messenger_connections enable row level security;

create table if not exists public.messenger_user_links (
  connection_id    uuid not null references public.messenger_connections(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  external_user_id text not null,
  linked_by        text not null default 'email',   -- email | manual
  created_at       timestamptz not null default now(),
  primary key (connection_id, user_id)
);
alter table public.messenger_user_links enable row level security;

-- Vault 출입구 — service_role만 실행(브라우저 역할은 막음)
create or replace function public.carelog_secret_put(p_secret text, p_name text)
returns uuid language plpgsql security definer set search_path = public, vault as $$
declare v_id uuid;
begin
  select id into v_id from vault.secrets where name = p_name;
  if v_id is null then
    v_id := vault.create_secret(p_secret, p_name);
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
  return v_id;
end $$;

create or replace function public.carelog_secret_get(p_id uuid)
returns text language sql security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_id
$$;

create or replace function public.carelog_secret_delete(p_id uuid)
returns void language sql security definer set search_path = public, vault as $$
  delete from vault.secrets where id = p_id
$$;

revoke all on function public.carelog_secret_put(text, text) from public, anon, authenticated;
revoke all on function public.carelog_secret_get(uuid) from public, anon, authenticated;
revoke all on function public.carelog_secret_delete(uuid) from public, anon, authenticated;
grant execute on function public.carelog_secret_put(text, text) to service_role;
grant execute on function public.carelog_secret_get(uuid) to service_role;
grant execute on function public.carelog_secret_delete(uuid) to service_role;
