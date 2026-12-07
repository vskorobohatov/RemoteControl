import type { ServiceState } from "@server/types";
import { EmptyState } from "@shared/ui/Actions";
import { ServiceCard } from "./ServiceCard";
import styles from "./ServiceList.module.scss";

interface ServiceListProps {
  services: ServiceState[];
  storedSecrets: Record<string, Record<string, string>>;
  canControl: boolean;
  /** The host answers nothing: an empty list here means unknown, not undefined. */
  stale?: boolean;
  animate?: boolean;
  onToggle: (id: string) => Promise<void>;
  onDetails: (id: string) => void;
}

export function ServiceList({ services, storedSecrets, canControl, stale, animate, onToggle, onDetails }: ServiceListProps) {
  if (services.length === 0) {
    if (stale === true) {
      return <EmptyState>No service is known while the host is unreachable.</EmptyState>;
    }
    return (
      <EmptyState>
        No services defined. Add entries to <code>config/services.yaml</code> on the remote host, or use the
        service builder.
      </EmptyState>
    );
  }

  return (
    <div className={styles.list}>
      {services.map((service) => (
        <ServiceCard
          key={service.id}
          service={service}
          storedSecrets={storedSecrets[service.id] ?? {}}
          canControl={canControl}
          animate={animate}
          onToggle={onToggle}
          onDetails={onDetails}
        />
      ))}
    </div>
  );
}
