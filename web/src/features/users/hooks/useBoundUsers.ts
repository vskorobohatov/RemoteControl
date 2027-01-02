import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { useUsers, type UsersController } from "./useUsers";

/**
 * useUsers with the session fix-up a self-edit or self-delete needs: changing your own
 * account can change the identity the shell shows, so the session is refreshed after it lands.
 */
export function useBoundUsers(enabled: boolean): UsersController {
  const rc = useRemoteControlContext();
  const users = useUsers(enabled);
  const currentUserId = rc.session?.user.id ?? 0;

  const settle = async (ok: boolean, id: number): Promise<boolean> => {
    if (ok && id === currentUserId) {
      await rc.refreshSession();
    }
    return ok;
  };

  return {
    ...users,
    change: async (id, input) => settle(await users.change(id, input), id),
    remove: async (id) => settle(await users.remove(id), id),
  };
}