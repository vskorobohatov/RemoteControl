import { useEffect, useRef, type ReactNode } from "react";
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
 * Pages place it above the page grid so it spans the full width; it pins just under the
 * app topbar. Its own height goes out as --editor-header-h so sticky siblings (the
 * service builder's preview panel) can pin below it.
 */
export function EditorHeader({ backLabel, onBack, title, actions }: EditorHeaderProps) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const header = ref.current;
    if (header === null) {
      return;
    }
    const publish = (): void => {
      document.documentElement.style.setProperty("--editor-header-h", `${header.offsetHeight}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--editor-header-h");
    };
  }, []);

  return (
    <header ref={ref} className={styles.header}>
      <Button glyph={<ArrowLeftIcon />} onClick={onBack}>
        {backLabel}
      </Button>
      {title !== undefined ? <h2 className={styles.title}>{title}</h2> : null}
      {actions !== undefined ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}