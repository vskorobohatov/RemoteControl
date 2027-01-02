import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { UsersPanel } from "@features/users/components/UsersPanel";
import { useBoundUsers } from "@features/users/hooks/useBoundUsers";

export function UsersPage() {
  const rc = useRemoteControlContext();
  const currentUserId = rc.session?.user.id ?? 0;
  /* The hook's own gate: offline there is nothing to list, and no request worth making. */
  const users = useBoundUsers(rc.can("users:manage") && !rc.stale);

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
      <UsersPanel users={users} currentUserId={currentUserId} animate={!rc.hasLoadedOnce} />
    </PageGrid>
  );
}

