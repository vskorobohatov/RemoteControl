import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { USER_ROLES, type UserRole } from "@server/types";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { EmptyState } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Card } from "@shared/ui/Card";
import { EditorHeader } from "@shared/ui/EditorHeader";
import { Message } from "@shared/ui/Message";
import { Select } from "@shared/ui/Select";
import { PasswordInput, TextInput } from "@shared/ui/TextInput";
import { ArrowLeftIcon } from "@shared/ui/icons";
import { useBoundUsers } from "../hooks/useBoundUsers";
import { MIN_LOGIN_LENGTH, MIN_PASSWORD_LENGTH, draftFor, emptyDraft, toPatch, type UserDraft } from "../draft";
import styles from "./UserEditorPage.module.scss";

interface UserEditorPageProps {
  /** "create" opens an empty form; "edit" loads the account named by :userId. */
  mode: "create" | "edit";
}

export function UserEditorPage({ mode }: UserEditorPageProps) {
  const navigate = useNavigate();
  const rc = useRemoteControlContext();
  const userId = mode === "edit" ? Number(useParams<{ userId: string }>().userId) : 0;
  const users = useBoundUsers(rc.can("users:manage") && !rc.stale);

  const [draft, setDraft] = useState<UserDraft>(emptyDraft);
  const [seeded, setSeeded] = useState(mode === "create");
  const [dirty, setDirty] = useState(false);
  /* Field errors stay hidden until the first failed submit; after that they follow every
     keystroke so the user can watch them disappear while fixing the form. */
  const [submitted, setSubmitted] = useState(false);

  const target = mode === "edit" ? (users.users.find((user) => user.id === userId) ?? null) : null;

  useEffect(() => {
    if (mode !== "edit" || seeded || target === null) {
      return;
    }
    setDraft(draftFor(target));
    setSeeded(true);
  }, [mode, seeded, target]);

  const update = (patch: Partial<UserDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }));
    setDirty(true);
  };

  const loginError =
    submitted && draft.login.trim().length < MIN_LOGIN_LENGTH ? `at least ${MIN_LOGIN_LENGTH} characters` : null;
  /* In edit mode an empty password means "keep the current one", so it is not an error. */
  const passwordError =
    submitted && (mode === "create" || draft.password.length > 0) && draft.password.length < MIN_PASSWORD_LENGTH
      ? `at least ${MIN_PASSWORD_LENGTH} characters`
      : null;
  const valid = loginError === null && passwordError === null;

  const save = async (): Promise<void> => {
    if (users.busy || !valid) {
      return;
    }
    const ok =
      mode === "create"
        ? await users.create({ login: draft.login.trim(), password: draft.password, role: draft.role })
        : target !== null
          ? await users.change(target.id, toPatch(draft))
          : false;
    if (ok) {
      navigate("/users");
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitted(true);
    void save();
  };

  const leave = (): void => {
    if (!dirty || window.confirm("Discard the unsaved changes?")) {
      navigate("/users");
    }
  };

  if (rc.stale) {
    return (
      <PageGrid single>
        <PageColumn title="Accounts">
          <OfflineBlocked what="The account list" />
        </PageColumn>
      </PageGrid>
    );
  }

  if (mode === "edit" && !seeded) {
    return (
      <PageGrid single>
        <PageColumn title="Account">
          {users.error !== null ? (
            <Message tone="danger">{users.error}</Message>
          ) : users.loaded && target === null ? (
            <EmptyState>
              No account with id <code>{userId}</code>. It may have been deleted.
            </EmptyState>
          ) : (
            <EmptyState>reading the account list…</EmptyState>
          )}
          <Button glyph={<ArrowLeftIcon />} onClick={() => navigate("/users")}>
            back to accounts
          </Button>
        </PageColumn>
      </PageGrid>
    );
  }

  return (
    <PageGrid single>
      <PageColumn>
        <form className={styles.form} onSubmit={submit}>
          <EditorHeader
            backLabel="accounts"
            onBack={leave}
            title={mode === "create" ? "Add user" : `Edit ${target?.login ?? userId}`}
            actions={
              <Button type="submit" variant="success" size="lg" loading={users.busy}>
                {mode === "create" ? "create account" : "save changes"}
              </Button>
            }
          />

          <Card as="section" className={styles.section}>
            <h4 className={styles.sectionTitle}>Account</h4>
            <div className={styles.grid}>
              <TextInput
                label="login"
                value={draft.login}
                autoFocus
                spellCheck={false}
                autoComplete="off"
                placeholder="lowercase letters, digits, dot, dash or underscore"
                error={loginError}
                onChange={(event) => update({ login: event.target.value })}
              />
              <Select
                label="role"
                options={USER_ROLES}
                value={draft.role}
                size="lg"
                onChange={(value) => update({ role: value as UserRole })}
              />
            </div>
            <PasswordInput
              label={mode === "create" ? "password" : "new password · empty keeps the current one"}
              value={draft.password}
              autoComplete="new-password"
              placeholder="at least 10 characters"
              error={passwordError}
              onChange={(event) => update({ password: event.target.value })}
            />
            <p className={styles.hint}>
              admin runs everything including these accounts · manager runs the services and reads the telemetry · guest
              only sees what is running. Changing a role signs that account&apos;s sessions out.
            </p>
          </Card>

          {users.error !== null ? <Message tone="danger">{users.error}</Message> : null}
        </form>
      </PageColumn>
    </PageGrid>
  );
}