import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { UsersFilters, type RoleFilter } from "@features/users/components/UsersFilters";
import { UsersTable } from "@features/users/components/UsersTable";
import { useBoundUsers } from "@features/users/hooks/useBoundUsers";
import { Button } from "@shared/ui/Button";
import { Message } from "@shared/ui/Message";
import { Counter } from "@shared/ui/Status";
import { PlusIcon } from "@shared/ui/icons";
import styles from "./UsersPage.module.scss";

export function UsersPage() {
  const rc = useRemoteControlContext();
  const navigate = useNavigate();
  const currentUserId = rc.session?.user.id ?? 0;
  /* The hook's own gate: offline there is nothing to list, and no request worth making. */
  const users = useBoundUsers(rc.can("users:manage") && !rc.stale);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");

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

  if (rc.stale) {
    return (
      <PageGrid single>
        <PageColumn title="Accounts">
          <OfflineBlocked what="The account list" />
        </PageColumn>
      </PageGrid>
    );
  }

  const clearFilters = () => {
    setQuery("");
    setRoleFilter("all");
  };

  return (
    <PageGrid single>
      <PageColumn
        title="Accounts"
        counters={
          <Counter>
            {filtersActive ? `${visible.length} of ${users.users.length}` : `${users.users.length}`} accounts
          </Counter>
        }
        actions={
          <Button size="sm" glyph={<PlusIcon />} onClick={() => navigate("/users/new")}>
            <span className={styles.actionLabel}>add user</span>
          </Button>
        }
      >
        <UsersFilters
          query={query}
          roleFilter={roleFilter}
          onQueryChange={setQuery}
          onRoleChange={setRoleFilter}
          onClear={clearFilters}
        />

        {users.error !== null ? <Message tone="danger">{users.error}</Message> : null}

        <UsersTable
          users={visible}
          busy={users.busy}
          currentUserId={currentUserId}
          filtersActive={filtersActive}
          animate={!rc.hasLoadedOnce}
          onEdit={(target) => navigate(`/users/${target.id}/edit`)}
          onRemove={users.remove}
        />
      </PageColumn>
    </PageGrid>
  );
}

