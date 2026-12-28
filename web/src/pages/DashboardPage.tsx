import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { ServiceState } from "@server/types";
import { PageColumn, PageGrid } from "@app/layouts/PageLayout";
import { useRemoteControlContext } from "@app/providers/RemoteControlContext";
import { ServiceList } from "@features/services/components/ServiceList";
import { Button } from "@shared/ui/Button";
import { Counter } from "@shared/ui/Status";
import { PlusIcon, SortIcon } from "@shared/ui/icons";
import styles from "./DashboardPage.module.scss";

type SortMode = "lastUsed" | "alphabetical";

const SORT_OPTIONS: readonly { value: SortMode; label: string }[] = [
  { value: "lastUsed", label: "Last used" },
  { value: "alphabetical", label: "Alphabetical" },
];

/** Most recently started first. A service that never ran has no place in that order, so it trails. */
function byLastUsed(a: ServiceState, b: ServiceState): number {
  if (a.startedAt === null || b.startedAt === null) {
    return a.startedAt === b.startedAt ? 0 : a.startedAt === null ? 1 : -1;
  }
  return b.startedAt - a.startedAt;
}

function sortServices(services: ServiceState[], mode: SortMode): ServiceState[] {
  const sorted = [...services];
  sorted.sort(mode === "alphabetical" ? (a, b) => a.name.localeCompare(b.name) : byLastUsed);
  return sorted;
}

export function DashboardPage() {
  const rc = useRemoteControlContext();
  const navigate = useNavigate();
  const [sortMode, setSortMode] = useState<SortMode>("lastUsed");
  const running = rc.services.filter((service) => service.status !== "stopped").length;
  const visible = useMemo(() => sortServices(rc.services, sortMode), [rc.services, sortMode]);

  return (
    <PageGrid single>
      <PageColumn
        title="Services"
        counters={rc.stale ? undefined : <Counter tone="ok">{running} active</Counter>}
        actions={
          <>
            <label className={styles.sortControl}>
              <span className={styles.sortLabel}>sort</span>
              <span className={styles.sortGlyph} aria-hidden="true">
                <SortIcon />
              </span>
              <select
                className={styles.sortSelect}
                value={sortMode}
                onChange={(event) => setSortMode(event.target.value as SortMode)}
                aria-label="Sort services"
                title="Sort services"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {rc.can("services:control") && !rc.stale ? (
              <Button size="sm" glyph={<PlusIcon />} onClick={() => navigate("/services/new")}>
                <span className={styles.actionLabel}>add service</span>
              </Button>
            ) : null}
          </>
        }
      >
        <ServiceList
          services={visible}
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
