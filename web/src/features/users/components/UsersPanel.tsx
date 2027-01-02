import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { USER_ROLES, type UserRole } from "@server/types";
import { Button } from "@shared/ui/Button";
import { EmptyState } from "@shared/ui/Actions";
import { Message } from "@shared/ui/Message";
import { Panel, PanelHeader } from "@shared/ui/Panel";
import { Select, type SelectOption } from "@shared/ui/Select";
import { TextInput } from "@shared/ui/TextInput";
import type { UsersController } from "../hooks/useUsers";
import { UserCard } from "./UserCard";
import styles from "./UsersPanel.module.scss";

type RoleFilter = UserRole | "all";

const ROLE_OPTIONS: readonly (string | SelectOption)[] = [
  { value: "all", label: "all" },
  ...USER_ROLES,
];

export function UsersPanel({ users, currentUserId, animate }: { users: UsersController; currentUserId: number; animate?: boolean }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");

  const { error, busy } = users;
  const filtersActive = query.trim().length > 0 || roleFilter !== "all";

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return users.users.filter((user) => {
      if (roleFilter !== "all" && user.role !== roleFilter) {
        return false;
      }
      return needle.length === 0 || user.login.toLowerCase().includes(needle);
    });
  }, [users.users, query, roleFilter]);

  const clearFilters = () => {
    setQuery("");
    setRoleFilter("all");
  };

  return (
    <Panel animate={animate}>
      <PanelHeader
        title="Accounts"
        meta={`${filtersActive ? `${visible.length} of ${users.users.length}` : `${users.users.length}`} accounts`}
      />

      <div className={styles.toolbar} role="search">
        <TextInput
          className={styles.search}
          size="sm"
          label="search login"
          type="search"
          value={query}
          spellCheck={false}
          autoComplete="off"
          placeholder="part of a login"
          onChange={(event) => setQuery(event.target.value)}
        />

        <Select
          className={styles.role}
          size="sm"
          label="role"
          options={ROLE_OPTIONS}
          value={roleFilter}
          onChange={(value) => setRoleFilter(value as RoleFilter)}
        />

        {filtersActive ? <Button size="sm" onClick={clearFilters}>clear</Button> : null}

        <Button className={styles.add} size="sm" onClick={() => navigate("/users/new")}>
          + add user
        </Button>
      </div>

      <p className={styles.note}>
        admin runs everything including these accounts · manager runs the services and reads the telemetry · guest only
        sees what is running. Changing a role signs that account&apos;s sessions out.
      </p>

      {error !== null ? <Message tone="danger">{error}</Message> : null}

      {visible.length === 0 ? (
        <EmptyState variant="inline">
          {filtersActive ? "no accounts match this search or role." : "no accounts yet - add the first one."}
        </EmptyState>
      ) : (
        <div className={styles.list}>
          {visible.map((user) => (
            <UserCard
              key={user.id}
              user={user}
              busy={busy}
              isSelf={user.id === currentUserId}
              animate={animate}
              onEdit={(target) => navigate(`/users/${target.id}/edit`)}
              onRemove={users.remove}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}
