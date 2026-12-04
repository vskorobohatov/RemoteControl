import { useNavigate } from "react-router";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { ServiceList } from "@features/services/components/ServiceList";
import { Button } from "@shared/ui/Button";
import { NoticeList } from "@shared/ui/NoticeList";
import { Counter } from "@shared/ui/Status";
import { PlusIcon } from "@shared/ui/icons";

export function DashboardPage() {
  const rc = useRemoteControlContext();
  const navigate = useNavigate();
  const running = rc.services.filter((service) => service.status !== "stopped").length;
  const failing = rc.services.filter((service) => service.status === "failed" || service.status === "degraded").length;

  return (
    <PageGrid single>
      <PageColumn
        title="Services"
        counters={
          <>
            <Counter tone="ok">{running} active</Counter>
            <Counter tone="danger">{failing} attention</Counter>
            <Counter>{rc.services.length} defined</Counter>
            {rc.can("services:control") ? (
              <Button size="sm" glyph={<PlusIcon />} onClick={() => navigate("/services/new")}>
                add service
              </Button>
            ) : null}
          </>
        }
      >
        <NoticeList notices={rc.notices.map((notice) => notice.message)} />

        <ServiceList
          services={rc.services}
          storedSecrets={rc.storedSecrets}
          canControl={rc.can("services:control")}
          canViewLogs={rc.can("services:logs")}
          animate={!rc.hasLoadedOnce}
          onStart={rc.start}
          onStop={rc.stop}
          onEdit={rc.can("services:control") ? (id) => navigate(`/services/${encodeURIComponent(id)}/edit`) : undefined}
        />
      </PageColumn>
    </PageGrid>
  );
}
