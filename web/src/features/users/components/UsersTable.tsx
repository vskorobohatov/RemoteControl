import { useState } from "react";
import type { PublicUser } from "@server/types";
import { RoleTag } from "@features/auth/components/RoleTag";
import { EmptyState } from "@shared/ui/Actions";
import { Menu, type MenuAction } from "@shared/ui/Menu";
import { Panel } from "@shared/ui/Panel";
import { Tag } from "@shared/ui/Status";
import { classnames } from "@shared/ui/controls";
import { formatTimestamp } from "@shared/lib/format";
import styles from "./UsersTable.module.scss";

interface UsersTableProps {
  users: PublicUser[];
  busy: boolean;
  currentUserId: number;
  filtersActive: boolean;
  animate?: boolean;
  onEdit: (user: PublicUser) => void;
  onRemove: (id: number) => Promise<boolean>;
}

export function UsersTable({ users, busy, currentUserId, filtersActive, animate, onEdit, onRemove }: UsersTableProps) {
  return (
    <Panel animate={animate}>
      {users.length === 0 ? (
        <EmptyState variant="inline">
          {filtersActive ? "no accounts match this search or role." : "no accounts yet - add the first one."}
        </EmptyState>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.headCell}>login</th>
              <th scope="col" className={styles.headCell}>role</th>
              <th scope="col" className={classnames(styles.headCell, styles.when)}>created</th>
              <th scope="col" className={classnames(styles.headCell, styles.when)}>last login</th>
              <th scope="col" className={styles.actionsCell}>
                <span className={styles.srOnly}>actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                busy={busy}
                isSelf={user.id === currentUserId}
                onEdit={onEdit}
                onRemove={onRemove}
              />
            ))}
          </tbody>
        </table>
      )}

      {users.length > 0 ? (
        <p className={styles.note}>
          admin runs everything including these accounts · manager runs the services and reads the telemetry · guest only
          sees what is running. Changing a role signs that account&apos;s sessions out.
        </p>
      ) : null}
    </Panel>
  );
}

interface UserRowProps {
  user: PublicUser;
  busy: boolean;
  isSelf: boolean;
  onEdit: (user: PublicUser) => void;
  onRemove: (id: number) => Promise<boolean>;
}

function UserRow({ user, busy, isSelf, onEdit, onRemove }: UserRowProps) {
  const [armed, setArmed] = useState(false);

  const actions: MenuAction[] = [
    { label: "edit", onSelect: () => onEdit(user) },
    armed
      ? { label: "confirm delete", tone: "danger", disabled: busy, onSelect: () => void onRemove(user.id) }
      : {
          label: "delete",
          tone: "danger",
          disabled: busy || isSelf,
          title: isSelf ? "you cannot delete the account you are signed in with" : undefined,
          keepOpen: true,
          onSelect: () => setArmed(true),
        },
  ];

  return (
    <tr className={isSelf ? styles.selfRow : undefined}>
      <td className={styles.loginCell}>
        <span className={styles.who}>
          <span className={styles.login}>{user.login}</span>
          {isSelf ? <Tag tone="external">you</Tag> : null}
        </span>
      </td>
      <td className={styles.cell}>
        <RoleTag role={user.role} />
      </td>
      <td className={classnames(styles.cell, styles.when)}>{formatTimestamp(user.createdAt)}</td>
      <td className={classnames(styles.cell, styles.when)}>{formatTimestamp(user.lastLoginAt)}</td>
      <td className={styles.actionsCell}>
        <span className={styles.menuWrap}>
          <Menu label={"account actions for " + user.login} actions={actions} />
        </span>
      </td>
    </tr>
  );
}