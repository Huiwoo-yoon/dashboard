import { useLayoutEffect, useRef, useState } from 'react';

export interface LineSeries {
  name: string;
  color: string;
  values: (number | null)[]; // xs와 같은 길이. 값이 없으면 null
}

const H = 260;
const PAD = { top: 16, right: 64, bottom: 26, left: 8 };

/** 여러 선을 한 축에. 범례를 눌러 선을 끄고 켠다. 호버하면 그 시점의 모든 값 */
export function MultiLineChart({
  xs,
  series,
  format,
  xLabel,
  initiallyHidden = [],
}: {
  xs: number[];
  series: LineSeries[];
  format: (v: number) => string;
  xLabel: (x: number) => string;
  initiallyHidden?: string[];
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [off, setOff] = useState<Set<string>>(() => new Set(initiallyHidden));
  const empty = xs.length < 2;

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [empty]);

  const toggle = (n: string) => setOff((s) => {
    const next = new Set(s);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    return next;
  });

  const legend = (
    <div className="ml-legend">
      {series.map((s) => (
        <button key={s.name} type="button" className={off.has(s.name) ? 'off' : ''} aria-pressed={!off.has(s.name)} onClick={() => toggle(s.name)}>
          <span className="swatch line" style={{ background: s.color }} />
          {s.name}
        </button>
      ))}
    </div>
  );
  if (empty) return <>{legend}<div className="chart-empty muted small">두 달 이상 쌓이면 선으로 보입니다</div></>;

  const on = series.filter((s) => !off.has(s.name));
  const vals = on.flatMap((s) => s.values.filter((v): v is number => v != null));
  const width = Math.max(240, measured ?? 0);
  // 눈금은 1·2·2.5·5 × 10ⁿ 간격으로 맞춘다
  const bottom = vals.length ? Math.min(0, ...vals) : 0;
  const top = Math.max(bottom + 1, vals.length ? Math.max(...vals) : 1);
  const raw = (top - bottom) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const hi = Math.ceil(top / step) * step;
  const lo = Math.floor(bottom / step) * step;
  const iw = width - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (i / (xs.length - 1)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * ih;
  const yTicks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, k) => lo + k * step);
  const n = Math.min(xs.length, 4);
  const xTicks = [...new Set(Array.from({ length: n }, (_, k) => Math.round((k / (n - 1)) * (xs.length - 1))))];

  const pathOf = (s: LineSeries) => {
    let d = '';
    let pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(xs.length - 1, Math.round(((e.clientX - r.left) / r.width) * (xs.length - 1)))));
  };
  const tipLeft = hover != null ? Math.min(Math.max(x(hover), 90), width - 90) : 0;
  const tipRows = hover != null ? on.filter((s) => s.values[hover] != null).sort((a, b) => b.values[hover]! - a.values[hover]!) : [];

  return (
    <>
      {legend}
      <div className="chart" ref={wrap} style={{ height: H }}>
        {measured != null && measured > 0 && (
          <svg width={width} height={H} role="img" aria-label={on.map((s) => s.name).join(', ') + ' 추이'}>
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={PAD.left + iw} y1={y(v)} y2={y(v)} className="chart-grid" />
                <text x={PAD.left + iw + 8} y={y(v)} dy="0.32em" className="chart-axis">{format(v)}</text>
              </g>
            ))}
            {xTicks.map((i, k) => (
              <text key={i} x={x(i)} y={H - 6} textAnchor={k === 0 ? 'start' : k === xTicks.length - 1 ? 'end' : 'middle'} className="chart-axis">{xLabel(xs[i])}</text>
            ))}
            {on.map((s) => <path key={s.name} d={pathOf(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
            {hover != null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} className="chart-cross" />
                {tipRows.map((s) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover]!)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
              </g>
            )}
            <rect x={PAD.left} y={0} width={iw} height={H} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
          </svg>
        )}
        {hover != null && tipRows.length > 0 && (
          <div className="chart-tip ml-tip" style={{ left: tipLeft }}>
            <div className="t">{xLabel(xs[hover])}</div>
            {tipRows.map((s) => (
              <div key={s.name} className="ml-row"><span className="swatch" style={{ background: s.color }} />{s.name}<b>{format(s.values[hover]!)}</b></div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
