import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "./Button";
import { classnames } from "./controls";
import { MoreIcon } from "./icons";
import styles from "./Menu.module.scss";

export interface MenuAction {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  tone?: "danger";
  title?: string;
  /** If true, the menu stays open after this action is selected (for two-step confirmations). */
  keepOpen?: boolean;
}

interface MenuProps {
  label: string;
  actions: MenuAction[];
  className?: string;
}

export function Menu({ label, actions, className }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (root.current !== null && !root.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const focusItem = (index: number) => {
    items.current[index]?.focus();
  };

  const moveFocus = (from: number, step: number) => {
    for (let offset = 1; offset <= actions.length; offset += 1) {
      const next = (from + step * offset + actions.length * actions.length) % actions.length;
      if (!actions[next]?.disabled) {
        focusItem(next);
        return;
      }
    }
  };

  const focusFirst = () => {
    const first = actions.findIndex((action) => !action.disabled);
    if (first >= 0) {
      focusItem(first);
    }
  };

  const focusLast = () => {
    for (let index = actions.length - 1; index >= 0; index -= 1) {
      if (!actions[index]?.disabled) {
        focusItem(index);
        return;
      }
    }
  };

  const closeAndRefocus = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(true);
      focusFirst();
    }
  };

  const onItemKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeAndRefocus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(index, 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusFirst();
    } else if (event.key === "End") {
      event.preventDefault();
      focusLast();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={root} className={classnames(styles.menu, open && styles.open, className)}>
      <Button
        ref={trigger}
        variant="icon"
        size="sm"
        className={styles.trigger}
        glyph={<MoreIcon />}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onTriggerKeyDown}
      />
      {open ? (
        <div className={styles.panel} role="menu" aria-label={label}>
          {actions.map((action, index) => (
            <button
              key={action.label}
              ref={(element) => {
                items.current[index] = element;
              }}
              type="button"
              role="menuitem"
              className={classnames(styles.item, action.tone === "danger" && styles.danger)}
              disabled={action.disabled}
              title={action.title}
              tabIndex={-1}
              onClick={() => {
                if (!action.keepOpen) {
                  setOpen(false);
                }
                action.onSelect();
              }}
              onKeyDown={onItemKeyDown(index)}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
