import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LogPage } from "@server/types";
import { Button } from "./Button";
import { classnames } from "./controls";
import { CollapseIcon, ExpandIcon } from "./icons";
import { useScrollToEnd } from "../hooks/useScrollToEnd";
import styles from "./LogViewer.module.scss";

interface LogViewerProps {
  log: LogPage | null;
  fallbackPath: string;
  truncateBytes?: number;
}

export function LogViewer({ log, fallbackPath, truncateBytes }: LogViewerProps) {
  const body = useRef<HTMLPreElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const scrollMemory = useRef<number | null>(null);
  const error = log?.error ?? null;
  const lines = log?.lines ?? [];
  const jumpToEnd = useScrollToEnd(body, log !== null, log, expanded);

  useEffect(() => {
    const element = dialog.current;
    if (element !== null && !element.open) {
      element.showModal();
    }
  }, [expanded]);

  useLayoutEffect(() => {
    const element = body.current;
    if (element !== null && scrollMemory.current !== null) {
      element.scrollTop = scrollMemory.current;
      scrollMemory.current = null;
    }
  }, [expanded]);

  const toggleExpanded = () => {
    if (body.current !== null) {
      scrollMemory.current = body.current.scrollTop;
    }
    setExpanded((value) => !value);
  };

  const text = log === null ? "loading…" : lines.join("\n") || (error !== null ? error : "no output yet");

  const content = (
    <div className={classnames(styles.log, expanded && styles.expanded)}>
      <div className={styles.path}>
        <span className={styles.pathText}>{log?.logPath ?? fallbackPath}</span>
        <div className={styles.controls}>
          <Button variant="secondary" size="sm" className={styles.jump} onClick={jumpToEnd} disabled={log === null}>
            jump to end
          </Button>
          <Button
            variant="icon"
            size="sm"
            glyph={expanded ? <CollapseIcon /> : <ExpandIcon />}
            onClick={toggleExpanded}
            aria-label={expanded ? "exit fullscreen" : "show log fullscreen"}
            title={expanded ? "exit fullscreen" : "show log fullscreen"}
          />
        </div>
      </div>
      <pre className={styles.body} ref={body}>
        {text}
      </pre>
      {error !== null && lines.length > 0 ? (
        <div className={classnames(styles.note, styles.noteError)}>{error}</div>
      ) : null}
      {truncateBytes !== undefined && log?.truncated ? (
        <div className={styles.note}>truncated to the last {truncateBytes} bytes</div>
      ) : null}
    </div>
  );

  if (!expanded) {
    return content;
  }

  /* The same modal recipe as ./Modal: a native dialog whose Escape and backdrop close it. */
  return (
    <dialog
      ref={dialog}
      className={styles.overlay}
      aria-label="log fullscreen"
      onClose={() => setExpanded(false)}
      onClick={(event) => {
        if (event.target === dialog.current) {
          toggleExpanded();
        }
      }}
    >
      {content}
    </dialog>
  );
}
