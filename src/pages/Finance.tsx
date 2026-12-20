import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  addAccount,
  deleteAccount,
  loadFinance,
  loadFinInsight,
  requestFinInsight,
  saveBalances,
  saveFlow,
  updateAccount,
  type FinAccount,
  type FinBalance,
  type FinInsight,
  type FinKind,
  type FinMonth,
  BALANCE_FROM,
} from '../api/finance';
import { todaySeoul } from '../lib/date';
import { PageHeader, ErrorBanner, EmptyState, Panel, StatTile, errMsg } from '../components/ui';
import { LineChart } from '../components/LineChart';
import { MultiLineChart } from '../components/MultiLineChart';
import { Donut } from '../components/Donut';
import { FinanceChat } from '../components/FinanceChat';
import { Icon } from '../components/Icon';

const KIND_LABEL: Record<FinKind, string> = { real_estate: '부동산', financial: '금융자산', debt: '대출' };
const KIND_ORDER: FinKind[] = ['real_estate', 'financial', 'debt'];

// ---------- 숫자·날짜 ----------
const parseWon = (s: string): number | null => {
  const t = s.replace(/[^\d-]/g, '');
  if (!t || t === '-') return null;
  const v = parseInt(t, 10);
  return Number.isFinite(v) ? v : null;
};
const typeWon = (s: string) => {
  const v = parseWon(s);
  return v == null ? (s.trim().startsWith('-') ? '-' : '') : v.toLocaleString('ko-KR');
};
const won = (v: number) => `${v.toLocaleString('ko-KR')}원`;
/** 22.32억 · 1,858만 */
function short(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e8) return `${sign}${(a / 1e8).toFixed(2)}억`;
  return `${sign}${Math.round(a / 1e4).toLocaleString('ko-KR')}만`;
}
const signed = (v: number, f: (n: number) => string = short) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v))}`;
const tone = (v: number) => (v > 0 ? 'rise' : v < 0 ? 'fall' : 'flat');

// 자산 종류. 색은 종류마다 고정 (기간·필터가 바뀌어도 같은 색)
const GROUPS = [
  { name: '부동산', color: 'var(--series-1)' },
  { name: '주식', color: 'var(--series-2)' },
  { name: '채권', color: 'var(--series-3)' },
  { name: '현금성', color: 'var(--series-4)' },
  { name: '부채', color: 'var(--series-5)' },
] as const;
type Group = (typeof GROUPS)[number]['name'];
/** 국내·해외 주식, 해외 ETF, ISA·IRP(주식 추종 위주)는 주식으로 묶는다 */
function groupOf(a: FinAccount): Group {
  if (a.kind === 'real_estate') return '부동산';
  if (a.kind === 'debt') return '부채';
  if (/채권/.test(a.category)) return '채권';
  if (/현금|예금|MMF|CMA/i.test(a.category)) return '현금성';
  return '주식';
}
type Period = '6m' | '1y' | 'all' | 'custom';

const DEFAULT_TARGET = 6_900_000; // 적립 목표 기본값 (지난달 값이 있으면 그것을 쓴다)
const monthOf = (d: string) => `${d.slice(0, 7)}-01`;
const monthLabel = (m: string) => `${Number(m.slice(0, 4))}년 ${Number(m.slice(5, 7))}월`;
const monthSec = (m: string) => Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 15) / 1000;
const secLabel = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${String(d.getUTCFullYear()).slice(2)}.${d.getUTCMonth() + 1}`;
};

/** 뒤에서 n번째 (없으면 undefined) */
const fromEnd = <T,>(a: T[], n: number): T | undefined => a[a.length - n];

/** 내용이 그대로면 이전 값을 유지한다 (한쪽을 저장해도 다른 쪽에 적던 내용이 지워지지 않게) */
const keepSame = <T,>(next: T) => (cur: T): T => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next);

/** 계정 종류에 따라 순자산에 더하거나 뺀다 */
const signOf = (k: FinKind) => (k === 'debt' ? -1 : 1);

export default function Finance() {
  const [accounts, setAccounts] = useState<FinAccount[]>([]);
  const [balances, setBalances] = useState<FinBalance[]>([]);
  const [months, setMonths] = useState<FinMonth[]>([]);
  const [insight, setInsight] = useState<FinInsight | null>(null);
  const [family, setFamily] = useState<{ accounts: FinAccount[]; balances: FinBalance[] }>({ accounts: [], balances: [] });
  const [who, setWho] = useState<string | null>(null); // null = 본인
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<'flow' | 'assets' | null>(null);
  const [series, setSeries] = useState<'net' | 'fin' | 'type'>('net');
  const [period, setPeriod] = useState<Period>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [pieScope, setPieScope] = useState<'all' | 'fin'>('fin');
  const [openMonth, setOpenMonth] = useState<string | null>(null);

  const reload = () =>
    loadFinance().then((d) => {
      // 가족 자산은 처음부터 따로 둔다 (본인 합계·입력 화면에 섞이지 않도록)
      const others = d.accounts.filter((a) => a.owner);
      const otherIds = new Set(others.map((a) => a.id));
      setAccounts(d.accounts.filter((a) => !a.owner));
      setBalances(keepSame(d.balances.filter((b) => !otherIds.has(b.account_id))));
      setFamily({ accounts: others, balances: d.balances.filter((b) => otherIds.has(b.account_id)) });
      setMonths(keepSame(d.months));
      setInsight(d.insight);
    });

  useEffect(() => {
    reload()
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);

  const accById = useMemo(() => Object.fromEntries(accounts.map((a) => [a.id, a])), [accounts]);

  // 달별 순자산·금융자산(부동산 제외, 대출 차감)
  const totals = useMemo(() => {
    const map = new Map<string, { net: number; fin: number }>();
    for (const b of balances) {
      const a = accById[b.account_id];
      if (!a) continue;
      const t = map.get(b.month) ?? { net: 0, fin: 0 };
      t.net += signOf(a.kind) * b.amount;
      if (a.kind !== 'real_estate') t.fin += signOf(a.kind) * b.amount;
      map.set(b.month, t);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [balances, accById]);

  const latest = fromEnd(totals, 1);
  const prev = fromEnd(totals, 2);
  const latestMonth = latest?.[0] ?? null;
  const amountsIn = (m: string | null | undefined) => Object.fromEntries(balances.filter((b) => b.month === m).map((b) => [b.account_id, b.amount]));
  const cur = amountsIn(latestMonth);
  const before = amountsIn(prev?.[0]);
  // 비중의 분모: 대출을 빼기 전 자산 총액
  const gross = Object.entries(cur).reduce((s, [id, v]) => s + (accById[id] && accById[id].kind !== 'debt' ? v : 0), 0);

  // balance = 수입 − 전월 지출 − 적립 목표. 잔액은 balance를 쌓은 것 (BALANCE_FROM에서 0부터 다시)
  const flowRows = useMemo(() => {
    let acc = 0;
    return months.map((m) => {
      if (m.month === BALANCE_FROM) acc = 0;
      const balance = m.income != null && m.expense != null ? m.income - m.expense - (m.reserve_target ?? 0) : null;
      // 적립 목표를 정하지 않았던 달(2025년 초반)은 잔액에 넣지 않는다 (시트와 같게)
      const counted = balance != null && m.reserve_target != null;
      if (counted) acc += balance;
      return { ...m, balance, cumulative: counted ? acc : null };
    });
  }, [months]);
  const lastFlow = fromEnd(flowRows.filter((f) => f.balance != null), 1);

  // 기간: 최근 6개월·1년·전체, 또는 직접 고른 시작~끝 달
  const allMonths = totals.map(([m]) => m);
  const lastM = fromEnd(allMonths, 1) ?? '';
  const range = (() => {
    if (period === 'custom') return { from: custom.from ? `${custom.from}-01` : allMonths[0] ?? '', to: custom.to ? `${custom.to}-01` : lastM };
    const n = period === '6m' ? 6 : period === '1y' ? 12 : Infinity;
    return { from: allMonths[Math.max(0, allMonths.length - n)] ?? '', to: lastM };
  })();
  const ranged = totals.filter(([m]) => m >= range.from && m <= range.to);
  const points = ranged.map(([m, t]) => [monthSec(m), series === 'fin' ? t.fin : t.net] as [number, number]);

  // 종류별 월 합계 (부채는 양수로)
  const byGroup = useMemo(() => {
    const map = new Map<string, Record<string, number>>();
    for (const b of balances) {
      const a = accById[b.account_id];
      if (!a) continue;
      const g = map.get(b.month) ?? {};
      g[groupOf(a)] = (g[groupOf(a)] ?? 0) + b.amount;
      map.set(b.month, g);
    }
    return map;
  }, [balances, accById]);
  const groupLines = GROUPS.map((g) => ({ name: g.name, color: g.color, values: ranged.map(([m]) => byGroup.get(m)?.[g.name] ?? null) }));
  const pieMonth = fromEnd(ranged, 1)?.[0] ?? null;
  const pieRow = (pieMonth && byGroup.get(pieMonth)) || {};
  const pieSlices = GROUPS.filter((g) => g.name !== '부채' && (pieScope === 'all' || g.name !== '부동산')).map((g) => ({ name: g.name, color: g.color, value: pieRow[g.name] ?? 0 }));
  const trend = points.length > 1 ? points[points.length - 1][1] - points[0][1] : 0;

  const pending = !!insight?.requested_at && (!insight.created_at || insight.requested_at > insight.created_at);
  const ins = insight?.insight ?? null;

  // 분석을 기다리는 동안만 다시 읽는다
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => {
      if (!document.hidden) loadFinInsight().then(setInsight).catch(() => {});
    }, 10000);
    return () => clearInterval(t);
  }, [pending]);

  const onRequest = async () => {
    try {
      const requested_at = await requestFinInsight();
      setInsight((c) => ({ insight: c?.insight ?? null, created_at: c?.created_at ?? null, requested_at }));
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const owners = [...new Set(family.accounts.map((a) => a.owner!))];
  const ownerTabs = owners.length > 0 && (
    <div className="segmented owner-tabs" role="tablist" aria-label="누구의 자산">
      {[null, ...owners].map((o) => (
        <button key={o ?? ''} role="tab" aria-selected={who === o} className={who === o ? 'active' : ''} onClick={() => setWho(o)}>{o ?? '내 자산'}</button>
      ))}
    </div>
  );

  if (who) {
    return (
      <div>
        <PageHeader eyebrow="Finance" title="자산" subtitle={`${who} 자산 · 내 순자산에는 넣지 않습니다`} />
        <ErrorBanner error={error} onClose={() => setError(null)} />
        {ownerTabs}
        <PersonAssets key={who} accounts={family.accounts.filter((a) => a.owner === who)} balances={family.balances} onError={setError} onSaved={reload} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow={latestMonth ? `${monthLabel(latestMonth)} 기준` : 'Finance'}
        title="자산"
        subtitle="자산 내역과 수입·지출을 각각 따로 입력하고 저장합니다"
        right={
          <button className={`btn small${editing ? ' primary' : ''}`} onClick={() => setEditing((v) => (v ? null : firstTab()))}>
            {editing ? '닫기' : <><Icon name="edit" size={16} /> 입력</>}
          </button>
        }
      />
      <ErrorBanner error={error} onClose={() => setError(null)} />
      {ownerTabs}

      {editing && (
        <>
          <div className="segmented owner-tabs" role="tablist" aria-label="입력할 것">
            {([['flow', '수입·지출 입력'], ['assets', '자산 내역 입력']] as const).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={editing === k} className={editing === k ? 'active' : ''} onClick={() => setEditing(k)}>{l}</button>
            ))}
          </div>
          {/* 둘 다 띄워 두고 하나만 보인다: 탭을 오가도 적던 내용이 남도록 */}
          <div hidden={editing !== 'flow'}>
            <FlowEditor months={months} onError={setError} onSaved={async (m) => { await reload(); setOpenMonth(m); }} />
          </div>
          <div hidden={editing !== 'assets'}>
            <AssetEditor accounts={accounts} balances={balances} onError={setError} onAccounts={setAccounts} onSaved={reload} />
          </div>
        </>
      )}

      {loading ? (
        <Panel><div className="muted">불러오는 중…</div></Panel>
      ) : totals.length === 0 && months.length === 0 ? (
        <Panel>
          <EmptyState>
            아직 기록이 없습니다.
            <button className="btn primary" onClick={() => setEditing(firstTab())}>이번 달 입력</button>
          </EmptyState>
        </Panel>
      ) : (
        <>
          <div className="stats">
            <StatTile
              label="순자산"
              value={latest ? short(latest[1].net) : '—'}
              foot={latest && prev && <span className={tone(latest[1].net - prev[1].net)}>전월 대비 {signed(latest[1].net - prev[1].net)}</span>}
            />
            <StatTile
              label="금융자산"
              value={latest ? short(latest[1].fin) : '—'}
              foot={latest && prev ? <span className={tone(latest[1].fin - prev[1].fin)}>전월 대비 {signed(latest[1].fin - prev[1].fin)}</span> : '부동산 제외, 대출 차감'}
            />
            <StatTile
              label={lastFlow ? `${Number(lastFlow.month.slice(5, 7))}월 balance` : '이번 달 balance'}
              value={lastFlow ? <span className={tone(lastFlow.balance!)}>{signed(lastFlow.balance!)}</span> : '—'}
              foot={lastFlow && `수입 ${short(lastFlow.income!)} − 지출 ${short(lastFlow.expense!)} − 적립 ${short(lastFlow.reserve_target ?? 0)}`}
            />
            <StatTile
              label="잔액"
              value={lastFlow?.cumulative != null ? <span className={tone(lastFlow.cumulative)}>{signed(lastFlow.cumulative)}</span> : '—'}
              foot={lastFlow && lastFlow.month >= BALANCE_FROM ? `${monthLabel(BALANCE_FROM)}부터 balance 합계` : `${monthLabel(BALANCE_FROM)}부터 0에서 다시 시작`}
            />
          </div>

          {totals.length > 0 && (
            <Panel
              title="자산 추이"
              subtitle={series === 'net' ? '부동산 포함, 대출 차감' : series === 'fin' ? '부동산 제외, 대출 차감' : '종류별 금액 · 이름을 눌러 선 끄기/켜기 (부동산은 꺼 둠)'}
              right={series !== 'type' && points.length > 1 ? <span className={`period-change ${tone(trend)}`}>{signed(trend)}</span> : undefined}
            >
              <div className="chart-controls">
                <div className="segmented" role="tablist" aria-label="보기">
                  {([['net', '순자산'], ['fin', '금융자산'], ['type', '종류별']] as const).map(([k, l]) => (
                    <button key={k} role="tab" aria-selected={series === k} className={series === k ? 'active' : ''} onClick={() => setSeries(k)}>
                      {l}
                    </button>
                  ))}
                </div>
                <div className="segmented" role="tablist" aria-label="기간">
                  {([['6m', '6개월'], ['1y', '1년'], ['all', '전체'], ['custom', '직접']] as const).map(([k, l]) => (
                    <button key={k} role="tab" aria-selected={period === k} className={period === k ? 'active' : ''} onClick={() => {
                      setPeriod(k);
                      if (k === 'custom' && !custom.from) setCustom({ from: range.from.slice(0, 7), to: range.to.slice(0, 7) });
                    }}>
                      {l}
                    </button>
                  ))}
                </div>
                {period === 'custom' && (
                  <div className="range-inputs">
                    <input type="month" aria-label="시작 달" value={custom.from} min={allMonths[0]?.slice(0, 7)} max={custom.to || lastM.slice(0, 7)} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
                    <span className="muted">~</span>
                    <input type="month" aria-label="끝 달" value={custom.to} min={custom.from || allMonths[0]?.slice(0, 7)} max={lastM.slice(0, 7)} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
                  </div>
                )}
              </div>
              {series === 'type' ? (
                <MultiLineChart xs={ranged.map(([m]) => monthSec(m))} series={groupLines} format={short} xLabel={secLabel} initiallyHidden={['부동산']} />
              ) : (
                <LineChart
                  points={points}
                  range="1y"
                  color={trend >= 0 ? 'var(--rise)' : 'var(--fall)'}
                  format={short}
                  label={series === 'net' ? '순자산' : '금융자산'}
                  dateFormat={secLabel}
                />
              )}
            </Panel>
          )}

          {pieMonth && (
            <Panel
              title="종류별 비중"
              subtitle={`${monthLabel(pieMonth)} · 주식에 ISA·IRP 포함 · 부채는 비중에서 뺌`}
              right={
                <div className="segmented" role="tablist" aria-label="범위">
                  {([['fin', '금융자산'], ['all', '전체 자산']] as const).map(([k, l]) => (
                    <button key={k} role="tab" aria-selected={pieScope === k} className={pieScope === k ? 'active' : ''} onClick={() => setPieScope(k)}>{l}</button>
                  ))}
                </div>
              }
            >
              <Donut slices={pieSlices} format={short} center={{ label: pieScope === 'fin' ? '금융자산' : '총자산', value: short(pieSlices.reduce((t, s) => t + s.value, 0)) }} />
              {(pieRow['부채'] ?? 0) > 0 && (
                <p className="panel-note">
                  <span className="swatch" style={{ background: 'var(--series-5)' }} />부채 {short(pieRow['부채'])} · 빼고 나면 {pieScope === 'fin' ? '금융자산' : '순자산'} {short(pieSlices.reduce((t, s) => t + s.value, 0) - pieRow['부채'])}
                </p>
              )}
            </Panel>
          )}

          {latestMonth && (
            <Panel title="자산 구성" subtitle={`${monthLabel(latestMonth)} · 전월 대비`} flush>
              <div className="table-scroll">
                <table className="lab-table fin-table">
                  <thead>
                    <tr><th>항목</th><th>금액</th><th>전월 대비</th><th>비중</th></tr>
                  </thead>
                  <tbody>
                    {KIND_ORDER.flatMap((k) =>
                      accounts
                        .filter((a) => a.kind === k && (cur[a.id] != null || before[a.id] != null))
                        .map((a) => {
                          const v = cur[a.id] ?? 0;
                          const d = v - (before[a.id] ?? 0);
                          return (
                            <tr key={a.id}>
                              <th>{a.name}<small>{a.category}</small></th>
                              <td className={k === 'debt' ? 'fall' : ''}>{k === 'debt' ? '−' : ''}{v.toLocaleString('ko-KR')}</td>
                              <td className={tone(signOf(k) * d)}>{prev ? signed(signOf(k) * d) : ''}</td>
                              <td className="muted">{k === 'debt' || !gross ? '' : `${((v / gross) * 100).toFixed(1)}%`}</td>
                            </tr>
                          );
                        }),
                    )}
                    {latest && (
                      <>
                        <tr className="fin-total"><th>금융자산 합계</th><td>{latest[1].fin.toLocaleString('ko-KR')}</td><td className={tone(prev ? latest[1].fin - prev[1].fin : 0)}>{prev ? signed(latest[1].fin - prev[1].fin) : ''}</td><td /></tr>
                        <tr className="fin-total"><th>순자산</th><td>{latest[1].net.toLocaleString('ko-KR')}</td><td className={tone(prev ? latest[1].net - prev[1].net : 0)}>{prev ? signed(latest[1].net - prev[1].net) : ''}</td><td /></tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {flowRows.length > 0 && (
            <Panel title="월별 수입·지출" subtitle={`balance = 수입 − 전월 지출 − 적립 목표 · 잔액은 balance 합계 (${monthLabel(BALANCE_FROM)}부터 0에서 시작) · 줄을 누르면 내역`} flush>
              <div className="table-scroll">
                <table className="lab-table fin-table">
                  <thead>
                    <tr><th>월</th><th>수입</th><th>전월 지출</th><th>적립 목표</th><th>balance</th><th>잔액</th></tr>
                  </thead>
                  <tbody>
                    {[...flowRows].reverse().map((f) => (
                      <FlowRow key={f.month} f={f} open={openMonth === f.month} onToggle={() => setOpenMonth(openMonth === f.month ? null : f.month)} />
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          <Panel
            title="AI 인사이트"
            subtitle={insight?.created_at ? `${new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(insight.created_at))} 분석 · 기록의 흐름 정리이며 투자 조언이 아닙니다` : '기록의 흐름 정리이며 투자 조언이 아닙니다'}
            right={<button className="btn small" onClick={onRequest} disabled={pending}>{pending ? '분석 중…' : ins ? '다시 분석' : '분석하기'}</button>}
          >
            {pending && <p className="panel-note">1~2분 안에 여기에 나타납니다.</p>}
            {ins ? (
              <>
                <p className="insight"><strong>{ins.headline}</strong></p>
                <ul className="insight-items">
                  {ins.points.map((p, i) => (
                    <li key={i}>
                      <span className={`status-badge ${p.status}`}>{p.topic}</span>
                      <span>{p.text}</span>
                    </li>
                  ))}
                </ul>
                {ins.next_month.length > 0 && (
                  <>
                    <h3 className="sub-title" style={{ marginTop: 16 }}>다음 달에 볼 것</h3>
                    <ul className="bullets">{ins.next_month.map((t, i) => <li key={i}>{t}</li>)}</ul>
                  </>
                )}
              </>
            ) : (
              !pending && <p className="muted small">'분석하기'를 누르면 그때만 분석합니다.</p>
            )}
            {ins && <FinanceChat onError={setError} />}
          </Panel>
        </>
      )}
    </div>
  );
}

function FlowRow({
  f,
  open,
  onToggle,
}: {
  f: FinMonth & { balance: number | null; cumulative: number | null };
  open: boolean;
  onToggle: () => void;
}) {
  const n = (v: number | null) => (v == null ? '' : v.toLocaleString('ko-KR'));
  const hasDetail = f.items.length > 0 || !!f.memo;
  return (
    <>
      <tr className={hasDetail ? 'fin-click' : ''} onClick={hasDetail ? onToggle : undefined}>
        <th>{monthLabel(f.month)}{hasDetail && <small>{open ? '접기' : f.memo ? '내역·메모' : '내역'}</small>}</th>
        <td>{n(f.income)}</td>
        <td>{n(f.expense)}</td>
        <td className="muted">{n(f.reserve_target)}</td>
        <td className={f.balance != null ? tone(f.balance) : ''}>{f.balance == null ? '' : signed(f.balance, (v) => v.toLocaleString('ko-KR'))}</td>
        <td className={f.cumulative != null ? tone(f.cumulative) : ''}>{f.cumulative == null ? '' : signed(f.cumulative, (v) => v.toLocaleString('ko-KR'))}</td>
      </tr>
      {open && (
        <tr className="fin-detail">
          <td colSpan={6}>
            {f.items.length > 0 && (
              <div className="chips">
                {f.items.filter((it) => it.amount != null).map((it, i) => (
                  <span key={i} className="chip">{it.name} <b>{it.amount!.toLocaleString('ko-KR')}</b></span>
                ))}
              </div>
            )}
            {f.memo && <p className="insight" style={{ marginTop: f.items.length ? 10 : 0 }}>{f.memo}</p>}
          </td>
        </tr>
      )}
    </>
  );
}

// ---------- 한 달 입력: 수입·지출과 자산 내역은 적는 날이 달라 따로 저장한다 ----------
// 지출은 전달 말, 자산은 5일경, 수입은 15일경
const dayOf = () => Number(todaySeoul().slice(8, 10));
const firstTab = () => (dayOf() <= 10 ? 'assets' : 'flow');
/** 20일부터는 다음 달 수입·지출을 미리 적는 때 */
const flowMonth = () => {
  const [y, m] = todaySeoul().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + (dayOf() >= 20 ? 1 : 0), 1)).toISOString().slice(0, 10);
};

function FlowEditor({ months, onError, onSaved }: { months: FinMonth[]; onError: (m: string) => void; onSaved: (month: string) => Promise<void> }) {
  const [month, setMonth] = useState(flowMonth);
  const [flow, setFlow] = useState({ income: '', expense: '', target: '', memo: '' });
  const [items, setItems] = useState<{ name: string; amount: string; fixed: boolean }[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const has = months.some((m) => m.month === month);

  useEffect(() => {
    const same = months.find((m) => m.month === month);
    const last = fromEnd(months.filter((m) => m.month < month), 1);
    const fs = same ?? last;
    setFlow({
      income: same?.income != null ? same.income.toLocaleString('ko-KR') : '',
      expense: same?.expense != null ? same.expense.toLocaleString('ko-KR') : '',
      target: (fs?.reserve_target ?? DEFAULT_TARGET).toLocaleString('ko-KR'),
      memo: same?.memo ?? '',
    });
    // 새 달: 고정 지출은 금액까지, 변동 지출(카드값 등)은 이름만 채운다
    setItems(
      (fs?.items ?? []).map((i) => ({
        name: i.name,
        amount: i.amount != null && (same || i.fixed) ? i.amount.toLocaleString('ko-KR') : '',
        fixed: !!i.fixed,
      })),
    );
  }, [month, months]);

  // 지출 내역이 있으면 전월 지출은 그 합계
  const expense = items.length > 0 ? items.reduce((t, i) => t + (parseWon(i.amount) ?? 0), 0) : parseWon(flow.expense);
  const balance = parseWon(flow.income) != null && expense != null ? parseWon(flow.income)! - expense - (parseWon(flow.target) ?? 0) : null;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveFlow(month, {
        income: parseWon(flow.income),
        expense,
        reserve_target: parseWon(flow.target),
        items: items.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), amount: parseWon(i.amount), fixed: i.fixed })),
        memo: flow.memo.trim() || null,
      });
      await onSaved(month);
      setSaved(true);
    } catch (err) {
      onError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title="수입·지출 (원)" subtitle={has ? '이미 저장한 달입니다. 고쳐서 다시 저장하면 바뀝니다.' : '아는 것만 먼저 저장하고, 수입은 나중에 채워도 됩니다.'}>
      <form className="add-form" onSubmit={onSubmit} onChange={() => setSaved(false)}>
        <label className="field-label">
          기준 달
          <input type="month" value={month.slice(0, 7)} onChange={(e) => e.target.value && setMonth(`${e.target.value}-01`)} />
        </label>

        <div className="field-grid">
          <label className="field-label">이 달 수입<input inputMode="numeric" value={flow.income} onChange={(e) => setFlow({ ...flow, income: typeWon(e.target.value) })} /></label>
          {items.length > 0 ? (
            <div className="field-label">전월 지출<strong>{won(expense ?? 0)}</strong><small className="muted">아래 지출 내역 합계</small></div>
          ) : (
            <label className="field-label">전월 지출<input inputMode="numeric" value={flow.expense} onChange={(e) => setFlow({ ...flow, expense: typeWon(e.target.value) })} /></label>
          )}
          <label className="field-label">적립 목표<input inputMode="numeric" value={flow.target} placeholder="세금·상환 등 매달 따로 모을 돈" onChange={(e) => setFlow({ ...flow, target: typeWon(e.target.value) })} /></label>
          {parseWon(flow.income) != null && expense != null && (
            <div className="field-label">
              balance
              <strong className={tone(balance!)}>{signed(balance!, won)}</strong>
              <small className="muted">수입 − 전월 지출 − 적립 목표</small>
            </div>
          )}
        </div>

        <h3 className="sub-title">지출 내역 <span className="muted small">(고정은 다음 달에 금액까지, 나머지는 이름만 채워 둠)</span></h3>
        <div className="fin-items">
          {items.map((it, i) => (
            <div key={i} className="fin-item">
              <input value={it.name} placeholder="이름" maxLength={40} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input inputMode="numeric" value={it.amount} placeholder={it.fixed ? '금액' : '이번 달 금액'} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, amount: typeWon(e.target.value) } : x)))} />
              <label className="fin-fixed" title="고정 지출이면 다음 달에도 같은 금액을 채워 둡니다">
                <input type="checkbox" checked={it.fixed} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, fixed: e.target.checked } : x)))} />
                고정
              </label>
              <button type="button" className="icon-btn" aria-label="지우기" onClick={() => setItems(items.filter((_, j) => j !== i))}><Icon name="close" size={16} /></button>
            </div>
          ))}
          <button type="button" className="link-btn small" onClick={() => setItems([...items, { name: '', amount: '', fixed: false }])}>+ 내역 추가</button>
        </div>

        <label className="field-label">
          메모
          <textarea rows={3} value={flow.memo} maxLength={4000} onChange={(e) => setFlow({ ...flow, memo: e.target.value })} placeholder="이 달의 계획·결정 (AI 분석에는 보내지 않음)" />
        </label>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          {saved && <span className="muted small">저장했습니다</span>}
          <button className="btn primary" disabled={saving}>{saving ? '저장 중…' : `${monthLabel(month)} 수입·지출 저장`}</button>
        </div>
      </form>
    </Panel>
  );
}

function AssetEditor({
  accounts,
  balances,
  onError,
  onAccounts,
  onSaved,
}: {
  accounts: FinAccount[];
  balances: FinBalance[];
  onError: (m: string) => void;
  onAccounts: (a: FinAccount[]) => void;
  onSaved: () => Promise<void>;
}) {
  const [month, setMonth] = useState(monthOf(todaySeoul()));
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState({ category: '', name: '', kind: 'financial' as FinKind });

  // 달을 고르면: 그 달 기록이 있으면 그대로, 없으면 직전 달 값으로 채운다 (바뀐 것만 고치면 되도록)
  const has = balances.some((b) => b.month === month);
  const src = has ? month : fromEnd([...new Set(balances.map((b) => b.month))].filter((m) => m < month).sort(), 1);
  useEffect(() => {
    // 숨긴 항목은 지난달 값으로 채우지 않는다 (예: 종목별로 나누기 전의 합계 항목)
    const hiddenIds = new Set(accounts.filter((a) => a.archived).map((a) => a.id));
    setAmounts(Object.fromEntries(balances.filter((b) => b.month === src && (has || !hiddenIds.has(b.account_id))).map((b) => [b.account_id, b.amount.toLocaleString('ko-KR')])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, balances]); // accounts는 빼 둔다: 숨기기·추가할 때 입력 중인 값이 지워지지 않도록

  const visible = accounts.filter((a) => !a.archived || amounts[a.id]);
  const hidden = accounts.filter((a) => a.archived && !amounts[a.id]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveBalances(month, Object.fromEntries(accounts.map((a) => [a.id, parseWon(amounts[a.id] ?? '')])));
      await onSaved();
      setSaved(true);
    } catch (err) {
      onError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const onAddAccount = async () => {
    if (!adding.name.trim() || !adding.category.trim()) return;
    try {
      const a = await addAccount({ category: adding.category.trim(), name: adding.name.trim(), kind: adding.kind, note: null }, Math.max(0, ...accounts.map((x) => x.sort_order)) + 1);
      onAccounts([...accounts, a]);
      setAdding({ category: '', name: '', kind: 'financial' });
    } catch (err) {
      onError(errMsg(err));
    }
  };

  const setArchived = async (a: FinAccount, archived: boolean) => {
    try {
      const u = await updateAccount(a.id, { archived });
      onAccounts(accounts.map((x) => (x.id === a.id ? u : x)));
    } catch (err) {
      onError(errMsg(err));
    }
  };

  const onDelete = async (a: FinAccount) => {
    if (!confirm(`'${a.name}'을(를) 지울까요? 모든 달의 금액 기록도 함께 지워집니다. 더 이상 입력하지 않을 항목이면 '숨기기'를 쓰세요.`)) return;
    try {
      await deleteAccount(a.id);
      onAccounts(accounts.filter((x) => x.id !== a.id));
    } catch (err) {
      onError(errMsg(err));
    }
  };

  return (
    <Panel title="자산 내역 (원)" subtitle={has ? '이미 저장한 달입니다. 고쳐서 다시 저장하면 바뀝니다.' : src ? `${monthLabel(src)} 값으로 채워 두었습니다. 바뀐 것만 고쳐서 저장하세요.` : '항목별 금액을 적습니다.'}>
      <form className="add-form" onSubmit={onSubmit} onChange={() => setSaved(false)}>
        <label className="field-label">
          기준 달
          <input type="month" value={month.slice(0, 7)} onChange={(e) => e.target.value && setMonth(`${e.target.value}-01`)} />
        </label>

        <div className="fin-inputs">
          {KIND_ORDER.flatMap((k) =>
            visible.filter((a) => a.kind === k).map((a) => (
              <div key={a.id} className="fin-input">
                <label className="field-label">
                  <span>{a.name} <span className="muted small">{a.category}{k === 'debt' ? ' · 대출' : ''}</span></span>
                  <input inputMode="numeric" value={amounts[a.id] ?? ''} placeholder="비우면 이 달 기록 없음" onChange={(e) => setAmounts({ ...amounts, [a.id]: typeWon(e.target.value) })} />
                </label>
                <div className="row fin-acc-actions">
                  <button type="button" className="link-btn small" onClick={() => setArchived(a, true)}>숨기기</button>
                  <button type="button" className="link-btn small" onClick={() => onDelete(a)}>삭제</button>
                </div>
              </div>
            )),
          )}
        </div>
        {hidden.length > 0 && (
          <p className="muted small">
            숨긴 항목: {hidden.map((a, i) => (
              <span key={a.id}>{i > 0 && ', '}{a.name} <button type="button" className="link-btn small" onClick={() => setArchived(a, false)}>다시 보이기</button></span>
            ))}
          </p>
        )}
        <div className="field-grid fin-add">
          <input placeholder="새 항목 분류 (예: 해외 주식)" value={adding.category} onChange={(e) => setAdding({ ...adding, category: e.target.value })} maxLength={30} />
          <input placeholder="이름 (예: 연금저축)" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} maxLength={60} />
          <select value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value as FinKind })}>
            {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
          <button type="button" className="btn" onClick={onAddAccount} disabled={!adding.name.trim() || !adding.category.trim()}><Icon name="plus" size={16} /> 항목 추가</button>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          {saved && <span className="muted small">저장했습니다</span>}
          <button className="btn primary" disabled={saving}>{saving ? '저장 중…' : `${monthLabel(month)} 자산 저장`}</button>
        </div>
      </form>
    </Panel>
  );
}

// ---------- 가족 자산: 항목별 금액과 변동 그래프만 ----------
function PersonAssets({
  accounts,
  balances,
  onError,
  onSaved,
}: {
  accounts: FinAccount[];
  balances: FinBalance[];
  onError: (m: string) => void;
  onSaved: () => Promise<void>;
}) {
  const [month, setMonth] = useState(monthOf(todaySeoul()));
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [period, setPeriod] = useState<Exclude<Period, 'custom'>>('all');
  const [saving, setSaving] = useState(false);

  const at = (id: string, m: string | undefined) => balances.find((b) => b.account_id === id && b.month === m)?.amount ?? null;
  const ids = new Set(accounts.map((a) => a.id));
  const allMonths = [...new Set(balances.filter((b) => ids.has(b.account_id)).map((b) => b.month))].sort();
  const totalAt = (m: string) => accounts.reduce((t, a) => t + (at(a.id, m) ?? 0), 0);
  const last = fromEnd(allMonths, 1);
  const prev = fromEnd(allMonths, 2);
  const before = fromEnd(allMonths.filter((m) => m < month), 1);
  const has = allMonths.includes(month);

  // 달을 고르면 그 달 기록을 채운다
  useEffect(() => {
    setAmounts(Object.fromEntries(balances.filter((b) => b.month === month).map((b) => [b.account_id, b.amount.toLocaleString('ko-KR')])));
  }, [month, balances]);

  const shown = period === 'all' ? allMonths : allMonths.slice(period === '6m' ? -6 : -12);
  const lines = [
    { name: '합계', color: 'var(--series-1)', values: shown.map(totalAt) },
    ...accounts.map((a, i) => ({ name: a.name, color: `var(--series-${i + 2})`, values: shown.map((m) => at(a.id, m)) })),
  ];
  const change = (now: number, was: number) => <span className={tone(now - was)}>전월 대비 {signed(now - was)}</span>;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveBalances(month, Object.fromEntries(accounts.map((a) => [a.id, parseWon(amounts[a.id] ?? '')])));
      await onSaved();
    } catch (err) {
      onError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {last && (
        <div className="stats">
          <StatTile label={`합계 (${monthLabel(last)})`} value={short(totalAt(last))} foot={prev && change(totalAt(last), totalAt(prev))} />
          {accounts.map((a) => {
            const now = at(a.id, last);
            const was = at(a.id, prev);
            return <StatTile key={a.id} label={a.name} value={now != null ? short(now) : '—'} foot={now != null && was != null && change(now, was)} />;
          })}
        </div>
      )}

      <Panel title="변동 그래프" subtitle="이름을 눌러 선 끄기/켜기">
        {last ? (
          <>
            <div className="segmented" role="tablist" aria-label="기간">
              {([['6m', '6개월'], ['1y', '1년'], ['all', '전체']] as const).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={period === k} className={period === k ? 'active' : ''} onClick={() => setPeriod(k)}>{l}</button>
              ))}
            </div>
            <MultiLineChart xs={shown.map(monthSec)} series={lines} format={short} xLabel={secLabel} />
          </>
        ) : (
          <EmptyState>아래에서 첫 달 금액을 입력하면 그래프가 시작됩니다.</EmptyState>
        )}
      </Panel>

      <Panel title="한 달 입력" subtitle={has ? '이미 입력한 달입니다. 고쳐서 저장하세요. 모두 비우면 그 달 기록이 지워집니다.' : '그 달의 평가액을 원 단위로 적습니다.'}>
        <form className="add-form" onSubmit={onSubmit}>
          <label className="field-label">
            기준 달
            <input type="month" required value={month.slice(0, 7)} onChange={(e) => e.target.value && setMonth(`${e.target.value}-01`)} />
          </label>
          <div className="fin-inputs">
            {accounts.map((a) => {
              const was = at(a.id, before);
              return (
                <div key={a.id} className="fin-input">
                  <label className="field-label">
                    {a.name}
                    <input inputMode="numeric" value={amounts[a.id] ?? ''} placeholder={was != null ? `지난 기록 ${was.toLocaleString('ko-KR')}` : '금액'} onChange={(e) => setAmounts({ ...amounts, [a.id]: typeWon(e.target.value) })} />
                  </label>
                </div>
              );
            })}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn primary" disabled={saving || (!has && !accounts.some((a) => amounts[a.id]))}>{saving ? '저장 중…' : '저장'}</button>
          </div>
        </form>
      </Panel>
    </>
  );
}
