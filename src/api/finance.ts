import { supabase } from '../lib/supabase';

export type FinKind = 'real_estate' | 'financial' | 'debt';

export interface FinAccount {
  id: string;
  category: string;
  name: string;
  kind: FinKind;
  note: string | null;
  sort_order: number;
  archived: boolean;
  /** null = 본인. 값이 있으면 그 가족의 자산 (본인 합계·인사이트에는 넣지 않는다) */
  owner: string | null;
}

export interface FinBalance {
  account_id: string;
  /** 그 달 1일 'YYYY-MM-01' */
  month: string;
  amount: number;
}

export interface FinItem {
  name: string;
  amount: number | null; // 비어 있으면 이 달에 아직 안 적은 변동 항목
  fixed?: boolean; // 고정 지출: 다음 달 입력 칸에 금액까지 채워 둔다
}

/** 이 달부터 balance(수입 − 전월 지출 − 적립 목표)를 잔액으로 0부터 쌓는다 */
export const BALANCE_FROM = '2027-01-01';

export interface FinMonth {
  month: string;
  income: number | null;
  expense: number | null;
  reserve_target: number | null;
  items: FinItem[];
  memo: string | null;
}

export interface FinInsight {
  insight: {
    headline: string;
    points: { topic: string; status: 'good' | 'watch' | 'concern'; text: string }[];
    next_month: string[];
  } | null;
  requested_at: string | null;
  created_at: string | null;
}

const ACC_COLS = 'id, category, name, kind, note, sort_order, archived, owner';
const MONTH_COLS = 'month, income, expense, reserve_target, items, memo';

const ok = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw r.error;
  return r.data as T;
};

export async function loadFinance(): Promise<{ accounts: FinAccount[]; balances: FinBalance[]; months: FinMonth[]; insight: FinInsight | null }> {
  const [a, b, m, i] = await Promise.all([
    supabase.from('dash_fin_accounts').select(ACC_COLS).order('sort_order').order('created_at'),
    supabase.from('dash_fin_balances').select('account_id, month, amount').order('month'),
    supabase.from('dash_fin_months').select(MONTH_COLS).order('month'),
    supabase.from('dash_fin_insights').select('insight, requested_at, created_at').maybeSingle(),
  ]);
  return { accounts: ok(a) ?? [], balances: ok(b) ?? [], months: ok(m) ?? [], insight: ok(i) };
}

export async function addAccount(input: Pick<FinAccount, 'category' | 'name' | 'kind' | 'note'>, sort_order: number): Promise<FinAccount> {
  return ok(await supabase.from('dash_fin_accounts').insert({ ...input, sort_order }).select(ACC_COLS).single());
}

export async function updateAccount(id: string, patch: Partial<Omit<FinAccount, 'id'>>): Promise<FinAccount> {
  return ok(await supabase.from('dash_fin_accounts').update(patch).eq('id', id).select(ACC_COLS).single());
}

export async function deleteAccount(id: string): Promise<void> {
  ok(await supabase.from('dash_fin_accounts').delete().eq('id', id));
}

/** 한 달 치 금액 저장: 금액이 있는 항목은 upsert, 비운 항목은 그 달 기록을 지운다 */
export async function saveBalances(month: string, amounts: Record<string, number | null>): Promise<void> {
  const set = Object.entries(amounts).filter(([, v]) => v != null).map(([account_id, amount]) => ({ account_id, month, amount: amount!, updated_at: new Date().toISOString() }));
  const cleared = Object.entries(amounts).filter(([, v]) => v == null).map(([id]) => id);
  if (set.length) ok(await supabase.from('dash_fin_balances').upsert(set, { onConflict: 'account_id,month' }));
  if (cleared.length) ok(await supabase.from('dash_fin_balances').delete().eq('month', month).in('account_id', cleared));
}

/** 한 달 치 수입·지출 저장. 자산 금액은 건드리지 않는다 (입력하는 날이 서로 다르다) */
export async function saveFlow(month: string, flow: Omit<FinMonth, 'month'>): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  ok(await supabase.from('dash_fin_months').upsert({ user_id: auth.user!.id, month, ...flow, updated_at: new Date().toISOString() }, { onConflict: 'user_id,month' }));
}

/** 화면의 '다시 분석' — 맥미니 worker가 1분마다 확인한다 */
export async function requestFinInsight(): Promise<string> {
  const requested_at = new Date().toISOString();
  const { data: auth } = await supabase.auth.getUser();
  ok(await supabase.from('dash_fin_insights').upsert({ user_id: auth.user!.id, requested_at }, { onConflict: 'user_id' }));
  return requested_at;
}

export async function loadFinInsight(): Promise<FinInsight | null> {
  return ok(await supabase.from('dash_fin_insights').select('insight, requested_at, created_at').maybeSingle());
}

// ---------- AI에게 질문 ----------
export interface FinChat {
  id: string;
  question: string;
  answer: string | null;
  error: string | null;
  created_at: string;
  answered_at: string | null; // null = 답변 대기
}

const CHAT_COLS = 'id, question, answer, error, created_at, answered_at';

/** 최근 30개를 오래된 것부터 */
export async function listFinChat(): Promise<FinChat[]> {
  return (ok<FinChat[]>(await supabase.from('dash_fin_chat').select(CHAT_COLS).order('created_at', { ascending: false }).limit(30)) ?? []).reverse();
}

export async function askFinChat(question: string): Promise<FinChat> {
  return ok(await supabase.from('dash_fin_chat').insert({ question }).select(CHAT_COLS).single());
}

export async function clearFinChat(): Promise<void> {
  ok(await supabase.from('dash_fin_chat').delete().not('answered_at', 'is', null));
}
