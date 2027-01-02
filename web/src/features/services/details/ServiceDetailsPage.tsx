import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { FieldSpec } from "@server/types";
import { Actions, EmptyState } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Card } from "@shared/ui/Card";
import { classnames } from "@shared/ui/controls";
import { EditorHeader } from "@shared/ui/EditorHeader";
import { Facts, type Fact } from "@shared/ui/Facts";
import { Message } from "@shared/ui/Message";
import { PowerToggle } from "@shared/ui/PowerToggle";
import { StatusPill } from "@shared/ui/Status";
import { LogViewer } from "@shared/ui/LogViewer";
import { PasswordInput } from "@shared/ui/TextInput";
import { ArrowLeftIcon, CheckIcon, CopyIcon, DownloadIcon, EditIcon } from "@shared/ui/icons";
import { useCopyFlash } from "@shared/hooks/useCopyFlash";
import { useLogFeed } from "@shared/hooks/useLogFeed";
import { formatUptime } from "@shared/lib/format";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { exportDefinition } from "../builder/api";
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

/** One secret field, editable here and nowhere else. The card's save button writes it. */
function SecretEditor({
  field,
  value,
  stored,
  editable,
  onChange,
}: {
  field: FieldSpec;
  value: string;
  stored: string;
  editable: boolean;
  onChange: (value: string) => void;
}) {
  const copy = useCopyFlash();
  return (
    <div className={styles.secretZone}>
      <div className={styles.fieldControl}>
        <PasswordInput
          size="md"
          label={`${field.label}${field.env === null ? "" : ` · ${field.env}`}`}
          hint={stored.length === 0 ? "not set" : "stored on the server"}
          disabled={!editable}
          value={value}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <Button
        variant="icon"
        size="md"
        className={styles.secretCopy}
        disabled={stored.length === 0}
        active={copy.copied}
        glyph={copy.copied ? <CheckIcon /> : <CopyIcon />}
        onClick={() => void copy.copy(stored)}
        aria-label={copy.copied ? "secret copied" : `copy ${field.label}`}
        title={copy.copied ? "secret copied" : `copy ${field.label}`}
      />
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
    autoOpen: true,
  });

  const [draft, setDraft] = useState<Record<string, string>>({});
  const [secretDraft, setSecretDraft] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  /* The button keeps its check until the next attempt or an error, so no timer has to be cleaned up. */
  const [exported, setExported] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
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
    setSecretDraft((previous) => {
      const next = { ...previous };
      for (const field of service.fields) {
        if (field.kind === "secret" && next[field.key] === undefined) {
          next[field.key] = (rc.storedSecrets[service.id] ?? {})[field.key] ?? "";
        }
      }
      return next;
    });
  }, [service, rc.storedSecrets]);

  if (service === null) {
    return (
      <PageGrid single>
        <PageColumn title="Service">
          {rc.stale ? (
            <EmptyState>No service is known while the host is unreachable.</EmptyState>
          ) : (
            <EmptyState>
              No service named <code>{serviceId}</code>. It may have been removed from the services file.
            </EmptyState>
          )}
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

  /* The definition leaves as a file named after the service; the object URL is revoked at once. */
  const exportConfigFile = async (): Promise<void> => {
    setExporting(true);
    setExportError(null);
    try {
      const { yaml } = await exportDefinition(service.id);
      const url = URL.createObjectURL(new Blob([yaml], { type: "text/yaml;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${service.id}.yaml`;
      anchor.click();
      URL.revokeObjectURL(url);
      setExported(true);
    } catch (error: unknown) {
      setExported(false);
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  };

  const startValues = (): Record<string, string> => {
    const values: Record<string, string> = {};
    for (const field of service.fields) {
      if (field.kind !== "secret") {
        values[field.key] = draft[field.key] ?? initialFieldValue(field);
      }
    }
    return values;
  };

  /* Editable only while fully stopped, exactly like the definition's edit button. */
  const fieldsEditable = canControl && service.status === "stopped";

  const storedSecretsOfService = rc.storedSecrets[service.id] ?? {};
  const dirty = service.fields.some((field) => {
    if (field.kind === "secret") {
      return (secretDraft[field.key] ?? "") !== (storedSecretsOfService[field.key] ?? "");
    }
    const held = service.values[field.key] ?? field.default ?? initialFieldValue(field);
    return (draft[field.key] ?? "") !== held;
  });

  const saveOptions = async (): Promise<void> => {
    for (const field of service.fields) {
      if (field.kind === "secret") {
        const value = secretDraft[field.key] ?? "";
        if (value !== (storedSecretsOfService[field.key] ?? "")) {
          await rc.setSecret(service.id, field.key, value);
        }
      }
    }
    const nonSecret = Object.fromEntries(
      Object.entries(startValues()).filter(([key]) => service.fields.some((f) => f.key === key && f.kind !== "secret")),
    );
    if (Object.keys(nonSecret).length > 0) {
      await rc.setOptions(service.id, nonSecret);
    }
  };

  const health = service.health;
  const facts: Fact[] = [
    { label: "unit", value: <code>{service.unit}</code> },
    { label: "managed by", value: service.managedBy ?? "—" },
    { label: "pid", value: service.pid === null ? "—" : String(service.pid) },
    { label: "uptime", value: formatUptime(service.uptimeSeconds) },
    {
      label: "health",
      value: health === null ? "—" : health.ok ? "ok" : (health.error ?? `http ${health.statusCode ?? "—"}`),
    },
  ];

  return (
    <div>
      <EditorHeader
        backLabel="dashboard"
        onBack={() => navigate("/")}
        actions={
          <>
            {service.editable ? (
              <Button
                size="sm"
                variant="secondary"
                glyph={exported ? <CheckIcon /> : <DownloadIcon />}
                loading={exporting}
                active={exported}
                onClick={() => void exportConfigFile()}
                title={exported ? "exported again just now" : "download this service's definition as a YAML file"}
              >
                export
              </Button>
            ) : null}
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
      />
      <PageGrid single>
        <PageColumn>
          {exportError !== null ? <Message tone="danger">{exportError}</Message> : null}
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
                <h2 className={styles.name}>{service.name}</h2>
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
                    value={secretDraft[field.key] ?? ""}
                    stored={storedSecretsOfService[field.key] ?? ""}
                    editable={fieldsEditable}
                    onChange={(next) => setSecretDraft((previous) => ({ ...previous, [field.key]: next }))}
                  />
                );
              }
              return (
                <FieldControl
                  key={field.key}
                  field={field}
                  value={draft[field.key] ?? initialFieldValue(field)}
                  disabled={!fieldsEditable}
                  onChange={(next) => setDraft((previous) => ({ ...previous, [field.key]: next }))}
                />
              );
            })}
            <p className={styles.hint}>
              {running
                ? "Stop the service to change its start options. The saved values are what the next start uses."
                : "Saved without starting; these are the values the next start uses."}
            </p>
            <Actions direction="row" align="end">
              <Button
                size="sm"
                disabled={!fieldsEditable || !dirty}
                onClick={() => void saveOptions()}
                title={running ? "stop the service before changing its start options" : "save the changed options"}
              >
                save
              </Button>
            </Actions>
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
    </div>
  );
}
