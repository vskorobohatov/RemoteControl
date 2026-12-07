import { useNavigate } from "react-router";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { ServiceList } from "@features/services/components/ServiceList";
import { Button } from "@shared/ui/Button";
import { Counter } from "@shared/ui/Status";
import { PlusIcon } from "@shared/ui/icons";
import styles from "./DashboardPage.module.scss";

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
          rc.stale ? undefined : (
            <>
              <Counter tone="ok">{running} active</Counter>
              <Counter tone="danger">{failing} attention</Counter>
              <Counter>{rc.services.length} defined</Counter>
            </>
          )
        }
        actions={
          rc.can("services:control") && !rc.stale ? (
            <Button size="sm" glyph={<PlusIcon />} onClick={() => navigate("/services/new")}>
              <span className={styles.actionLabel}>add service</span>
            </Button>
          ) : null
        }
      >
        <ServiceList
          services={rc.services}
          storedSecrets={rc.storedSecrets}
          canControl={rc.can("services:control")}
          stale={rc.stale}
          animate={!rc.hasLoadedOnce}
          onToggle={(id) => {
            const service = rc.services.find((entry) => entry.id === id);
            return service !== undefined && service.status !== "stopped" ? rc.stop(id) : rc.start(id, {});
          }}
          onDetails={(id) => navigate(`/services/${encodeURIComponent(id)}`)}
        />
      </PageColumn>
    </PageGrid>
  );
}
