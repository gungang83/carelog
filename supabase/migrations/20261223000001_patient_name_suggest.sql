-- spec 047 — 이름 미지정 환자: 환자분이 케어 링크에서 남긴 성함(확인 전 제안). 직원이 [맞아요]를 눌러야 이름이 바뀐다.
alter table public.patient add column if not exists name_suggested text;
alter table public.patient add column if not exists name_suggested_at timestamptz;
