import type { ReactNode } from "react";
import { classnames } from "./controls";
import styles from "./Facts.module.scss";

export interface Fact {
  label: string;
  value: ReactNode;
}

interface FactsProps {
  items: readonly Fact[];
  className?: string;
}

export function Facts({ items, className }: FactsProps) {
  return (
    <dl className={classnames(styles.facts, className)}>
      {items.map((item) => (
        <div key={item.label} className={styles.item}>
          <dt className={styles.label}>{item.label}</dt>
          <dd className={styles.value}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
