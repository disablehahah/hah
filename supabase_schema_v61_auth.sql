-- 집톡 (Jiptalk) v61 - 휴대폰 본인인증 계정 & 공구 노쇼 방지 스키마
-- 실행 위치: Supabase Dashboard > SQL Editor > New query
-- 기존 jt_posts, jt_comments, jt_reviews 테이블은 변경하지 않습니다.

-- 1. 사용자 프로필 (auth.users 연동)
create table if not exists public.jt_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  phone_masked text not null,
  phone_verified boolean not null default false,
  nickname text default '익명',
  noshow_count integer not null default 0,
  banned_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.jt_profiles enable row level security;

create policy "jt_profiles_select_self"
  on public.jt_profiles for select
  using (auth.uid() = id);

create policy "jt_profiles_insert_self"
  on public.jt_profiles for insert
  with check (auth.uid() = id);

create policy "jt_profiles_update_self"
  on public.jt_profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- 2. 공동구매 참여자 테이블 (1인 1계정 중복 방지 + 노쇼 제한)
create table if not exists public.jt_gonggu_members (
  id uuid primary key default gen_random_uuid(),
  post_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_masked text not null,
  status text not null default 'joined' check (status in ('joined', 'canceled', 'noshow')),
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);

alter table public.jt_gonggu_members enable row level security;

-- 본인 또는 같은 공구 참여자만 마스킹된 상태 조회
create policy "jt_gg_members_select"
  on public.jt_gonggu_members for select
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.jt_gonggu_members m
      where m.post_id = jt_gonggu_members.post_id
        and m.user_id = auth.uid()
        and m.status = 'joined'
    )
  );

-- 휴대폰 인증 완료 & 제재 기간 아닌 계정만 참여 가능
create policy "jt_gg_members_insert_verified"
  on public.jt_gonggu_members for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.jt_profiles p
      where p.id = auth.uid()
        and p.phone_verified = true
        and coalesce(p.banned_until, '-infinity'::timestamptz) < now()
    )
  );

create policy "jt_gg_members_update_self"
  on public.jt_gonggu_members for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3. 노쇼 신고 테이블 (2회 누적 시 14일 공구 참여 자동 제한)
create table if not exists public.jt_noshow_reports (
  id uuid primary key default gen_random_uuid(),
  post_id text not null,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  reason text default '',
  created_at timestamptz not null default now(),
  unique (post_id, reporter_id, target_user_id)
);

alter table public.jt_noshow_reports enable row level security;

create policy "jt_noshow_insert_self"
  on public.jt_noshow_reports for insert
  with check (auth.uid() = reporter_id and reporter_id <> target_user_id);

create policy "jt_noshow_select_self"
  on public.jt_noshow_reports for select
  using (auth.uid() = reporter_id);

create or replace function public.handle_noshow_report()
returns trigger
language plpgsql
security definer
as $$
declare
  cnt integer;
begin
  select count(distinct post_id) into cnt
  from public.jt_noshow_reports
  where target_user_id = new.target_user_id;

  update public.jt_profiles
  set noshow_count = cnt,
      banned_until = case when cnt >= 2 then now() + interval '14 days' else banned_until end,
      updated_at = now()
  where id = new.target_user_id;

  return new;
end;
$$;

drop trigger if exists trg_noshow_report on public.jt_noshow_reports;
create trigger trg_noshow_report
  after insert on public.jt_noshow_reports
  for each row execute function public.handle_noshow_report();
