import { classnames } from "./controls";
import styles from "./PowerToggle.module.scss";

interface PowerToggleProps {
  /** True when the service is not stopped, i.e. the switch is at "on". */
  on: boolean;
  /** A transitional status or a role that may not control the service. */
  disabled?: boolean;
  /** Read by assistive technology as the action the switch performs. */
  label: string;
  onChange: () => void;
}

/** The one control that starts and stops a service: on/off instead of two buttons. */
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
