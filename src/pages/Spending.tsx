import { useEffect, useMemo, useRef, useState } from 'react';
import { addManualTx, deleteImport, deleteTx, listImports, listTx, saveImport, setCategory, type SpendImport, type SpendTx } from '../api/spending';
import { parseCardFile, type ParseResult } from '../lib/cardExcel';
import { SPEND_CATEGORIES, TAX } from '../data/spendCategories';
import { todaySeoul } from '../lib/date';
import { PageHeader, ErrorBanner, EmptyState, Panel, StatTile, errMsg } from '../components/ui';
import { Icon } from '../components/Icon';
import { Donut } from '../components/Donut';
import { MultiLineChart } from '../components/MultiLineChart';

const PENDING = '분류 중';
const won = (v: number) => `${v.toLocaleString('ko-KR')}원`;
function short(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  if (a >= 1e8) return `${s}${(a / 1e8).toFixed(2)}억`;
  if (a >= 1e4) return `${s}${Math.round(a / 1e4).toLocaleString('ko-KR')}만`;
  return `${s}${a.toLocaleString('ko-KR')}원`;
}
const tone = (v: number) => (v > 0 ? 'rise' : v < 0 ? 'fall' : 'flat');
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${short(Math.abs(v))}`;

/** 'YYYY-MM' 더하기 */
function addMonth(ym: string, n: number): string {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const ymLabel = (ym: string) => `${Number(ym.slice(0, 4))}년 ${Number(ym.slice(5, 7))}월`;
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
const sum = (l: SpendTx[]) => l.reduce((s, t) => s + t.amount, 0);
const catOf = (t: SpendTx) => t.category ?? PENDING;
const OTHER = '그 외';
const SLOTS = 7; // 색을 따로 주는 분류 수. 나머지는 '그 외'(회색)

export default function Spending() {
  const [tx, setTx] = useState<SpendTx[]>([]);
  const [imports, setImports] = useState<SpendImport[]>([]);
  const [month, setMonth] = useState<string | null>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [day, setDay] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<'upload' | 'manual' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(100);
  const [withTax, setWithTax] = useState(true);

  const reload = async () => {
    const from = `${addMonth(todaySeoul().slice(0, 7), -24)}-01`; // 최근 2년
    const [t, i] = await Promise.all([listTx(from), listImports()]);
    setTx(t);
    setImports(i);
    setMonth((m) => m ?? (t.length ? t[t.length - 1].tx_date.slice(0, 7) : todaySeoul().slice(0, 7)));
  };

  useEffect(() => {
    reload()
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);

  // 맥미니가 분류하는 동안 10초마다 다시 읽는다
  const waiting = tx.some((t) => !t.category);
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => reload().catch(() => {}), 10000);
    return () => clearInterval(id);
  }, [waiting]);

  useEffect(() => {
    setDay(null);
    setShown(100);
  }, [month, cat, card]);

  const manualTx = useMemo(() => tx.filter((t) => !t.import_id).sort((a, b) => b.tx_date.localeCompare(a.tx_date)), [tx]);
  const cards = useMemo(() => [...new Set(tx.map((t) => t.card))].sort(), [tx]);
  // 세금 빼기를 고르면 이 화면의 모든 합계·그래프에서 세금 내역을 뺀다
  const byCard = useMemo(() => tx.filter((t) => (!card || t.card === card) && (withTax || t.category !== TAX)), [tx, card, withTax]);
  const hasTax = tx.some((t) => t.category === TAX);
  const ym = month ?? todaySeoul().slice(0, 7);
  const monthTx = byCard.filter((t) => t.tx_date.startsWith(ym));
  const prevTx = byCard.filter((t) => t.tx_date.startsWith(addMonth(ym, -1)));
  const total = sum(monthTx);
  const prevTotal = sum(prevTx);

  const cats = useMemo(() => {
    const m = new Map<string, number>();
    const p = new Map<string, number>();
    for (const t of monthTx) m.set(catOf(t), (m.get(catOf(t)) ?? 0) + t.amount);
    for (const t of prevTx) p.set(catOf(t), (p.get(catOf(t)) ?? 0) + t.amount);
    return [...m.entries()].map(([name, amount]) => ({ name, amount, prev: p.get(name) ?? 0 })).sort((a, b) => b.amount - a.amount);
  }, [monthTx, prevTx]);
  const maxCat = Math.max(1, ...cats.map((c) => c.amount));

  const catTx = cat ? monthTx.filter((t) => catOf(t) === cat) : monthTx;
  const daily = Array.from({ length: daysIn(ym) }, (_, i) => sum(catTx.filter((t) => Number(t.tx_date.slice(8, 10)) === i + 1)));
  const maxDay = Math.max(1, ...daily);
  const q = search.trim().toLowerCase();
  const listed = catTx.filter((t) => (day == null || Number(t.tx_date.slice(8, 10)) === day) && (!q || t.merchant.toLowerCase().includes(q)));

  const merchants = useMemo(() => {
    const m = new Map<string, { amount: number; count: number }>();
    for (const t of listed) {
      const r = m.get(t.merchant) ?? { amount: 0, count: 0 };
      r.amount += t.amount;
      r.count += t.amount > 0 ? 1 : 0;
      m.set(t.merchant, r);
    }
    return [...m.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 10);
  }, [listed]);

  // 최근 12개월 (카드·분류 필터 반영)
  const trend = Array.from({ length: 12 }, (_, i) => addMonth(ym, i - 11)).map((m) => ({
    ym: m,
    amount: sum(byCard.filter((t) => t.tx_date.startsWith(m) && (!cat || catOf(t) === cat))),
  }));
  const maxTrend = Math.max(1, ...trend.map((t) => t.amount));
  const hasMonths = trend.filter((t) => t.amount).length;

  const onDeleteTx = async (t: SpendTx) => {
    if (!confirm(`직접 넣은 '${t.merchant}' ${won(t.amount)}을 지울까요?`)) return;
    try {
      await deleteTx(t.id);
      setTx((l) => l.filter((x) => x.id !== t.id));
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const onCategory = async (t: SpendTx, c: string) => {
    try {
      await setCategory(t, c);
      setTx((l) => l.map((x) => (x.id === t.id ? { ...x, category: c, category_source: 'user' } : x.merchant === t.merchant && x.category_source !== 'user' ? { ...x, category: c, category_source: 'rule' } : x)));
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const top = cats.find((c) => c.name !== PENDING);
  const taxAmount = sum(tx.filter((t) => t.category === TAX && (!card || t.card === card) && t.tx_date.startsWith(ym)));
  // 맥미니가 '기타'로 둔 것 (직접 '기타'로 고른 것은 빼고)
  const unsure = monthTx.filter((t) => t.category === '기타' && t.category_source !== 'user');

  // 색: 올린 내역 전체에서 많이 쓴 분류 순으로 고정 (달·카드를 바꿔도 같은 분류는 같은 색)
  const palette = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tx) if (t.category) m.set(t.category, (m.get(t.category) ?? 0) + t.amount);
    const names = [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, SLOTS).map(([n]) => n);
    return new Map(names.map((n, i) => [n, `var(--series-${i + 1})`]));
  }, [tx]);
  const groupName = (c: string) => (palette.has(c) ? c : OTHER);
  const colorOf = (n: string) => palette.get(n) ?? 'var(--series-other)';
  const lineNames = [...palette.keys(), OTHER];

  const pieSlices = (() => {
    const m = new Map<string, number>();
    for (const c of cats) m.set(groupName(c.name), (m.get(groupName(c.name)) ?? 0) + c.amount);
    return lineNames.filter((n) => m.has(n)).map((n) => ({ name: n, value: m.get(n)!, color: colorOf(n) }));
  })();
  // 선 차트는 내역이 있는 첫 달부터
  const lineMonths = trend.slice(Math.max(0, trend.findIndex((t) => t.amount !== 0)));
  const catLines = lineNames.map((n) => ({
    name: n,
    color: colorOf(n),
    values: lineMonths.map((t) => sum(byCard.filter((x) => x.tx_date.startsWith(t.ym) && groupName(catOf(x)) === n))),
  }));

  return (
    <div>
      <PageHeader
        eyebrow="Spending"
        title="지출"
        subtitle="카드사 이용내역 엑셀을 올리면 분류별로 정리합니다"
        right={
          <div className="row" style={{ gap: 6 }}>
            <button className={`btn small${open === 'manual' ? ' primary' : ''}`} onClick={() => setOpen(open === 'manual' ? null : 'manual')}>
              {open === 'manual' ? '닫기' : <><Icon name="plus" size={16} /> 직접 입력</>}
            </button>
            <button className={`btn small${open === 'upload' ? ' primary' : ''}`} onClick={() => setOpen(open === 'upload' ? null : 'upload')}>
              {open === 'upload' ? '닫기' : <><Icon name="plus" size={16} /> 엑셀 올리기</>}
            </button>
          </div>
        }
      />
      <ErrorBanner error={error} onClose={() => setError(null)} />

      {open === 'manual' && (
        <Panel title="직접 입력" subtitle="엑셀에 없거나 읽지 못한 내역, 현금으로 쓴 것을 넣습니다. 취소·환불은 금액 앞에 −.">
          <ManualAdd
            knownCards={cards}
            onError={setError}
            onAdded={async (m) => {
              await reload();
              if (m) setMonth(m);
            }}
          />
          {manualTx.length > 0 && (
            <>
              <h3 className="sub-title">직접 넣은 내역</h3>
              <ul className="tx-list manual-list">
                {manualTx.slice(0, 30).map((t) => (
                  <li key={t.id}>
                    <span className="tx-date">{Number(t.tx_date.slice(5, 7))}/{Number(t.tx_date.slice(8, 10))}</span>
                    <span className="tx-main"><span className="ellipsis">{t.merchant}</span><small className="muted">{t.card} · {t.category}</small></span>
                    <span className="tx-amt">{won(t.amount)}<button className="link-btn small" onClick={() => onDeleteTx(t)}>지우기</button></span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
      )}

      {open === 'upload' && (
        <UploadPanel
          imports={imports}
          knownCards={cards}
          onError={setError}
          onSaved={async (firstMonth) => {
            await reload();
            if (firstMonth) setMonth(firstMonth);
          }}
          onDeleted={reload}
        />
      )}

      {loading ? (
        <Panel><div className="muted">불러오는 중…</div></Panel>
      ) : tx.length === 0 ? (
        <Panel>
          <EmptyState>
            아직 올린 내역이 없습니다.
            <div className="row" style={{ gap: 6 }}>
              <button className="btn primary" onClick={() => setOpen('upload')}>엑셀 올리기</button>
              <button className="btn" onClick={() => setOpen('manual')}>직접 입력</button>
            </div>
          </EmptyState>
        </Panel>
      ) : (
        <>
          <div className="spend-bar">
            <div className="month-nav">
              <button className="icon-btn" aria-label="이전 달" onClick={() => setMonth(addMonth(ym, -1))}><Icon name="left" size={18} /></button>
              <strong>{ymLabel(ym)}</strong>
              <button className="icon-btn" aria-label="다음 달" onClick={() => setMonth(addMonth(ym, 1))}><Icon name="right" size={18} /></button>
            </div>
            {cards.length > 1 && (
              <div className="chips">
                <button className={`chip${card == null ? ' active' : ''}`} onClick={() => setCard(null)}>전체 카드</button>
                {cards.map((c) => (
                  <button key={c} className={`chip${card === c ? ' active' : ''}`} onClick={() => setCard(card === c ? null : c)}>{c}</button>
                ))}
              </div>
            )}
            {hasTax && (
              <div className="segmented" role="tablist" aria-label="세금">
                <button role="tab" aria-selected={withTax} className={withTax ? 'active' : ''} onClick={() => setWithTax(true)}>세금 포함</button>
                <button role="tab" aria-selected={!withTax} className={!withTax ? 'active' : ''} onClick={() => setWithTax(false)}>세금 빼기</button>
              </div>
            )}
          </div>

          <div className="stats">
            <StatTile label={withTax ? '총지출' : '총지출 (세금 뺌)'} value={short(total)} foot={prevTotal ? <span className={tone(total - prevTotal)}>전월 대비 {signed(total - prevTotal)}</span> : `${monthTx.length}건`} />
            <StatTile label="건수" value={`${monthTx.filter((t) => t.amount > 0).length}건`} foot={monthTx.some((t) => t.amount < 0) ? `취소 ${monthTx.filter((t) => t.amount < 0).length}건 포함 계산` : '결제 기준'} />
            <StatTile label="하루 평균" value={short(Math.round(total / daysIn(ym)))} foot={`${daysIn(ym)}일 기준`} />
            <StatTile label="가장 많이 쓴 곳" value={top ? top.name : '—'} foot={top && total ? `${short(top.amount)} · ${Math.round((top.amount / total) * 100)}%` : undefined} />
          </div>

          {!withTax && taxAmount !== 0 && <p className="panel-note" style={{ marginTop: -6, marginBottom: 12 }}>이 달 세금 {won(taxAmount)}은 모든 합계·그래프에서 뺐습니다.</p>}
          {waiting && <p className="panel-note" style={{ marginTop: -6, marginBottom: 12 }}>맥미니가 분류하는 중입니다 (보통 1~2분). 화면은 저절로 바뀝니다.</p>}

          {unsure.length > 0 && (
            <Panel title={`분류가 필요한 내역 ${unsure.length}건`} subtitle="맥미니가 '기타'로 둔 내역입니다. 고르면 같은 가맹점은 앞으로도 그 분류로 들어갑니다.">
              <ul className="tx-list unsure-list">
                {unsure.map((t) => (
                  <li key={t.id}>
                    <span className="tx-date">{Number(t.tx_date.slice(5, 7))}/{Number(t.tx_date.slice(8, 10))}</span>
                    <span className="tx-main"><span className="ellipsis">{t.merchant}</span><small className="muted">{t.card}</small></span>
                    <select value="" onChange={(e) => onCategory(t, e.target.value)} aria-label={`${t.merchant} 분류`}>
                      <option value="" disabled>분류 고르기…</option>
                      {SPEND_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <span className="tx-amt">{won(t.amount)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {monthTx.length === 0 ? (
            <Panel><EmptyState>{ymLabel(ym)} 내역이 없습니다.</EmptyState></Panel>
          ) : (
            <div className="spend-grid">
              <Panel title="분류별" subtitle={cat ? `'${cat}'만 보는 중 · 다시 누르면 전체` : '누르면 그 분류만 봅니다 · 전월 대비'}>
                <ul className="cat-bars">
                  {cats.map((c) => (
                    <li key={c.name}>
                      <button className={`cat-bar${cat === c.name ? ' active' : ''}${cat && cat !== c.name ? ' dim' : ''}`} onClick={() => setCat(cat === c.name ? null : c.name)}>
                        <span className="cat-name">{c.name}</span>
                        <span className="cat-track"><span className="cat-fill" style={{ width: `${Math.max(0, (c.amount / maxCat) * 100)}%` }} /></span>
                        <span className="cat-amt">{short(c.amount)}<small>{total ? `${Math.round((c.amount / total) * 100)}%` : ''}</small></span>
                        <span className={`cat-diff ${tone(c.amount - c.prev)}`}>{prevTx.length ? signed(c.amount - c.prev) : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Panel>

              <Panel title="날짜별" subtitle={day ? `${Number(ym.slice(5, 7))}월 ${day}일만 보는 중 · 다시 누르면 전체` : '막대를 누르면 그날 내역'}>
                <div className="day-bars" role="list">
                  {daily.map((v, i) => (
                    <button
                      key={i}
                      role="listitem"
                      className={`day-bar${day === i + 1 ? ' active' : ''}${day && day !== i + 1 ? ' dim' : ''}`}
                      onClick={() => setDay(day === i + 1 ? null : i + 1)}
                      title={`${i + 1}일 ${won(v)}`}
                      aria-label={`${i + 1}일 ${won(v)}`}
                    >
                      <span className="day-fill" style={{ height: `${Math.max(0, (v / maxDay) * 100)}%` }} />
                      <span className="day-num">{(i + 1) % 5 === 0 || i === 0 ? i + 1 : ''}</span>
                    </button>
                  ))}
                </div>
              </Panel>

              <Panel title="많이 쓴 곳" subtitle={[cat, day && `${day}일`].filter(Boolean).join(' · ') || '이 달 전체'}>
                <ol className="merchant-list">
                  {merchants.map(([m, r]) => (
                    <li key={m}>
                      <button className="link-btn" onClick={() => setSearch(search === m ? '' : m)}>{m}</button>
                      <span className="muted small">{r.count}회</span>
                      <strong>{short(r.amount)}</strong>
                    </li>
                  ))}
                </ol>
              </Panel>

              <Panel
                title="분류 비중"
                subtitle={`${ymLabel(ym)}${card ? ` · ${card}` : ''} · 많이 쓰는 ${palette.size}개 분류 외에는 '그 외'로 묶음`}
              >
                <Donut slices={pieSlices} format={short} center={{ label: withTax ? '총지출' : '세금 뺀 지출', value: short(total) }} />
              </Panel>

              {hasMonths > 1 && (
                <Panel title="분류별 추이" subtitle={`최근 ${lineMonths.length}개월${card ? ` · ${card}` : ''} · 이름을 눌러 선 끄기/켜기`}>
                  <MultiLineChart xs={lineMonths.map((t) => Date.UTC(+t.ym.slice(0, 4), +t.ym.slice(5, 7) - 1, 1))} series={catLines} format={short} xLabel={(x) => `${String(new Date(x).getUTCFullYear()).slice(2)}.${new Date(x).getUTCMonth() + 1}`} />
                </Panel>
              )}

              {hasMonths > 1 && (
                <Panel title="월별 추이" subtitle={`최근 12개월${cat ? ` · ${cat}` : ''}${card ? ` · ${card}` : ''} · 누르면 그 달로`}>
                  <div className="trend-bars">
                    {trend.map((t) => (
                      <button key={t.ym} className={`trend-bar${t.ym === ym ? ' active' : ''}`} onClick={() => setMonth(t.ym)} title={`${ymLabel(t.ym)} ${won(t.amount)}`}>
                        <span className="trend-amt">{t.amount ? short(t.amount) : ''}</span>
                        <span className="trend-track"><span className="trend-fill" style={{ height: `${Math.max(0, (t.amount / maxTrend) * 100)}%` }} /></span>
                        <span className="trend-label">{Number(t.ym.slice(5, 7))}월</span>
                      </button>
                    ))}
                  </div>
                </Panel>
              )}
            </div>
          )}

          {monthTx.length > 0 && (
            <Panel
              title={`내역 ${listed.length}건`}
              subtitle={`합계 ${won(sum(listed))} · 분류를 바꾸면 같은 가맹점 내역과 앞으로 올릴 내역에도 적용됩니다`}
              flush
            >
              <div className="spend-search">
                <input type="search" placeholder="가맹점 검색" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <ul className="tx-list">
                {listed.slice(0, shown).map((t) => (
                  <li key={t.id}>
                    <span className="tx-date">{Number(t.tx_date.slice(5, 7))}/{Number(t.tx_date.slice(8, 10))}</span>
                    <span className="tx-main">
                      <span className="ellipsis">{t.merchant}</span>
                      <small className="muted">{t.card}</small>
                    </span>
                    <select value={t.category ?? ''} onChange={(e) => onCategory(t, e.target.value)} aria-label={`${t.merchant} 분류`}>
                      {!t.category && <option value="" disabled>{PENDING}…</option>}
                      {SPEND_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <span className={`tx-amt${t.amount < 0 ? ' fall' : ''}`}>
                      {t.amount < 0 ? `취소 ${won(-t.amount)}` : won(t.amount)}
                      {!t.import_id && <button className="link-btn small" onClick={() => onDeleteTx(t)}>지우기</button>}
                    </span>
                  </li>
                ))}
              </ul>
              {listed.length > shown && <button className="collapse-btn" onClick={() => setShown((n) => n + 200)}>더 보기 ({listed.length - shown}건)</button>}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

// ---------- 엑셀 올리기 ----------
function UploadPanel({
  imports,
  knownCards,
  onError,
  onSaved,
  onDeleted,
}: {
  imports: SpendImport[];
  knownCards: string[];
  onError: (m: string) => void;
  onSaved: (firstMonth: string | null) => void | Promise<void>;
  onDeleted: () => void | Promise<void>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [card, setCard] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const onFile = async (f: File | undefined) => {
    setParsed(null);
    setDone(null);
    if (!f) return;
    setFile(f);
    try {
      const r = await parseCardFile(f);
      setParsed(r);
      setCard(r.cardGuess);
    } catch (e) {
      onError(errMsg(e));
    }
  };

  const onSave = async () => {
    if (!file || !parsed || !card.trim()) return;
    setBusy(true);
    try {
      const r = await saveImport(file.name, card.trim(), parsed.rows);
      setDone(`${r.added}건을 저장했습니다${r.duplicate ? ` (이미 올린 ${r.duplicate}건은 건너뜀)` : ''}. 맥미니가 1~2분 안에 분류합니다.`);
      const first = [...parsed.rows].sort((a, b) => b.tx_date.localeCompare(a.tx_date))[0]?.tx_date.slice(0, 7) ?? null;
      setParsed(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      await onSaved(first);
    } catch (e) {
      onError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (i: SpendImport) => {
    if (!confirm(`'${i.file_name}'에서 들어온 ${i.row_count}건을 지울까요?`)) return;
    try {
      await deleteImport(i.id);
      await onDeleted();
    } catch (e) {
      onError(errMsg(e));
    }
  };

  const dates = parsed?.rows.map((r) => r.tx_date).sort() ?? [];

  return (
    <Panel title="카드 이용내역 올리기" subtitle="카드사 홈페이지·앱에서 받은 이용내역 엑셀(.xls, .xlsx) 또는 CSV. 파일은 이 브라우저에서만 읽고 날짜·가맹점·금액만 저장합니다.">
      <div className="add-form">
        <input ref={fileRef} type="file" accept=".xls,.xlsx,.csv,.htm,.html" onChange={(e) => onFile(e.target.files?.[0])} />

        {parsed && (
          <>
            <p className="small">
              <strong>{parsed.rows.length}건</strong> · {dates[0]} ~ {dates[dates.length - 1]} · 합계 {won(parsed.rows.reduce((s, r) => s + r.amount, 0))}
              <br />
              <span className="muted">
                읽은 칸: 날짜 '{parsed.columns.date}', 가맹점 '{parsed.columns.merchant}', 금액 '{parsed.columns.amount}'
                {parsed.columns.cancel && `, 취소 표시 '${parsed.columns.cancel}'`} ({parsed.sheet} 시트)
              </span>
            </p>
            {parsed.warnings.map((w) => <p key={w} className="err-text small">{w}</p>)}
            <div className="table-scroll">
              <table className="lab-table">
                <tbody>
                  {parsed.rows.slice(0, 6).map((r, i) => (
                    <tr key={i}><th>{r.tx_date}</th><td style={{ textAlign: 'left' }}>{r.merchant}</td><td>{won(r.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row">
              <label className="field-label" style={{ flex: 1 }}>
                카드 이름
                <input list="spend-cards" value={card} onChange={(e) => setCard(e.target.value)} maxLength={30} placeholder="예: 현대카드" />
                <datalist id="spend-cards">
                  {[...new Set([...knownCards, '현대카드', '우리카드', '신한카드', '롯데카드', 'KB카드'])].map((c) => <option key={c} value={c} />)}
                </datalist>
              </label>
              <button className="btn primary" onClick={onSave} disabled={busy || !card.trim()} style={{ alignSelf: 'flex-end' }}>
                {busy ? '저장 중…' : `${parsed.rows.length}건 저장`}
              </button>
            </div>
          </>
        )}
        {done && <p className="ok-text small">{done}</p>}


        {imports.length > 0 && (
          <>
            <h3 className="sub-title">올린 파일</h3>
            <ul className="import-list">
              {imports.map((i) => (
                <li key={i.id} className="row" style={{ padding: '8px 0' }}>
                  <span className="ellipsis" style={{ flex: 1 }}>{i.card} · {i.file_name}</span>
                  <span className="muted small">{i.row_count}건 · {i.created_at.slice(0, 10)}</span>
                  <button className="link-btn small" onClick={() => onDelete(i)}>지우기</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Panel>
  );
}

function ManualAdd({ knownCards, onError, onAdded }: { knownCards: string[]; onError: (m: string) => void; onAdded: (month: string | null) => void | Promise<void> }) {
  const blank = { tx_date: todaySeoul(), merchant: '', amount: '', card: knownCards[0] ?? '현금', category: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const amount = Number(f.amount.replace(/[^\d-]/g, ''));
  const ready = f.tx_date && f.merchant.trim() && amount && f.card.trim() && f.category;
  const onAdd = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await addManualTx({ tx_date: f.tx_date, merchant: f.merchant.trim().slice(0, 200), amount, card: f.card.trim().slice(0, 30), category: f.category });
      setF({ ...blank, card: f.card });
      await onAdded(f.tx_date.slice(0, 7));
    } catch (e) {
      onError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="manual-add">
      <input type="date" aria-label="날짜" value={f.tx_date} onChange={(e) => setF({ ...f, tx_date: e.target.value })} />
      <input placeholder="가맹점·내용" maxLength={200} value={f.merchant} onChange={(e) => setF({ ...f, merchant: e.target.value })} />
      <input inputMode="numeric" placeholder="금액 (취소는 -)" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d-]/g, '').replace(/(?!^)-/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') })} />
      <input list="spend-cards-manual" placeholder="카드 (또는 현금)" maxLength={30} value={f.card} onChange={(e) => setF({ ...f, card: e.target.value })} />
      <datalist id="spend-cards-manual">
        {[...new Set([...knownCards, '현금', '현대카드', '우리카드', '신한카드', '롯데카드', 'KB카드'])].map((c) => <option key={c} value={c} />)}
      </datalist>
      <select aria-label="분류" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
        <option value="" disabled>분류</option>
        {SPEND_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <button type="button" className="btn primary" onClick={onAdd} disabled={busy || !ready}>{busy ? '추가 중…' : '추가'}</button>
    </div>
  );
}
