import type { Db } from "../db/connection.js";

/**
 * When each service's most recent run ended, kept across server restarts so the dashboard's
 * "last used" order can place a stopped service by how recently it was used instead of
 * treating it like one that never ran.
 */
export class ServiceStopStore {
  /* Prepared once per process; the type is inferred from this assignment. */
  private readonly statements;

  public constructor(db: Db) {
    this.statements = {
      stoppedAt: db.prepare("SELECT stopped_at FROM service_stop_times WHERE service_id = ?"),
      mark: db.prepare(`
        INSERT INTO service_stop_times (service_id, stopped_at) VALUES (?, ?)
        ON CONFLICT (service_id) DO UPDATE SET stopped_at = excluded.stopped_at
          WHERE excluded.stopped_at > service_stop_times.stopped_at
      `),
      clearService: db.prepare("DELETE FROM service_stop_times WHERE service_id = ?"),
      ids: db.prepare("SELECT service_id FROM service_stop_times"),
    };
  }

  public stoppedAtFor(serviceId: string): number | null {
    const row = this.statements.stoppedAt.get(serviceId) as { stopped_at: number } | undefined;
    return row === undefined ? null : row.stopped_at;
  }

  /** A late exit event must not move a service's stop time backwards. */
  public mark(serviceId: string, at: number): void {
    this.statements.mark.run(serviceId, at);
  }

  public clear(serviceId: string): boolean {
    return this.statements.clearService.run(serviceId).changes > 0;
  }

  /** Stop times of services that are no longer in the services file - a renamed service's history is dead. */
  public pruneUnknown(knownServiceIds: readonly string[]): number {
    const known = new Set(knownServiceIds);
    const rows = this.statements.ids.all() as { service_id: string }[];
    let removed = 0;
    for (const row of rows) {
      if (!known.has(row.service_id) && this.clear(row.service_id)) {
        removed += 1;
      }
    }
    return removed;
  }
}