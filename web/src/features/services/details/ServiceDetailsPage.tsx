import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { FieldSpec } from "@server/types";
import { Actions, EmptyState } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Card } from "@shared/ui/Card";
import { classnames } from "@shared/ui/controls";
import { Facts, type Fact } from "@shared/ui/Facts";
import { Message } from "@shared/ui/Message";
import { PowerToggle } from "@shared/ui/PowerToggle";
import { StatusPill } from "@shared/ui/Status";
import { LogViewer } from "@shared/ui/LogViewer";
import { PasswordInput } from "@shared/ui/TextInput";
import { ArrowLeftIcon, CheckIcon, CopyIcon, EditIcon } from "@shared/ui/icons";
import { useCopyFlash } from "@shared/hooks/useCopyFlash";
import { useLogFeed } from "@shared/hooks/useLogFeed";
import { formatUptime } from "@shared/lib/format";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { fetchLog } from "../api";
import { FieldControl, initialFieldValue } from "../components/FieldControl";
import { STATUS_TONE, TRANSITIONAL } from "../status";
import styles from "./ServiceDetailsPage.module.scss";

const LOG_BYTES = 65_536;

function LinkCopy({ url }: { url: string }) {
  const copy = useCopyFlash();
  return (
    <Button
      variant="icon"
      size="md"
      active={copy.copied}
      glyph={copy.copied ? <CheckIcon /> : <CopyIcon />}
      onClick={() => void copy.copy(url)}
      aria-label={copy.copied ? "link copied" : "copy service link"}
      title={copy.copied ? "link copied" : "copy service link"}
    />
  );
}

/** One secret field, editable here and nowhere else. Saving writes the database directly. */
function SecretEditor({
  field,
  stored,
  canControl,
  onSave,
}: {
  field: FieldSpec;
  stored: string;
  canControl: boolean;
  onSave: (value: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(stored);
  const [dirty, setDirty] = useState(false);
  const copy = useCopyFlash();

  /* The server's remembered value lands after the first render and replaces an input nobody
     has touched yet. */
  useEffect(() => {
    if (!dirty) {
      setValue(stored);
    }
  }, [stored, dirty]);

  const save = (next: string): void => {
    void onSave(next).then((ok) => setDirty(ok ? false : true));
  };

  return (
    <div className={styles.secretZone}>
      <PasswordInput
        className={styles.fieldControl}
        size="md"
        label={`${field.label}${field.env === null ? "" : ` · ${field.env}`}`}
        hint={stored.length === 0 ? "not set" : "stored on the server"}
        disabled={!canControl}
        value={value}
        autoComplete="off"
        onChange={(event) => {
          setValue(event.target.value);
          setDirty(true);
        }}
      />
      <div className={styles.secretActions}>
        <Button
          variant="icon"
          size="md"
          disabled={stored.length === 0}
          active={copy.copied}
          glyph={copy.copied ? <CheckIcon /> : <CopyIcon />}
          onClick={() => void copy.copy(stored)}
          aria-label={copy.copied ? "secret copied" : `copy ${field.label}`}
          title={copy.copied ? "secret copied" : `copy ${field.label}`}
        />
        {canControl ? (
          <>
            <Button size="sm" disabled={!dirty} onClick={() => save(value)} title="save without starting">
              save
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={stored.length === 0 && !dirty}
              onClick={() => save("")}
              title="forget the stored key"
            >
              clear
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Everything a card only summarizes, plus the logs that always stay open here. */
export function ServiceDetailsPage() {
  const rc = useRemoteControlContext();
  const navigate = useNavigate();
  const serviceId = useParams<{ serviceId: string }>().serviceId ?? "";
  const service = rc.services.find((entry) => entry.id === serviceId) ?? null;

  const log = useLogFeed({
    fetch: () => fetchLog(serviceId, LOG_BYTES),
    id: serviceId,
    logPath: service?.logPath ?? "",
  });

  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (service === null) {
      return;
    }
    setDraft((previous) => {
      const next = { ...previous };
      for (const field of service.fields) {
        if (field.kind !== "secret" && next[field.key] === undefined) {
          next[field.key] = service.values[field.key] ?? initialFieldValue(field);
        }
      }
      return next;
    });
  }, [service]);

  if (service === null) {
    return (
      <PageGrid single>
        <PageColumn title="Service">
          <EmptyState>
            No service named <code>{serviceId}</code>. It may have been removed from the services file.
          </EmptyState>
          <Actions>
            <Button glyph={<ArrowLeftIcon />} onClick={() => navigate("/")}>
              back to dashboard
            </Button>
          </Actions>
        </PageColumn>
      </PageGrid>
    );
  }

  const tone = STATUS_TONE[service.status];
  const transitional = TRANSITIONAL.has(service.status);
  const running = service.status !== "stopped";
  const canControl = rc.can("services:control");

  const startValues = (): Record<string, string> => {
    const values: Record<string, string> = {};
    for (const field of service.fields) {
      if (field.kind !== "secret") {
        values[field.key] = draft[field.key] ?? initialFieldValue(field);
      }
    }
    return values;
  };

  const health = service.health;
  const facts: Fact[] = [
    { label: "unit", value: <code>{service.unit}</code> },
    { label: "managed by", value: service.managedBy ?? "—" },
    { label: "pid", value: service.pid === null ? "—" : String(service.pid) },
    { label: "uptime", value: formatUptime(service.uptimeSeconds) },
    { label: "last exit", value: service.lastExitCode === null ? "—" : String(service.lastExitCode) },
    {
      label: "health",
      value: health === null ? "—" : health.ok ? "ok" : (health.error ?? `http ${health.statusCode ?? "—"}`),
    },
  ];

  return (
    <PageGrid single>
      <PageColumn
        title={service.name}
        counters={
          <>
            <Button size="sm" glyph={<ArrowLeftIcon />} onClick={() => navigate("/")}>
              dashboard
            </Button>
            {canControl && service.editable ? (
              <Button
                size="sm"
                variant="secondary"
                glyph={<EditIcon />}
                disabled={running || transitional}
                onClick={() => navigate(`/services/${encodeURIComponent(service.id)}/edit`)}
                title={running ? "stop the service before editing it" : "edit this service"}
              >
                edit
              </Button>
            ) : null}
          </>
        }
      >
        <Card accent={tone ?? undefined}>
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
              <code className={styles.key}>{service.id}</code>
            </div>
            <div className={styles.state}>
              <StatusPill tone={tone ?? undefined}>{service.status}</StatusPill>
              <PowerToggle
                on={running}
                disabled={!canControl || transitional}
                label={running ? `stop ${service.name}` : `start ${service.name}`}
                onChange={() => void (running ? rc.stop(service.id) : rc.start(service.id, startValues()))}
              />
            </div>
          </header>

          {service.description.length > 0 ? <p className={styles.description}>{service.description}</p> : null}

          {service.link !== null ? (
            <div className={styles.link}>
              <a className={styles.linkUrl} href={service.link} target="_blank" rel="noreferrer noopener" title="open in a new tab">
                {service.link}
              </a>
              <LinkCopy url={service.link} />
            </div>
          ) : null}

          {service.lastError !== null ? <Message tone="danger">{service.lastError}</Message> : null}

          <Facts items={facts} />
        </Card>

        <Card>
          <h3 className={styles.section}>Start options</h3>
          {service.fields.length === 0 ? <p className={styles.emptySection}>This service declares no start options.</p> : null}
          {service.fields.map((field) => {
            if (field.kind === "secret") {
              return (
                <SecretEditor
                  key={field.key}
                  field={field}
                  stored={(rc.storedSecrets[service.id] ?? {})[field.key] ?? ""}
                  canControl={canControl}
                  onSave={(value) => rc.setSecret(service.id, field.key, value)}
                />
              );
            }
            return (
              <FieldControl
                key={field.key}
                field={field}
                value={draft[field.key] ?? initialFieldValue(field)}
                disabled={!canControl || transitional}
                onChange={(next) => setDraft((previous) => ({ ...previous, [field.key]: next }))}
              />
            );
          })}
          <p className={styles.hint}>
            Start options take effect on the next start. The api key is saved to the server immediately; a running
            service keeps the key it was started with.
          </p>
        </Card>

        <Card>
          <h3 className={styles.section}>Log</h3>
          {rc.can("services:logs") ? (
            <LogViewer log={log.log} fallbackPath={service.logPath} truncateBytes={LOG_BYTES} />
          ) : (
            <Message>Your role may not read service logs.</Message>
          )}
        </Card>
      </PageColumn>
    </PageGrid>
  );
}
