import { classnames, type ClassMap, type Tone } from "@shared/ui/controls";
import styles from "./CoreTiles.module.scss";

const TONE_CLASS: ClassMap<Tone> = {
  ok: styles.ok,
  warn: styles.warn,
  danger: styles.danger,
  external: styles.external,
  primary: styles.primary,
  accent: styles.accent,
};

function toneFor(value: number): Tone {
  if (value >= 90) return "danger";
  if (value >= 60) return "warn";
  return "ok";
}

/** Square core tiles never pack tighter than this many columns. */
const MAX_COLUMNS = 8;

export function CoreTiles({ values }: { values: number[] }) {
  const columns = Math.min(MAX_COLUMNS, Math.max(1, values.length));

  return (
    <div
      className={styles.tiles}
      role="img"
      aria-label="per-core utilisation"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 44px))` }}
    >
      {values.map((value, index) => (
        <div
          className={classnames(styles.tile, TONE_CLASS[toneFor(value)])}
          key={index}
          title={`core ${index} · ${value.toFixed(1)}%`}
        />
      ))}
    </div>
  );
}