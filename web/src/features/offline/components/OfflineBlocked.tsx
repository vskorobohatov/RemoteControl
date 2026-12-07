import { EmptyState } from "@shared/ui/Actions";

/**
 * A page whose whole content comes from the host. Shown instead of its panels while the app is in
 * the offline view, so there is no loader that can never finish and no stale figure to misread.
 */
export function OfflineBlocked({ what }: { what: string }) {
  return <EmptyState>{`${what} needs the host, which is unreachable.`}</EmptyState>;
}
