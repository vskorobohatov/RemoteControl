import type { ServiceState } from "@server/types";
import { EmptyState } from "@shared/ui/Actions";
import { ServiceCard } from "./ServiceCard";
import styles from "./ServiceList.module.scss";

interface ServiceListProps {
  services: ServiceState[];
  storedSecrets: Record<string, Record<string, string>>;
  canControl: boolean;
  canViewLogs: boolean;
  animate?: boolean;
  onStart: (id: string, values: Record<string, string>) => Promise<void>;
  onStop: (id: string) => Promise<void>;
  onEdit?: (id: string) => void;
}

export function ServiceList({ services, storedSecrets, canControl, canViewLogs, animate, onStart, onStop, onEdit }: ServiceListProps) {
  if (services.length === 0) {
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
          canViewLogs={canViewLogs}
          animate={animate}
          onStart={onStart}
          onStop={onStop}
          onEdit={onEdit}
        />
      ))}
    </div>
  );
}
