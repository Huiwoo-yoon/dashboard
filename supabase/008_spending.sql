-- ============================================================
-- 008: 지출 가계부 (카드 사용 내역 엑셀 → 분류별 정리)
-- SQL Editor에서 한 번 실행. 여러 번 실행해도 안전.
-- 엑셀 파일은 브라우저에서 읽고 저장하지 않는다. 날짜·가맹점·금액·카드 이름만 저장.
-- ============================================================

-- ---------- 올린 파일 단위 (잘못 올리면 통째로 지우기용) ----------
create table if not exists public.dash_spend_imports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  file_name   text not null check (length(file_name) between 1 and 200),
  card        text not null check (length(card) between 1 and 30),
  row_count   int not null default 0,
  created_at  timestamptz not null default now()
);

-- ---------- 사용 내역 ----------
create table if not exists public.dash_spend_tx (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  import_id        uuid references public.dash_spend_imports (id) on delete cascade,
  tx_date          date not null,
  merchant         text not null check (length(merchant) between 1 and 200),
  amount           bigint not null,                 -- 취소는 음수
  card             text not null check (length(card) between 1 and 30),
  category         text check (category is null or length(category) <= 30),  -- null = 분류 대기 (맥미니가 채움)
  category_source  text check (category_source in ('ai', 'rule', 'user')),
  memo             text check (memo is null or length(memo) <= 300),
  dedupe_key       text not null,                   -- 같은 내역을 두 번 올려도 한 번만
  created_at       timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index if not exists dash_spend_tx_user_date_idx on public.dash_spend_tx (user_id, tx_date);
create index if not exists dash_spend_tx_uncategorized_idx on public.dash_spend_tx (created_at) where category is null;

-- ---------- 가맹점 → 분류 (화면에서 고치면 기억) ----------
create table if not exists public.dash_spend_rules (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  merchant    text not null check (length(merchant) between 1 and 200),
  category    text not null check (length(category) between 1 and 30),
  updated_at  timestamptz not null default now(),
  primary key (user_id, merchant)
);

-- ---------- RLS: 본인 행만 ----------
alter table public.dash_spend_imports enable row level security;
alter table public.dash_spend_tx      enable row level security;
alter table public.dash_spend_rules   enable row level security;
revoke all on public.dash_spend_imports, public.dash_spend_tx, public.dash_spend_rules from anon;

do $$
declare t text;
begin
  foreach t in array array['dash_spend_imports', 'dash_spend_tx', 'dash_spend_rules'] loop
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

-- 다른 사람의 업로드에 내역을 붙이지 못하게
drop policy if exists "dash_spend_tx_insert_own" on public.dash_spend_tx;
create policy "dash_spend_tx_insert_own" on public.dash_spend_tx for insert to authenticated with check (
  (select auth.uid()) = user_id
  and (import_id is null or exists (select 1 from public.dash_spend_imports i where i.id = import_id and i.user_id = (select auth.uid())))
);
