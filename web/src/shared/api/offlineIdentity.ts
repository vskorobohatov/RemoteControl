import type { UserRole } from "@server/types";
import { parseOfflineIdentity, serializeOfflineIdentity, type OfflineIdentity } from "@server/lib/offlineidentity";

const IDENTITY_KEY = "remotecontrol.identity";

export type { OfflineIdentity };

/* The signed-in identity is the one piece of server state the app keeps across an outage: it is
   what lets the shell render its navigation while the host answers nothing. It carries no token and
   grants nothing - every request still goes to the network and fails on its own. */
export function saveOfflineIdentity(login: string, role: UserRole): void {
  window.localStorage.setItem(IDENTITY_KEY, serializeOfflineIdentity({ login, role, savedAt: Date.now() }));
}

export function loadOfflineIdentity(): OfflineIdentity | null {
  return parseOfflineIdentity(window.localStorage.getItem(IDENTITY_KEY));
}

/** A real 401 or a sign-out ends the offline view: this device is no longer known to be signed in. */
export function clearOfflineIdentity(): void {
  window.localStorage.removeItem(IDENTITY_KEY);
}
