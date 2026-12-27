import { useState } from 'react';
import type { Recommendation } from './types';
import styles from './procurement.module.css';
const quantity = (value: number | null | undefined) => value == null ? 'Unavailable' : value.toLocaleString('en-IN', { maximumFractionDigits: 6 });
function decision(row: Recommendation) {
    const c = row.calculation;
    return !c.calculationVersion || c.status !== 'CALCULATED' || c.suggestedOrderQuantity == null ? 'Needs data' : c.suggestedOrderQuantity > 0 ? 'Purchase required' : 'No purchase required';
}
function coverageLabel(row: Recommendation) {
    const value = row.calculation.stockCoverage;
    if (!value || value.status === 'UNAVAILABLE' || value.days == null) return 'Unavailable — regenerate / review inputs';
    return `${value.status === 'AT_LEAST' ? 'At least ' : 'About '}${quantity(value.days)} days`;
}
export default function PurchaseRecommendations({ rows, busy, canGenerate, onDetails, onGenerate }: {
    rows: Recommendation[]; busy: boolean; canGenerate: boolean;
    onDetails: (row: Recommendation) => void; onGenerate: () => void;
}) {
    const [filter, setFilter] = useState('All');
    const categories = ['All', 'Purchase required', 'No purchase required', 'Needs data'];
    const rank: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3, 'No reorder required': 4 };
    const visible = rows.filter(row => filter === 'All' || decision(row) === filter).sort((a, b) => (rank[a.calculation.priority || ''] ?? 5) - (rank[b.calculation.priority || ''] ?? 5));
    return <section id="purchase-recommendations" className={styles.card} aria-label="Practical purchase recommendations">
        <div className={styles.header}><div><span className={styles.eyebrow}>PURCHASING ASSISTANT</span><h2>What should I purchase?</h2></div><button disabled={busy || !canGenerate} onClick={onGenerate}>Generate recommendations from selected run</button></div>
        <p>Saved stock snapshots, not live inventory. Demand over lead time + review period determines the order; 7/14/30-day demand is shown for comparison. Quantities are estimates based on recorded sales and configured policies.</p>
        <div className={styles.actions} role="group" aria-label="Filter purchasing decisions">{categories.map(label => <button key={label} aria-pressed={filter === label} disabled={busy} onClick={() => setFilter(label)}>{label} ({label === 'All' ? rows.length : rows.filter(row => decision(row) === label).length})</button>)}</div>
        <p className={styles.muted}>Filters, counts and risk ordering apply to this page / generation. Saved runs may contain the same product; check the snapshot date and review status before acting.</p>
        {rows.some(row => !row.calculation.calculationVersion) && <div className={styles.warning}>Older saved calculations lack the new demand outlook, coverage and reliability fields. Generate a fresh run and recommendations; historical snapshots are preserved.</div>}
        <div className={styles.scroll}><table><thead><tr>{['Product', 'Current stock (snapshot)', 'Expected demand: 7 / 14 / 30 days', 'Days of stock coverage', 'Supplier lead time', 'Recommended purchase quantity', 'Supplier', 'Reason for recommendation', 'Data reliability', 'Decision / priority', 'Review status', 'Actions'].map(title => <th key={title}>{title}</th>)}</tr></thead>
            <tbody>{visible.map(row => {
                const c = row.calculation, reliability = c.reliability;
                return <tr key={row._id}><td>{c.productName}<small>…{c.productId.slice(-6)} · {new Date(row.stockObservedAt).toLocaleString('en-IN')}</small></td>
                    <td>{quantity(c.currentStock)}</td>
                    <td>{[7, 14, 30].map(horizon => <div key={horizon}>{horizon}d: {quantity(c.demandOutlook?.find(item => item.horizon === horizon)?.totalDemand)}</div>)}<small>Purchase target: {quantity(c.forecast?.totalDemand)} over {c.forecast?.horizon ?? '—'} days; safety {quantity(c.safetyStock)}</small></td>
                    <td title={c.stockCoverage?.explanation}>{coverageLabel(row)}{c.stockCoverage?.firstShortageDay != null && <small>First shortage: day {c.stockCoverage.firstShortageDay}</small>}</td>
                    <td>{c.leadTimeDays == null ? 'Needs policy' : `${c.leadTimeDays} days`}</td>
                    <td><strong>{!c.calculationVersion ? 'Regenerate older calculation' : quantity(c.suggestedOrderQuantity)}</strong>{c.moq != null && <small>MOQ {quantity(c.moq)} · pack {quantity(c.packSize)}</small>}</td>
                    <td>{c.supplier?.name || 'Needs supplier policy'}</td>
                    <td className={styles.reason}>{c.explanation}</td>
                    <td title={reliability?.explanation}>{reliability?.status.replaceAll('_', ' ') || 'Evaluation unavailable — older snapshot'}{reliability && <small>{reliability.observations} training dates · {reliability.evaluationWindows} rolling windows · {reliability.evaluationSamples} evaluated predictions<br />MAE: {quantity(reliability.mae)} units/day{reliability.flags.length > 0 && <><br />{reliability.flags.join(' · ')}</>}</small>}</td>
                    <td><span className={c.priority === 'Critical' ? styles.critical : styles.badge}>{decision(row)}</span><small>{c.priority || 'Calculation blocked'}</small></td>
                    <td>{row.status}</td><td><button disabled={busy} onClick={() => onDetails(row)}>Details / review</button></td></tr>;
            })}</tbody></table></div>
        {!visible.length && <p>{rows.length ? 'No records in this category on the current page.' : 'Select owned products below, configure supplier policies, then analyze and recommend purchases. Missing history is never treated as zero demand.'}</p>}
    </section>;
}
