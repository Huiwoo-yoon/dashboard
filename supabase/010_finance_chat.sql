-- ============================================================
-- 010: 자산 AI에게 질문하기 (채팅)
-- SQL Editor에서 한 번 실행. 여러 번 실행해도 안전.
-- 화면이 question을 넣으면 맥미니 worker가 answer(실패하면 error)를 채운다.
-- ============================================================
create table if not exists public.dash_fin_chat (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question     text not null check (length(question) between 1 and 1000),
  answer       text,
  error        text,
  created_at   timestamptz not null default now(),
  answered_at  timestamptz      -- null = 답변 대기
);
create index if not exists dash_fin_chat_user_idx on public.dash_fin_chat (user_id, created_at);
create index if not exists dash_fin_chat_waiting_idx on public.dash_fin_chat (created_at) where answered_at is null;

-- RLS: 본인 행만. 답은 맥미니(service role)만 쓰므로 update 정책은 두지 않는다
alter table public.dash_fin_chat enable row level security;
revoke all on public.dash_fin_chat from anon;
drop policy if exists "dash_fin_chat_select_own" on public.dash_fin_chat;
drop policy if exists "dash_fin_chat_insert_own" on public.dash_fin_chat;
drop policy if exists "dash_fin_chat_delete_own" on public.dash_fin_chat;
create policy "dash_fin_chat_select_own" on public.dash_fin_chat for select to authenticated using ((select auth.uid()) = user_id);
create policy "dash_fin_chat_insert_own" on public.dash_fin_chat for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "dash_fin_chat_delete_own" on public.dash_fin_chat for delete to authenticated using ((select auth.uid()) = user_id);
