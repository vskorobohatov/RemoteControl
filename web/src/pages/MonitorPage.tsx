import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { MetricsPanel } from "@features/metrics/components/MetricsPanel";
import { HISTORY_WINDOWS_MINUTES, type HistoryWindowMinutes } from "@features/metrics/api";
import styles from "./MonitorPage.module.scss";

const WINDOW_OPTIONS: readonly { value: string; label: string }[] = HISTORY_WINDOWS_MINUTES.map((minutes) => ({
  value: String(minutes),
  label: minutes < 60 ? `${minutes}min` : "1h",
}));

export function MonitorPage() {
  const rc = useRemoteControlContext();

  return (
    <PageGrid single>
      <PageColumn
        title="Monitor"
        actions={
          rc.stale ? null : (
            <label className={styles.windowField}>
              <span className={styles.windowLabel}>window</span>
              <select
                className={styles.windowSelect}
                value={String(rc.historyWindowMinutes)}
                onChange={(event) => rc.setHistoryWindow(Number(event.target.value) as HistoryWindowMinutes)}
                aria-label="graph time window"
              >
                {WINDOW_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )
        }
      >
        {rc.stale ? <OfflineBlocked what="Telemetry" /> : <MetricsPanel series={rc.series} layout="grid" animate={!rc.hasLoadedOnce} />}
      </PageColumn>
    </PageGrid>
  );
}
