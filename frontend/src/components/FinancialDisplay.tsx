import type { ComponentType, ReactNode } from "react";
import directory from "@/components/directory.module.css";
import styles from "./financial.module.css";

export function MetricCard({ label, value, icon: Icon, featured }: {
  label: string;
  value: ReactNode;
  icon: ComponentType<{ size: number; "aria-hidden": true }>;
  featured?: boolean;
}) {
  return (
    <article className={featured ? `ib-kpi ${styles.featured}` : "ib-kpi"}>
      <div className="ib-kpi-top">
        <span className="ib-kpi-icon"><Icon size={16} aria-hidden /></span>
      </div>
      <div className="ib-kpi-label">{label}</div>
      <div className="ib-kpi-value ib-num">{value}</div>
    </article>
  );
}

export function FinanceCell({ label, children, numeric, className }: {
  label?: string;
  children: ReactNode;
  numeric?: boolean;
  className?: string;
}) {
  return (
    <td role="cell" className={[numeric && directory.number, className].filter(Boolean).join(" ")}>
      {label && <span className={directory.mobileLabel} aria-hidden="true">{label}</span>}
      {children}
    </td>
  );
}

export function PaymentBadge({ status }: { status?: string }) {
  const tone = status === "PAID" || status === "SETTLED" ? styles.good
    : status === "PARTIAL" ? styles.warn
      : status === "PENDING" || status === "CANCELLED" ? styles.bad : "";

  return <span className={`${styles.badge} ${tone}`}>{status || "—"}</span>;
}
