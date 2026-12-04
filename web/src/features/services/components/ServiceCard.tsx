import { useEffect, useState } from "react";
import type { FieldSpec, ServiceState } from "@server/types";
import { Actions } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Card } from "@shared/ui/Card";
import { classnames } from "@shared/ui/controls";
import { LogViewer } from "@shared/ui/LogViewer";
import { Message } from "@shared/ui/Message";
import { StatusPill } from "@shared/ui/Status";
import { CheckIcon, CopyIcon, EditIcon } from "@shared/ui/icons";
import { useCopyFlash } from "@shared/hooks/useCopyFlash";
import { useLogFeed } from "@shared/hooks/useLogFeed";
import { fetchLog } from "../api";
import { STATUS_TONE, TRANSITIONAL } from "../status";
import { FieldControl, initialFieldValue } from "./FieldControl";
import styles from "./ServiceCard.module.scss";

const LOG_BYTES = 65_536;

/** Stored secrets arrive keyed by service and field so each secret input prefills itself. */
export type StoredSecrets = Record<string, Record<string, string>>;

function draftOf(fields: readonly FieldSpec[], stored: Record<string, string>): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const field of fields) {
    draft[field.key] = (field.kind === "secret" ? stored[field.key] : undefined) ?? initialFieldValue(field);
  }
  return draft;
}

/** The copy affordance of a non-secret value: the text in a selectable box, the button beside it. */
function ValueCopy({ label, value }: { label: string; value: string }) {
  const copy = useCopyFlash();
  return (
    <div className={styles.valueZone}>
      <code className={styles.valueText}>{value}</code>
      <Button
        variant="icon"
        size="md"
        active={copy.copied}
        glyph={copy.copied ? <CheckIcon /> : <CopyIcon />}
        onClick={() => void copy.copy(value)}
        aria-label={copy.copied ? "value copied" : `copy ${label}`}
        title={copy.copied ? "value copied" : `copy ${label}`}
      />
    </div>
  );
}

/** The masked input keeps the secret; only its copy button sits beside it. */
function SecretCopyButton({ field, value }: { field: FieldSpec; value: string }) {
  const copy = useCopyFlash();
  return (
    <Button
      variant="icon"
      size="md"
      disabled={value.length === 0}
      active={copy.copied}
      glyph={copy.copied ? <CheckIcon /> : <CopyIcon />}
      onClick={() => void copy.copy(value)}
      aria-label={copy.copied ? "secret copied" : `copy ${field.label}`}
      title={copy.copied ? "secret copied" : `copy ${field.label}`}
    />
  );
}

interface ServiceCardProps {
  service: ServiceState;
  storedSecrets: Record<string, string>;
  canControl: boolean;
  canViewLogs: boolean;
  animate?: boolean;
  onStart: (id: string, values: Record<string, string>) => Promise<void>;
  onStop: (id: string) => Promise<void>;
  onEdit?: (id: string) => void;
}

export function ServiceCard({ service, storedSecrets, canControl, canViewLogs, animate, onStart, onStop, onEdit }: ServiceCardProps) {
  const log = useLogFeed({
    fetch: () => fetchLog(service.id, LOG_BYTES),
    id: service.id,
    logPath: service.logPath,
  });
  const linkCopy = useCopyFlash();

  const tone = STATUS_TONE[service.status];
  const transitional = TRANSITIONAL.has(service.status);
  const running = service.status !== "stopped";
  const startDisabled = transitional || service.status === "ready" || service.status === "running";
  const linkUrl = service.link;
  const [draft, setDraft] = useState<Record<string, string>>(() => draftOf(service.fields, storedSecrets));
  const setValue = (key: string, value: string): void => setDraft((previous) => ({ ...previous, [key]: value }));

  /* Stored secrets land after the first render; a secret field nobody has typed into
     still takes them. A field the operator cleared stays cleared. */
  useEffect(() => {
    setDraft((previous) => {
      const next = { ...previous };
      for (const field of service.fields) {
        const stored = field.kind === "secret" ? storedSecrets[field.key] : undefined;
        if (stored !== undefined && next[field.key] === initialFieldValue(field)) {
          next[field.key] = stored;
        }
      }
      const unchanged = Object.keys(next).every((key) => next[key] === previous[key]);
      return unchanged ? previous : next;
    });
  }, [service.fields, storedSecrets]);

  return (
    <Card accent={tone ?? undefined} animate={animate}>
      <header className={styles.head}>
        <div className={styles.identity}>
          <span
            className={classnames(
              styles.dot,
              tone !== null && styles[`dot-${tone}`],
              transitional && styles.dotBlink,
            )}
            aria-hidden="true"
          />
          <h3 className={styles.name}>{service.name}</h3>
          <code className={styles.key}>{service.id}</code>
        </div>
        <StatusPill tone={tone ?? undefined} className={styles.pill}>
          {service.status}
        </StatusPill>
      </header>

      {service.description.length > 0 ? <p className={styles.description}>{service.description}</p> : null}

      {linkUrl !== null ? (
        <div className={styles.link}>
          <a
            className={styles.linkUrl}
            href={linkUrl}
            target="_blank"
            rel="noreferrer noopener"
            title="open in a new tab"
          >
            {linkUrl}
          </a>
          <Button
            variant="icon"
            size="md"
            active={linkCopy.copied}
            glyph={linkCopy.copied ? <CheckIcon /> : <CopyIcon />}
            onClick={() => void linkCopy.copy(linkUrl)}
            aria-label={linkCopy.copied ? "link copied" : "copy service link"}
            title={linkCopy.copied ? "link copied" : "copy service link"}
          />
        </div>
      ) : null}

      {service.lastError !== null ? <Message tone="danger">{service.lastError}</Message> : null}

      {service.fields.map((field) => {
        const value = draft[field.key] ?? "";
        if (field.kind === "secret") {
          return (
            <div key={field.key} className={styles.fieldZone}>
              <FieldControl field={field} value={value} disabled={startDisabled} onChange={(next) => setValue(field.key, next)} />
              <SecretCopyButton field={field} value={value} />
            </div>
          );
        }

        const shown = service.values[field.key] ?? null;
        return (
          <div key={field.key}>
            {shown !== null && field.kind === "select" ? <ValueCopy label={field.label} value={shown} /> : null}
            <FieldControl field={field} value={value} disabled={startDisabled} onChange={(next) => setValue(field.key, next)} />
          </div>
        );
      })}

      <Actions>
        {canControl ? (
          <>
            <Button variant="success" disabled={startDisabled} onClick={() => void onStart(service.id, draft)}>
              Start
            </Button>
            <Button variant="danger" disabled={transitional || !running} onClick={() => void onStop(service.id)}>
              Stop
            </Button>
          </>
        ) : null}
        {canViewLogs ? (
          <>
            <Button variant="secondary" onClick={log.toggle}>
              {log.open ? "hide log" : "view log"}
            </Button>
          </>
        ) : null}
        {onEdit !== undefined && service.editable ? (
          <Button
            variant="secondary"
            disabled={running || transitional}
            glyph={<EditIcon />}
            onClick={() => onEdit(service.id)}
            title={running ? "stop the service before editing it" : "edit this service"}
          >
            edit
          </Button>
        ) : null}
      </Actions>

      {log.open ? <LogViewer log={log.log} fallbackPath={service.logPath} truncateBytes={LOG_BYTES} /> : null}
    </Card>
  );
}
