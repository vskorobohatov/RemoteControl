import type { ReactNode } from "react";
import { ArrowLeftIcon } from "./icons";
import styles from "./EditorHeader.module.scss";
import { Button } from "./Button";

interface EditorHeaderProps {
  /** Where the back button leads; the label names the destination. */
  backLabel: string;
  onBack: () => void;
  /** What is being created or edited; sits between the back button and the actions. */
  title?: string;
  /** Page actions at the far end of the header, e.g. the green save button. */
  actions?: ReactNode;
}

/**
 * The sticky header of a details/edit form: back at the left, actions at the right.
 * It pins just under the app topbar, whose height AppShell publishes as --app-topbar-h.
 */
export function EditorHeader({ backLabel, onBack, title, actions }: EditorHeaderProps) {
  return (
    <header className={styles.header}>
      <Button glyph={<ArrowLeftIcon />} onClick={onBack}>
        {backLabel}
      </Button>
      {title !== undefined ? <h2 className={styles.title}>{title}</h2> : null}
      {actions !== undefined ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}