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
  { value: "alphabetical", label: "Name" },
  { value: "lastUsed", label: "Last used" },
];

/* The chosen order outlives the page like the session token does; a fresh browser gets the
   default, "last used". */
const SORT_STORAGE_KEY = "remotecontrol.sortMode";

function loadSortMode(): SortMode {
  const stored = window.localStorage.getItem(SORT_STORAGE_KEY);
  return stored === "lastUsed" || stored === "alphabetical" ? stored : "lastUsed";
}

/**
 * Running services lead, compared by when their current run started. Stopped ones follow,
 * compared by when their last run ended; a service that never ran trails with neither.
 */
function byLastUsed(a: ServiceState, b: ServiceState): number {
  const aStarted = a.startedAt;
  const bStarted = b.startedAt;
  if (aStarted !== null || bStarted !== null) {
    if (aStarted === null) {
      return 1;
    }
    return bStarted === null ? -1 : bStarted - aStarted;
  }
  const aStopped = a.stoppedAt;
  const bStopped = b.stoppedAt;
  if (aStopped !== null || bStopped !== null) {
    if (aStopped === null) {
      return 1;
    }
    return bStopped === null ? -1 : bStopped - aStopped;
  }
  return 0;
}

function sortServices(services: ServiceState[], mode: SortMode): ServiceState[] {
  const sorted = [...services];
  sorted.sort(mode === "alphabetical" ? (a, b) => a.name.localeCompare(b.name) : byLastUsed);
  return sorted;
}

export function DashboardPage() {
  const rc = useRemoteControlContext();
  const navigate = useNavigate();
  const [sortMode, setSortMode] = useState<SortMode>(loadSortMode);
  const running = rc.services.filter((service) => service.status !== "stopped").length;
  const visible = useMemo(() => sortServices(rc.services, sortMode), [rc.services, sortMode]);

  return (
    <PageGrid single>
      <PageColumn
        title="Services"
        counters={rc.stale ? undefined : <Counter tone="ok">{running} active</Counter>}
        actions={
          <>
            <span className={styles.sortControl}>
              <span className={styles.sortGlyph} aria-hidden="true">
                <SortIcon />
              </span>
              <select
                className={styles.sortSelect}
                value={sortMode}
                onChange={(event) => {
                  const mode = event.target.value as SortMode;
                  setSortMode(mode);
                  window.localStorage.setItem(SORT_STORAGE_KEY, mode);
                }}
                aria-label="Sort services"
                title="Sort services"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </span>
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
