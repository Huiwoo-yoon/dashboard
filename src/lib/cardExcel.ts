// 카드사 '이용 내역' 엑셀/CSV를 브라우저에서 읽는다. 파일은 어디에도 올리지 않는다.
// 카드사마다 양식이 달라서 머리글 행을 찾아 날짜·가맹점·금액 칸을 고른다.

export interface ParsedTx {
  tx_date: string; // YYYY-MM-DD
  merchant: string;
  amount: number; // 취소는 음수
}

export interface ParseResult {
  rows: ParsedTx[];
  sheet: string;
  columns: { date: string; merchant: string; amount: string; cancel: string | null };
  skipped: number;
  cardGuess: string;
  warnings: string[];
}

const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, '');

const DATE_HEAD = /(이용|거래|승인|매출|사용)(일자|일시|날짜|일)|^일자$|^날짜$|^거래일시?$/;
const MERCHANT_HEAD = /가맹점|이용(하신)?곳|이용처|사용처|상호|이용내역|가맹점명/;
// 앞에 있을수록 먼저 고른다
// 결제 쪽 금액(결제예정금액 등)은 취소 줄에서 0이 되므로 이용 금액 칸을 먼저 고른다
const AMOUNT_HEADS = ['이용금액', '승인금액', '거래금액', '매출금액', '사용금액', '금액', '금액(원)', '결제원금', '결제예정금액', '결제금액'];
const AMOUNT_EXCLUDE = /잔액|수수료|포인트|할인|이자|외화|달러|USD|현지/;
// 취소 표시 칸: 앞에 있을수록 먼저. 카드구분(본인·가족)·이용구분(일시불·할부)은 취소와 상관없어 넣지 않는다
const CANCEL_HEADS = ['취소여부', '승인구분', '매출구분', '취소구분', '거래구분', '승인상태', '상태'];
function isCancel(v: unknown, head: string): boolean {
  const s = String(v ?? '').trim();
  if (/취소/.test(s)) return true; // 취소, 취소전표접수, 승인취소 …
  return head.includes('취소여부') && /^(Y|예|O)$/i.test(s);
}

const CARDS: [RegExp, string][] = [
  [/현대/, '현대카드'],
  [/우리/, '우리카드'],
  [/신한/, '신한카드'],
  [/롯데/, '롯데카드'],
  [/KB|국민/, 'KB카드'],
  [/삼성/, '삼성카드'],
  [/하나/, '하나카드'],
  [/비씨|\bBC/, 'BC카드'],
  [/농협|\bNH/, 'NH카드'],
];

function pickAmountCol(head: string[]): number {
  for (const key of AMOUNT_HEADS) {
    // '금액'처럼 짧은 이름은 칸 이름이 정확히 같을 때만
    const i = head.findIndex((h) => (key.length <= 5 && key.startsWith('금액') ? h === key : h.includes(key)) && !AMOUNT_EXCLUDE.test(h));
    if (i >= 0) return i;
  }
  return head.findIndex((h) => h.includes('금액') && !AMOUNT_EXCLUDE.test(h));
}

function findHeader(grid: unknown[][]): { row: number; date: number; merchant: number; amount: number; cancel: number } | null {
  for (let r = 0; r < Math.min(grid.length, 40); r++) {
    const head = grid[r].map(norm);
    const date = head.findIndex((h) => DATE_HEAD.test(h));
    const merchant = head.findIndex((h) => MERCHANT_HEAD.test(h));
    const amount = pickAmountCol(head);
    if (date >= 0 && merchant >= 0 && amount >= 0) {
      let cancel = -1;
      for (const key of CANCEL_HEADS) {
        cancel = head.findIndex((h, i) => i !== date && i !== merchant && i !== amount && h.includes(key));
        if (cancel >= 0) break;
      }
      return { row: r, date, merchant, amount, cancel };
    }
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');
function ymd(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function parseDate(v: unknown, fallbackYear: number): { date: string | null; guessedYear: boolean } {
  if (v instanceof Date && !isNaN(v.getTime())) {
    // SheetJS는 셀 날짜를 현지 자정으로 만든다
    return { date: ymd(v.getFullYear(), v.getMonth() + 1, v.getDate()), guessedYear: false };
  }
  const s = String(v ?? '').trim();
  let m = s.match(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (m) return { date: ymd(+m[1], +m[2], +m[3]), guessedYear: false };
  m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return { date: ymd(+m[1], +m[2], +m[3]), guessedYear: false };
  m = s.match(/^(\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (m) return { date: ymd(2000 + +m[1], +m[2], +m[3]), guessedYear: false };
  m = s.match(/^(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (m) return { date: ymd(fallbackYear, +m[1], +m[2]), guessedYear: true };
  return { date: null, guessedYear: false };
}

function parseAmount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  const digits = s.replace(/[^\d.]/g, '');
  if (!digits) return null;
  const n = Math.round(parseFloat(digits));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

export async function parseCardFile(file: File): Promise<ParseResult> {
  const XLSX = await import('xlsx'); // 이 화면에서만 쓰므로 따로 불러온다
  // CSV·텍스트는 값 그대로 읽는다 (01/11 같은 글자를 2001년 날짜로 바꾸지 않도록)
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true, raw: /\.(csv|txt)$/i.test(file.name) });
  const fallbackYear = Number(file.name.match(/20\d{2}/)?.[0] ?? new Date().getFullYear());

  for (const name of wb.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    const h = findHeader(grid);
    if (!h) continue;
    const head = grid[h.row].map((c) => String(c ?? '').trim());
    const rows: ParsedTx[] = [];
    let skipped = 0;
    let guessed = false;
    const cancels: ParsedTx[] = [];
    for (const line of grid.slice(h.row + 1)) {
      const { date, guessedYear } = parseDate(line[h.date], fallbackYear);
      const merchant = String(line[h.merchant] ?? '').trim();
      let amount = parseAmount(line[h.amount]);
      if (!date || !merchant || !amount || /^(합계|소계|총|계)$/.test(norm(merchant))) {
        if (line.some((c) => String(c ?? '').trim())) skipped++;
        continue;
      }
      guessed ||= guessedYear;
      const tx = { tx_date: date, merchant: merchant.slice(0, 200), amount: Math.abs(amount) };
      if (amount < 0 || (h.cancel >= 0 && isCancel(line[h.cancel], norm(grid[h.row][h.cancel])))) cancels.push(tx);
      else rows.push(tx);
    }
    // 취소 줄: 같은 파일에 원래 결제(같은 가맹점·금액)가 있으면 음수로 넣어 서로 지우고,
    // 없으면 그 결제 자체가 취소된 것이라 뺀다 (카드사 총합계와 같게)
    let dropped = 0;
    const paired = new Set<ParsedTx>();
    for (const c of cancels) {
      const orig = rows.find((r) => r.amount === c.amount && r.merchant === c.merchant && r.tx_date <= c.tx_date && !paired.has(r));
      if (orig) {
        paired.add(orig);
        rows.push({ ...c, amount: -c.amount });
      } else dropped++;
    }
    rows.sort((a, b) => a.tx_date.localeCompare(b.tx_date));
    if (!rows.length) continue;
    const text = `${file.name} ${grid.slice(0, h.row).flat().join(' ')}`;
    const warnings: string[] = [];
    if (guessed) warnings.push(`날짜에 연도가 없어 ${fallbackYear}년으로 넣었습니다. 파일 이름에 연도를 넣으면 그 연도를 씁니다.`);
    if (dropped) warnings.push(`취소된 결제 ${dropped}건은 뺐습니다.`);
    if (skipped) warnings.push(`날짜·가맹점·금액을 읽지 못한 ${skipped}줄은 뺐습니다 (합계 줄 등).`);
    return {
      rows,
      sheet: name,
      columns: { date: head[h.date], merchant: head[h.merchant], amount: head[h.amount], cancel: h.cancel >= 0 ? head[h.cancel] : null },
      skipped,
      cardGuess: CARDS.find(([re]) => re.test(text))?.[1] ?? '',
      warnings,
    };
  }
  throw new Error('이용일·가맹점·금액 칸을 찾지 못했습니다. 카드사 홈페이지의 "이용내역 엑셀 저장" 파일인지 확인해 주세요.');
}

/** 같은 파일을 다시 올려도 한 번만 들어가도록 내역마다 붙이는 키 */
export function dedupeKeys(card: string, rows: ParsedTx[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${card}|${r.tx_date}|${r.merchant}|${r.amount}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}|${n}`;
  });
}
