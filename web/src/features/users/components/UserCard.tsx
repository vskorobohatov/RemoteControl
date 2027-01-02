import { useState } from "react";
import type { PublicUser } from "@server/types";
import { RoleTag } from "@features/auth/components/RoleTag";
import { Card } from "@shared/ui/Card";
import { Facts } from "@shared/ui/Facts";
import { Menu, type MenuAction } from "@shared/ui/Menu";
import { Tag } from "@shared/ui/Status";
import { formatClock } from "@shared/lib/format";
import styles from "./UserCard.module.scss";

interface UserCardProps {
  user: PublicUser;
  busy: boolean;
  isSelf: boolean;
  animate?: boolean;
  onEdit: (user: PublicUser) => void;
  onRemove: (id: number) => Promise<boolean>;
}

export function UserCard({ user, busy, isSelf, animate, onEdit, onRemove }: UserCardProps) {
  /* Deleting an account is not undoable from a browser, so the first press only arms the second one. */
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
    <Card outline={isSelf ? "external" : undefined} animate={animate}>
      <header className={styles.head}>
        <span className={styles.login}>{user.login}</span>
        <RoleTag role={user.role} />
        {isSelf ? <Tag tone="external">you</Tag> : null}
        <Menu label={"account actions for " + user.login} actions={actions} className={styles.menu} />
      </header>

      <Facts
        items={[
          { label: "created", value: formatClock(user.createdAt) },
          { label: "last login", value: formatClock(user.lastLoginAt) },
        ]}
      />
    </Card>
  );
}
