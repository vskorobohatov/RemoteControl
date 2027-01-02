import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { Button } from "@shared/ui/Button";
import { formatTimestamp } from "@shared/lib/format";
import styles from "./OfflineNotice.module.scss";

/** The host answers nothing but the installed app still booted. */
export function OfflineNotice() {
  const rc = useRemoteControlContext();
  const account = rc.session?.user ?? null;
  const busy = rc.status === "connecting";

  return (
    <div className={styles.notice} role="status">
      <span className={styles.text}>
        <strong className={styles.headline}>host unreachable</strong>
        <span className={styles.detail}>
          {account !== null
            ? `signed in as ${account.login}${rc.cachedAt === null ? "" : ` · last seen ${formatTimestamp(rc.cachedAt)}`}`
            : "this app has not been signed in on this device"}
          {" · services, telemetry and accounts need the machine to be on"}
        </span>
      </span>
      <Button className={styles.refresh} variant="secondary" size="sm" loading={busy} disabled={busy} onClick={rc.reconnect}>
        refresh
      </Button>
    </div>
  );
}
