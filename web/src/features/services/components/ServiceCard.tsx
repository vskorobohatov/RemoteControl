import type { FieldSpec, ServiceState } from "@server/types";
import { Actions } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Card } from "@shared/ui/Card";
import { classnames } from "@shared/ui/controls";
import { Message } from "@shared/ui/Message";
import { PowerToggle } from "@shared/ui/PowerToggle";
import { StatusPill } from "@shared/ui/Status";
import { CheckIcon, CopyIcon } from "@shared/ui/icons";
import { useCopyFlash } from "@shared/hooks/useCopyFlash";
import { STATUS_TONE, TRANSITIONAL } from "../status";
import styles from "./ServiceCard.module.scss";

/** A non-secret value on the card: its label, the text in a selectable box, the button beside it. */
function ValueCopy({ label, value }: { label: string; value: string }) {
  const copy = useCopyFlash();
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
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
    </div>
  );
}

/** A secret stays unreadable on the card: its label, dots instead of the value, the copy button once stored. */
function SecretCopy({ field, value }: { field: FieldSpec; value: string }) {
  const copy = useCopyFlash();
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{field.label}</span>
      <div className={styles.valueZone}>
        <code className={classnames(styles.valueText, styles.masked)} aria-label={`${field.label} is hidden`}>
          {"•".repeat(12)}
        </code>
        <Button
          variant="icon"
          size="md"
          disabled={value.length === 0}
          active={copy.copied}
          glyph={copy.copied ? <CheckIcon /> : <CopyIcon />}
          onClick={() => void copy.copy(value)}
          aria-label={value.length > 0 ? `copy ${field.label}` : `${field.label} is not set`}
          title={value.length > 0 ? `copy ${field.label}` : "set it on the service page"}
        />
      </div>
    </div>
  );
}

interface ServiceCardProps {
  service: ServiceState;
  /** The secrets of this service the server remembers, by field key. Empty for roles that may not start. */
  storedSecrets: Record<string, string>;
  canControl: boolean;
  animate?: boolean;
  onToggle: (id: string) => Promise<void>;
  onDetails: (id: string) => void;
}

/** The card is a summary: what runs, what it runs with, and the way to its page. */
export function ServiceCard({ service, storedSecrets, canControl, animate, onToggle, onDetails }: ServiceCardProps) {
  const tone = STATUS_TONE[service.status];
  const transitional = TRANSITIONAL.has(service.status);
  const running = service.status !== "stopped";
  const linkUrl = service.link;
  const linkCopy = useCopyFlash();

  return (
    <Card accent={tone ?? undefined} animate={animate} className={styles.stack}>
      <div className={styles.content}>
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
          <div className={styles.state}>
            <StatusPill tone={tone ?? undefined}>{service.status}</StatusPill>
            <PowerToggle
              on={running}
              disabled={!canControl || transitional}
              label={running ? `stop ${service.name}` : `start ${service.name}`}
              onChange={() => void onToggle(service.id)}
            />
          </div>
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
          if (field.kind === "secret") {
            return <SecretCopy key={field.key} field={field} value={storedSecrets[field.key] ?? ""} />;
          }
          const shown = service.values[field.key] ?? field.default;
          return shown === null ? null : <ValueCopy key={field.key} label={field.label} value={shown} />;
        })}
      </div>

      <Actions>
        <Button variant="secondary" onClick={() => onDetails(service.id)}>
          details
        </Button>
      </Actions>
    </Card>
  );
}
