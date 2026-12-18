import { useState } from 'react';

export interface Slice {
  name: string;
  value: number;
  color: string;
}

const R = 80; // 바깥 반지름
const W = 26; // 고리 두께

/** 비중 도넛 + 옆에 이름·금액·비율 표. 0 이하인 조각은 그리지 않는다 */
export function Donut({ slices, format, center }: { slices: Slice[]; format: (v: number) => string; center?: { label: string; value: string } }) {
  const [hover, setHover] = useState<string | null>(null);
  const parts = slices.filter((s) => s.value > 0);
  const total = parts.reduce((t, s) => t + s.value, 0);
  if (!total) return <div className="chart-empty muted small">표시할 데이터가 없습니다</div>;

  let a0 = -Math.PI / 2;
  const arcs = parts.map((s) => {
    const a1 = a0 + (s.value / total) * Math.PI * 2;
    const arc = { ...s, a0, a1 };
    a0 = a1;
    return arc;
  });
  const pt = (r: number, a: number) => `${(R + r * Math.cos(a)).toFixed(2)},${(R + r * Math.sin(a)).toFixed(2)}`;
  const path = (s: number, e: number) => {
    if (e - s >= Math.PI * 2 - 1e-6) e = s + Math.PI * 2 - 1e-4; // 한 조각뿐일 때
    const big = e - s > Math.PI ? 1 : 0;
    const ri = R - W;
    return `M${pt(R, s)}A${R},${R} 0 ${big} 1 ${pt(R, e)}L${pt(ri, e)}A${ri},${ri} 0 ${big} 0 ${pt(ri, s)}Z`;
  };
  const shown = hover ? parts.find((p) => p.name === hover) : null;

  return (
    <div className="donut">
      <svg viewBox={`0 0 ${R * 2} ${R * 2}`} width={R * 2} height={R * 2} role="img" aria-label={parts.map((p) => `${p.name} ${Math.round((p.value / total) * 100)}%`).join(', ')}>
        {arcs.map((s) => (
          <path
            key={s.name}
            d={path(s.a0, s.a1)}
            fill={s.color}
            stroke="var(--surface)"
            strokeWidth={2}
            opacity={hover && hover !== s.name ? 0.35 : 1}
            onPointerEnter={() => setHover(s.name)}
            onPointerLeave={() => setHover(null)}
          />
        ))}
        <text x={R} y={R - 6} textAnchor="middle" className="donut-label">{shown ? shown.name : center?.label ?? '합계'}</text>
        <text x={R} y={R + 14} textAnchor="middle" className="donut-value">
          {shown ? `${((shown.value / total) * 100).toFixed(1)}%` : center?.value ?? format(total)}
        </text>
      </svg>
      <table className="donut-legend">
        <tbody>
          {parts.map((s) => (
            <tr key={s.name} className={hover && hover !== s.name ? 'dim' : ''} onPointerEnter={() => setHover(s.name)} onPointerLeave={() => setHover(null)}>
              <th><span className="swatch" style={{ background: s.color }} />{s.name}</th>
              <td>{format(s.value)}</td>
              <td className="muted">{((s.value / total) * 100).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
