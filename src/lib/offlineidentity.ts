import type { UserRole } from "../types.js";

/** The shape an installed app keeps so it can boot its shell while the host answers nothing. */
export interface OfflineIdentity {
  login: string;
  role: UserRole;
  /** When this snapshot was taken, so the offline screen can say how old it is. */
  savedAt: number;
}

/**
 * Parse what localStorage holds. A stored value is attacker-writable in any shared browser, so an
 * entry that does not match the expected shape yields null rather than a partially trusted object.
 */
export function parseOfflineIdentity(raw: string | null): OfflineIdentity | null {
  if (raw === null || raw.length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const entry = parsed as Partial<OfflineIdentity>;
  if (typeof entry.login !== "string" || entry.login.length === 0 || !isRole(entry.role)) {
    return null;
  }
  const savedAt = typeof entry.savedAt === "number" && Number.isFinite(entry.savedAt) ? entry.savedAt : 0;
  return { login: entry.login, role: entry.role, savedAt };
}

export function serializeOfflineIdentity(identity: OfflineIdentity): string {
  return JSON.stringify(identity);
}

function isRole(value: unknown): value is UserRole {
  return value === "admin" || value === "manager" || value === "guest";
}
