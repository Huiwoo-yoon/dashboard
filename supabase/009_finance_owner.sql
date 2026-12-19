-- ============================================================
-- 009: 자산 항목의 소유자 (가족 자산을 따로 보기)
-- SQL Editor에서 한 번 실행. 여러 번 실행해도 안전.
-- null = 본인. 값이 있으면 그 이름으로 자산 화면에 탭이 생기고, 본인 순자산·AI 인사이트에는 넣지 않는다.
-- ============================================================
alter table public.dash_fin_accounts
  add column if not exists owner text check (owner is null or length(owner) between 1 and 20);
