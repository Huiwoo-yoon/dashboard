import { supabase } from '../lib/supabase';
import { dedupeKeys, type ParsedTx } from '../lib/cardExcel';

export interface SpendTx {
  id: string;
  import_id: string | null;
  tx_date: string;
  merchant: string;
  amount: number;
  card: string;
  category: string | null;
  category_source: 'ai' | 'rule' | 'user' | null;
}

export interface SpendImport {
  id: string;
  file_name: string;
  card: string;
  row_count: number;
  created_at: string;
}

const TX_COLS = 'id, import_id, tx_date, merchant, amount, card, category, category_source';

const ok = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw r.error;
  return r.data as T;
};

/** from 이후 내역 전부 (한 번에 1,000줄까지만 오므로 나눠 읽는다) */
export async function listTx(from: string): Promise<SpendTx[]> {
  const out: SpendTx[] = [];
  for (let start = 0; ; start += 1000) {
    const page: SpendTx[] = ok(
      await supabase.from('dash_spend_tx').select(TX_COLS).gte('tx_date', from).order('tx_date').order('id').range(start, start + 999),
    ) ?? [];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export async function listImports(): Promise<SpendImport[]> {
  return ok(await supabase.from('dash_spend_imports').select('id, file_name, card, row_count, created_at').order('created_at', { ascending: false }).limit(50)) ?? [];
}

/** 파일 하나 저장. 이미 올린 내역(같은 카드·날짜·가맹점·금액)은 건너뛰고, 새로 들어간 줄 수를 돌려준다 */
export async function saveImport(fileName: string, card: string, rows: ParsedTx[]): Promise<{ added: number; duplicate: number }> {
  const imp = ok(await supabase.from('dash_spend_imports').insert({ file_name: fileName.slice(0, 200), card, row_count: 0 }).select('id').single()) as { id: string };
  const keys = dedupeKeys(card, rows);
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r, j) => ({ ...r, card, import_id: imp.id, dedupe_key: keys[i + j] }));
    const ins: { id: string }[] = ok(await supabase.from('dash_spend_tx').upsert(chunk, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id')) ?? [];
    added += ins.length;
  }
  if (added === 0) ok(await supabase.from('dash_spend_imports').delete().eq('id', imp.id));
  else ok(await supabase.from('dash_spend_imports').update({ row_count: added }).eq('id', imp.id));
  return { added, duplicate: rows.length - added };
}

export async function deleteImport(id: string): Promise<void> {
  ok(await supabase.from('dash_spend_imports').delete().eq('id', id));
}

/**
 * 분류를 고친다. 같은 가맹점의 다른 내역(직접 고친 것 제외)도 함께 바꾸고,
 * 앞으로 올릴 내역에도 쓰도록 가맹점 규칙으로 기억한다.
 */
export async function setCategory(tx: SpendTx, category: string): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  ok(await supabase.from('dash_spend_tx').update({ category, category_source: 'user' }).eq('id', tx.id));
  ok(await supabase.from('dash_spend_tx').update({ category, category_source: 'rule' }).eq('merchant', tx.merchant).neq('id', tx.id).or('category_source.is.null,category_source.neq.user'));
  ok(await supabase.from('dash_spend_rules').upsert({ user_id: auth.user!.id, merchant: tx.merchant, category, updated_at: new Date().toISOString() }, { onConflict: 'user_id,merchant' }));
}

/** 엑셀에 없는 내역(현금, 읽지 못한 줄 등)을 직접 넣는다 */
export async function addManualTx(tx: { tx_date: string; merchant: string; amount: number; card: string; category: string }): Promise<void> {
  ok(await supabase.from('dash_spend_tx').insert({ ...tx, category_source: 'user', import_id: null, dedupe_key: `manual|${crypto.randomUUID()}` }));
}

export async function deleteTx(id: string): Promise<void> {
  ok(await supabase.from('dash_spend_tx').delete().eq('id', id));
}
