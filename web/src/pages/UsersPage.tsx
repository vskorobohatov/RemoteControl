import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { UsersPanel } from "@features/users/components/UsersPanel";
import { useUsers, type UsersController } from "@features/users/hooks/useUsers";

export function UsersPage() {
  const rc = useRemoteControlContext();
  const currentUserId = rc.session?.user.id ?? 0;
  /* The hook's own gate: offline there is nothing to list, and no request worth making. */
  const users = useUsers(rc.can("users:manage") && !rc.stale);

  const settle = async (ok: boolean, id: number) => {
    if (ok && id === currentUserId) {
      await rc.refreshSession();
    }
    return ok;
  };

  const bound: UsersController = {
    ...users,
    change: async (id, input) => settle(await users.change(id, input), id),
    remove: async (id) => settle(await users.remove(id), id),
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

  return (
    <PageGrid single>
      <UsersPanel users={bound} currentUserId={currentUserId} animate={!rc.hasLoadedOnce} />
    </PageGrid>
  );
}

