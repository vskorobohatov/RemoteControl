import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { MetricsPanel } from "@features/metrics/components/MetricsPanel";

export function MonitorPage() {
  const rc = useRemoteControlContext();

  return (
    <PageGrid single>
      <PageColumn title="Monitor">
        {rc.stale ? <OfflineBlocked what="Telemetry" /> : <MetricsPanel series={rc.series} layout="grid" animate={!rc.hasLoadedOnce} />}
      </PageColumn>
    </PageGrid>
  );
}
