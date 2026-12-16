import type { Db } from "../db/connection.js";

/**
 * The non-secret field values each service started with last, kept across server restarts so
 * the plain start of a service reuses the operator's previous choices (a model preset, say)
 * instead of falling back to the configured default.
 */
export class FieldValueStore {
  /* Prepared once per process; the type is inferred from this assignment. */
  private readonly statements;

  public constructor(private readonly db: Db) {
    this.statements = {
      listFor: db.prepare("SELECT field_key, value FROM service_field_values WHERE service_id = ?"),
      replace: db.prepare(
        "INSERT INTO service_field_values (service_id, field_key, value, updated_at) VALUES (?, ?, ?, ?)",
      ),
      clearService: db.prepare("DELETE FROM service_field_values WHERE service_id = ?"),
      ids: db.prepare("SELECT DISTINCT service_id FROM service_field_values"),
    };
  }

  public valuesFor(serviceId: string): Record<string, string> {
    const rows = this.statements.listFor.all(serviceId) as { field_key: string; value: string }[];
    const values: Record<string, string> = {};
    for (const row of rows) {
      values[row.field_key] = row.value;
    }
    return values;
  }

  /** The whole non-secret value set of one start replaces what was stored before. */
  public remember(serviceId: string, values: Record<string, string>, now: number = Date.now()): void {
    this.db.transaction(() => {
      this.statements.clearService.run(serviceId);
      for (const [fieldKey, value] of Object.entries(values)) {
        this.statements.replace.run(serviceId, fieldKey, value, now);
      }
    })();
  }

  public clear(serviceId: string): boolean {
    return this.statements.clearService.run(serviceId).changes > 0;
  }

  /** Values of services that are no longer in the services file - a renamed service's history is dead. */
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