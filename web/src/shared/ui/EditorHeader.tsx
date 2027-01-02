import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeftIcon } from "./icons";
import styles from "./EditorHeader.module.scss";
import { Button } from "./Button";

interface EditorHeaderProps {
  backLabel: string;
  onBack: () => void;
  title?: string;
  actions?: ReactNode;
}

/** Sticky back/actions bar for details/edit pages; pins under the app topbar and publishes
 *  its height as --editor-header-h so sticky siblings can pin below it. */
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