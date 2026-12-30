-- 집톡(Jiptalk) v65: 전국 국토부 실거래 캐시 테이블 (jt_molit_cache)
-- Supabase SQL Editor에 그대로 붙여 넣고 Run 하세요.

create table if not exists public.jt_molit_cache (
  id text primary key,              -- 예: molit-11620-apt-봉천우성-1706
  sgg_code text not null,           -- 5자리 시군구 코드 (예: 11620 관악구, 41290 과천시)
  sgg_name text not null,           -- 예: 관악구, 과천시
  campus_id text,                   -- 매핑되는 집톡 지역 ID (없으면 null)
  name text not null,
  addr text not null,
  htype text not null,              -- 원룸 / 빌라·연립 / 오피스텔 / 아파트
  built int,
  min_area numeric,
  max_area numeric,
  dep_min int,
  dep_max int,
  mon_min int,
  mon_max int,
  deal_count int default 0,
  lat double precision not null,
  lng double precision not null,
  exact_coord boolean default true, -- 실제 지오코딩 좌표 여부
  deal_ym text,                     -- 최근 집계 월 (예: 202611)
  updated_at timestamptz default now()
);

create index if not exists idx_jt_molit_cache_sgg on public.jt_molit_cache (sgg_code);
create index if not exists idx_jt_molit_cache_latlng on public.jt_molit_cache (lat, lng);

-- 읽기: 누구나 조회 가능 (지도 표시용)
-- 쓰기: service_role(Edge Function)만 허용
alter table public.jt_molit_cache enable row level security;

drop policy if exists "jt_molit_cache_public_read" on public.jt_molit_cache;
create policy "jt_molit_cache_public_read"
  on public.jt_molit_cache
  for select
  using (true);

-- 참고: Edge Function은 SUPABASE_SERVICE_ROLE_KEY로 동작하므로 RLS를 우회해 upsert 합니다.
