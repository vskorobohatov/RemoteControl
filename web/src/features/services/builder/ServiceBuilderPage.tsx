import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Actions, EmptyState } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Card } from "@shared/ui/Card";
import { EditorHeader } from "@shared/ui/EditorHeader";
import { Message } from "@shared/ui/Message";
import { Panel, PanelHeader } from "@shared/ui/Panel";
import { Select } from "@shared/ui/Select";
import { TextInput } from "@shared/ui/TextInput";
import { PlusIcon, UploadIcon } from "@shared/ui/icons";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { fetchDefinition, importConfig, saveDefinition, validateDraftOnServer } from "./api";
import {
  FIELD_KINDS,
  STOP_SIGNALS,
  draftFromStored,
  draftIsValid,
  draftToBody,
  emptyDraft,
  emptyField,
  previewCommand,
  previewEnv,
  validateDraft,
  type DraftErrors,
  type DraftFieldKind,
  type ServiceDraft,
} from "./draft";
import { ArgsEditor, FieldEditor } from "./FieldEditor";
import styles from "./ServiceBuilderPage.module.scss";

interface ServiceBuilderPageProps {
  /** "create" opens an empty form; "edit" loads the stored definition of :serviceId. */
  mode: "create" | "edit";
}

export function ServiceBuilderPage({ mode }: ServiceBuilderPageProps) {
  const navigate = useNavigate();
  const params = useParams<{ serviceId: string }>();
  const rc = useRemoteControlContext();
  const editId = mode === "edit" ? (params.serviceId ?? "") : "";

  const [draft, setDraft] = useState<ServiceDraft>(emptyDraft);
  const [loading, setLoading] = useState(mode === "edit");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [newFieldKind, setNewFieldKind] = useState<DraftFieldKind>("select");
  /* Field errors stay hidden until the first failed submit; after that they follow every
     keystroke so the user can watch them disappear while fixing the form. */
  const [submitted, setSubmitted] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importedName, setImportedName] = useState<string | null>(null);
  /* Set when the imported id belongs to a service that already exists; saving would be refused. */
  const [importedIdTaken, setImportedIdTaken] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode !== "edit") {
      return;
    }
    let disposed = false;
    fetchDefinition(editId)
      .then((stored) => {
        if (!disposed) {
          setDraft(draftFromStored(stored));
          setLoading(false);
        }
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setLoadError(error instanceof Error ? error.message : String(error));
          setLoading(false);
        }
      });
    return () => {
      disposed = true;
    };
  }, [mode, editId]);

  const update = (patch: Partial<ServiceDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }));
    setDirty(true);
  };

  const errors = useMemo(() => validateDraft(draft), [draft]);
  const shown: DraftErrors = submitted ? errors : { fields: {} };

  const save = async (): Promise<void> => {
    if (saving) {
      return;
    }
    if (!draftIsValid(errors)) {
      setSubmitted(true);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      /* The boot schema decides, not the form's own checks: a message from this call is
         exactly why the server would refuse to start with this definition. */
      const body = draftToBody(draft);
      await validateDraftOnServer(body);
      await saveDefinition(draft.id.trim(), body);
      setDirty(false);
      navigate("/");
    } catch (error: unknown) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const leave = (): void => {
    if (!dirty || window.confirm("Discard the unsaved changes?")) {
      navigate("/");
    }
  };

  /* The file never touches the server as a file: its text goes through the import route, which
     answers with the validated definition, and the form simply takes it from there. */
  const importFile = async (file: File): Promise<void> => {
    setImporting(true);
    setImportError(null);
    setImportedName(null);
    setImportedIdTaken(false);
    try {
      const { service } = await importConfig(await file.text());
      setDraft(draftFromStored(service));
      setDirty(true);
      setSubmitted(false);
      setImportedName(service.name);
      setImportedIdTaken(rc.services.some((entry) => entry.id === service.id));
    } catch (error: unknown) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(false);
      /* Clearing the input lets the same file be picked again. */
      if (fileInput.current !== null) {
        fileInput.current.value = "";
      }
    }
  };

  if (rc.stale) {
    return (
      <PageGrid single>
        <PageColumn title="Service builder">
          <OfflineBlocked what="Service definitions" />
          <Actions align="start">
            <Button onClick={() => navigate("/")}>back to dashboard</Button>
          </Actions>
        </PageColumn>
      </PageGrid>
    );
  }

  if (loading) {
    return (
      <PageGrid single>
        <PageColumn title="Loading service...">
          <EmptyState>reading config/services.d/{editId}.yaml</EmptyState>
        </PageColumn>
      </PageGrid>
    );
  }

  if (loadError !== null) {
    return (
      <PageGrid single>
        <PageColumn title="Cannot edit this service">
          <Message tone="danger">{loadError}</Message>
          <Actions align="start">
            <Button onClick={() => navigate("/")}>back to services</Button>
          </Actions>
        </PageColumn>
      </PageGrid>
    );
  }

  return (
    <PageGrid>
      <PageColumn>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <EditorHeader
            backLabel="dashboard"
            onBack={leave}
            title={mode === "create" ? "Add service" : `Edit ${editId}`}
            actions={
              <Button type="submit" variant="success" size="lg" loading={saving}>
                {mode === "create" ? "create service" : "save changes"}
              </Button>
            }
          />
          {mode === "create" ? (
            <Card as="section" className={styles.section}>
              <div className={styles.importRow}>
                <div className={styles.importText}>
                  <h4 className={styles.sectionTitle}>Bring a definition from elsewhere</h4>
                  <p className={styles.hint}>
                    Import the YAML file an export produced and review it before creating. Secrets never travel in the
                    file; they are typed on the service card after the service exists.
                  </p>
                </div>
                <Button size="sm" glyph={<UploadIcon />} loading={importing} onClick={() => fileInput.current?.click()}>
                  import config
                </Button>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".yaml,.yml"
                  className={styles.fileInput}
                  aria-label="import a service definition file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file !== undefined) {
                      void importFile(file);
                    }
                  }}
                />
              </div>
              {importError !== null ? <Message tone="danger">{importError}</Message> : null}
              {importedName !== null
                ? importedIdTaken
                  ? (
                    <Message tone="warn">
                      imported &quot;{importedName}&quot;, but a service with this id already exists — change the id
                      before saving.
                    </Message>
                  ) : (
                    <Message tone="ok">imported &quot;{importedName}&quot; — review the form, then create the service.</Message>
                  )
                : null}
            </Card>
          ) : null}

          <Card as="section" className={styles.section}>
            <h4 className={styles.sectionTitle}>Identity</h4>
            <div className={styles.grid}>
              <TextInput
                label="id"
                value={draft.id}
                disabled={mode === "edit"}
                spellCheck={false}
                autoComplete="off"
                placeholder="my-service"
                error={shown.id ?? null}
                hint={mode === "edit" ? "the id names the file on disk and cannot change" : "lowercase letters, digits and dashes"}
                onChange={(event) => update({ id: event.target.value })}
              />
              <TextInput
                label="display name"
                value={draft.name}
                error={shown.name ?? null}
                onChange={(event) => update({ name: event.target.value })}
              />
            </div>
            <TextInput label="description" value={draft.description} onChange={(event) => update({ description: event.target.value })} />
          </Card>

          <Card as="section" className={styles.section}>
            <h4 className={styles.sectionTitle}>Command</h4>
            <TextInput
              label="command"
              value={draft.command}
              spellCheck={false}
              autoComplete="off"
              placeholder="/opt/my-service/start.sh"
              error={shown.command ?? null}
              onChange={(event) => update({ command: event.target.value })}
            />
            <ArgsEditor
              label="fixed arguments"
              args={draft.args}
              onChange={(args) => update({ args })}
            />
            <TextInput
              label="working directory"
              value={draft.cwd}
              spellCheck={false}
              autoComplete="off"
              placeholder="optional"
              onChange={(event) => update({ cwd: event.target.value })}
            />
          </Card>

          <Card as="section" className={styles.section}>
            <h4 className={styles.sectionTitle}>Start options</h4>
            <p className={styles.hint}>
              What the operator can choose or fill in when pressing Start. Values of secret fields are typed on the
              service card, never stored in this file.
            </p>
            {draft.fields.length === 0 ? <EmptyState variant="inline">no options - the service starts as configured</EmptyState> : null}
            {draft.fields.map((field, index) => (
              <FieldEditor
                key={index}
                field={field}
                error={shown.fields[index] ?? null}
                onChange={(next) => update({ fields: draft.fields.map((entry, at) => (at === index ? next : entry)) })}
                onRemove={() => update({ fields: draft.fields.filter((_, at) => at !== index) })}
              />
            ))}
            <Actions align="start" className={styles.addRow}>
              <Select
                label="add an option of kind"
                size="md"
                className={styles.kindSelect}
                options={FIELD_KINDS}
                value={newFieldKind}
                onChange={(value) => setNewFieldKind(value as DraftFieldKind)}
              />
              <Button onClick={() => update({ fields: [...draft.fields, emptyField(newFieldKind)] })} glyph={<PlusIcon />}>
                add option
              </Button>
            </Actions>
          </Card>

          <Card as="section" className={styles.section}>
            <h4 className={styles.sectionTitle}>Runtime</h4>
            <div className={styles.grid}>
              <Select
                label="stop signal"
                size="md"
                options={[...STOP_SIGNALS]}
                value={draft.stopSignal}
                onChange={(value) => update({ stopSignal: value as ServiceDraft["stopSignal"] })}
              />
              <TextInput
                label="stop grace (seconds)"
                type="number"
                min={1}
                max={900}
                value={String(draft.stopGraceSeconds)}
                onChange={(event) => update({ stopGraceSeconds: Number(event.target.value) || 60 })}
              />
            </div>
          </Card>

          <Card as="section" className={styles.section}>
            <h4 className={styles.sectionTitle}>Health probe (optional)</h4>
            <p className={styles.hint}>When set, the card shows &quot;ready&quot; only once this URL answers.</p>
            <TextInput
              label="probe url"
              value={draft.healthUrl}
              spellCheck={false}
              autoComplete="off"
              placeholder="http://127.0.0.1:8092/health"
              onChange={(event) => update({ healthUrl: event.target.value })}
            />
            {draft.healthUrl.trim().length > 0 ? (
              <TextInput
                label="ready timeout (seconds)"
                type="number"
                min={5}
                max={3600}
                value={String(draft.healthTimeoutSeconds)}
                onChange={(event) => update({ healthTimeoutSeconds: Number(event.target.value) || 120 })}
              />
            ) : null}
          </Card>

          {saveError !== null ? <Message tone="danger">{saveError}</Message> : null}
        </form>
      </PageColumn>

      <PageColumn variant="side">
        <Panel className={styles.preview}>
          <PanelHeader title="This is what will run" />
          <p className={styles.hint}>The exact command line, with every option at its default.</p>
          <code className={styles.previewCommand}>{previewCommand(draft)}</code>
          {previewEnv(draft).length > 0 ? (
            <>
              <p className={styles.previewLabel}>environment injected at start</p>
              <ul className={styles.previewList}>
                {previewEnv(draft).map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </>
          ) : null}
          <p className={styles.hint}>
            Saved to config/services.d/{draft.id.trim().length > 0 ? draft.id.trim() : "..."}.yaml. The server refuses a
            definition it could not boot with.
          </p>
        </Panel>
      </PageColumn>
    </PageGrid>
  );
}

