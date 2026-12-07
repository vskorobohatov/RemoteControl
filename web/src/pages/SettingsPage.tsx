import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { ControlsPanel } from "@features/host/components/ControlsPanel";
import { OfflineBlocked } from "@features/offline/components/OfflineBlocked";
import { UpdateActions } from "@features/update/components/UpdateActions";
import { UpdatePanel } from "@features/update/components/UpdatePanel";
import { useUpdate } from "@features/update/hooks/useUpdate";
import { Counter } from "@shared/ui/Status";

export function SettingsPage() {
  const rc = useRemoteControlContext();

  if (rc.stale) {
    return (
      <PageGrid single>
        <PageColumn title="Settings">
          <OfflineBlocked what="Self-update and host controls" />
        </PageColumn>
      </PageGrid>
    );
  }

  return <LiveSettings animate={!rc.hasLoadedOnce} canApply={rc.can("update:apply")} showControls={rc.can("host:control")} />;
}

/** The panels live apart from the page so their hooks never mount while the host answers nothing. */
function LiveSettings({ animate, canApply, showControls }: { animate: boolean; canApply: boolean; showControls: boolean }) {
  const update = useUpdate();

  return (
    <PageGrid>
      <PageColumn
        title="Settings"
        counters={
          <>
            <Counter>release branches</Counter>
            <Counter>self-update</Counter>
          </>
        }
      >
        <UpdatePanel update={update} animate={animate} />
      </PageColumn>

      <PageColumn variant="side">
        {showControls ? <ControlsPanel animate={animate} /> : null}
        <UpdateActions update={update} canApply={canApply} animate={animate} />
      </PageColumn>
    </PageGrid>
  );
}
