-- ============================================================
-- 007: 자산 관리 (월별 자산 목록 + 월별 수입·지출 + AI 인사이트)
-- SQL Editor에서 한 번 실행. 여러 번 실행해도 안전.
-- 금액은 모두 원 단위 bigint.
-- ============================================================

-- ---------- 자산 항목 (부동산·주식·현금·대출 …) ----------
create table if not exists public.dash_fin_accounts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category    text not null check (length(category) between 1 and 30),   -- 자산 분류 (국내 주식, ISA …)
  name        text not null check (length(name) between 1 and 60),       -- 세부 항목
  kind        text not null default 'financial' check (kind in ('real_estate', 'financial', 'debt')),
  note        text check (note is null or length(note) <= 200),
  sort_order  int not null default 0,
  archived    boolean not null default false,                            -- 새 달 입력에서 숨김 (기록은 유지)
  created_at  timestamptz not null default now()
);
create index if not exists dash_fin_accounts_user_idx on public.dash_fin_accounts (user_id, sort_order);

-- ---------- 항목별 월말(또는 매달 5일쯤) 평가액 ----------
create table if not exists public.dash_fin_balances (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id  uuid not null references public.dash_fin_accounts (id) on delete cascade,
  month       date not null check (extract(day from month) = 1),          -- 그 달 1일
  amount      bigint not null,
  updated_at  timestamptz not null default now(),
  unique (account_id, month)
);
create index if not exists dash_fin_balances_user_idx on public.dash_fin_balances (user_id, month);

-- ---------- 월별 수입·지출 ----------
create table if not exists public.dash_fin_months (
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month           date not null check (extract(day from month) = 1),
  income          bigint,
  expense         bigint,          -- 전월 지출 (카드값·자동이체 등)
  reserve_target  bigint,          -- 이 달 적립 목표 (세금·상환 등). 잔액과의 차이를 누적
  items           jsonb not null default '[]'::jsonb,   -- 고정 지출 내역 [{name, amount}]
  memo            text check (memo is null or length(memo) <= 4000),
  updated_at      timestamptz not null default now(),
  primary key (user_id, month)
);

-- ---------- AI 인사이트 (한 사람당 한 줄, 맥미니가 작성) ----------
create table if not exists public.dash_fin_insights (
  user_id       uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  insight       jsonb,
  source_stamp  text,
  requested_at  timestamptz,
  created_at    timestamptz
);

-- ---------- RLS: 본인 행만 ----------
alter table public.dash_fin_accounts enable row level security;
alter table public.dash_fin_balances enable row level security;
alter table public.dash_fin_months   enable row level security;
alter table public.dash_fin_insights enable row level security;
revoke all on public.dash_fin_accounts, public.dash_fin_balances, public.dash_fin_months, public.dash_fin_insights from anon;

do $$
declare t text;
begin
  foreach t in array array['dash_fin_accounts', 'dash_fin_balances', 'dash_fin_months', 'dash_fin_insights'] loop
    execute format('drop policy if exists "%1$s_select_own" on public.%1$I', t);
    execute format('drop policy if exists "%1$s_insert_own" on public.%1$I', t);
    execute format('drop policy if exists "%1$s_update_own" on public.%1$I', t);
    execute format('drop policy if exists "%1$s_delete_own" on public.%1$I', t);
    execute format('create policy "%1$s_select_own" on public.%1$I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s_insert_own" on public.%1$I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s_update_own" on public.%1$I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s_delete_own" on public.%1$I for delete to authenticated using ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

-- 다른 사람의 항목에 금액을 붙이지 못하게
drop policy if exists "dash_fin_balances_insert_own" on public.dash_fin_balances;
create policy "dash_fin_balances_insert_own" on public.dash_fin_balances for insert to authenticated with check (
  (select auth.uid()) = user_id and exists (select 1 from public.dash_fin_accounts a where a.id = account_id and a.user_id = (select auth.uid()))
);
drop policy if exists "dash_fin_balances_update_own" on public.dash_fin_balances;
create policy "dash_fin_balances_update_own" on public.dash_fin_balances for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and exists (select 1 from public.dash_fin_accounts a where a.id = account_id and a.user_id = (select auth.uid())));
