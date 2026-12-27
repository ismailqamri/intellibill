import type { Day, Forecast } from './types';
import styles from './procurement.module.css';
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
export default function DemandChart({ history, forecast }: { history: Day[]; forecast: Forecast }) {
    const tested = new Map((forecast.backtest?.windows?.at(-1)?.daily || []).map(day => [day.date, day.predicted]));
    const actual = history.slice(-28), points = [...actual.map(d => ({ date: d.date, actual: d.observation === 'observed' ? d.quantitySold : null, predicted: null as number | null, tested: tested.get(d.date) ?? null })), ...forecast.daily.map(d => ({ date: d.date, actual: null as number | null, predicted: d.quantity, tested: null as number | null }))];
    if (!points.length) return <p>No chart data available.</p>;
    const max = Math.max(1, ...points.flatMap(p => [p.actual ?? 0, p.predicted ?? 0, p.tested ?? 0]));
    const x = (i: number) => 65 + i / Math.max(1, points.length - 1) * 800, y = (v: number) => 230 - v / max * 190;
    return <div><div className={styles.legend}><span>● Recorded sales</span><span>● Statistical forecast</span><span style={{ color: '#c77d33' }}>● Latest rolling-origin prediction</span><span>Gaps = unknown observations</span></div>
      <div className={styles.chart}><svg viewBox="0 0 900 285" role="img" aria-label={`Recorded units and ${forecast.horizon}-day predicted units for ${forecast.productName}. Unknown dates have no plotted value.`}>
        {[0, .5, 1].map(f => <g key={f}><line x1="65" x2="865" y1={y(f * max)} y2={y(f * max)} stroke="var(--ib-line, #ddd)" /><text x="55" y={y(f * max) + 4} textAnchor="end" fontSize="12" fill="currentColor">{fmt(f * max)}</text></g>)}
        {points.map((p, i) => <g key={p.date}>{(['actual', 'predicted', 'tested'] as const).map(kind => {
            const value = p[kind], previous = points[i - 1]?.[kind];
            if (value === null) return null;
            const color = kind === 'actual' ? '#2563eb' : kind === 'tested' ? '#c77d33' : '#0d9488';
            return <g key={kind}>{previous !== null && previous !== undefined && <line x1={x(i - 1)} x2={x(i)} y1={y(previous)} y2={y(value)} stroke={color} strokeWidth="2" />}<circle cx={x(i)} cy={y(value)} r="3" fill={color}><title>{p.date}: {fmt(value)} {kind === 'actual' ? 'recorded' : kind === 'tested' ? 'backtested' : 'predicted'} units</title></circle></g>;
        })}</g>)}
        {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((i, j) => <text key={j} x={x(i)} y="260" fontSize="12" textAnchor="middle" fill="currentColor">{points[i].date}</text>)}
      </svg></div><details><summary>View daily quantities as a table</summary><div className={styles.scroll}><table><thead><tr><th>Date (IST)</th><th>Recorded quantity</th><th>Predicted quantity</th><th>Historical backtest prediction</th></tr></thead><tbody>{points.map(p => <tr key={p.date}><td>{p.date}</td><td>{p.actual === null ? 'Unknown / unavailable' : fmt(p.actual)}</td><td>{p.predicted === null ? '—' : fmt(p.predicted)}</td><td>{p.tested === null ? '—' : fmt(p.tested)}</td></tr>)}</tbody></table></div></details></div>;
}
