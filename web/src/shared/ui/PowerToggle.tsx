import { classnames } from "./controls";
import styles from "./PowerToggle.module.scss";

interface PowerToggleProps {
  on: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}

export function PowerToggle({ on, disabled = false, label, onChange }: PowerToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={classnames(styles.toggle, on && styles.on)}
      onClick={onChange}
    >
      <span className={styles.knob} aria-hidden="true" />
    </button>
  );
}
