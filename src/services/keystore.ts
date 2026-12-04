import type { Db } from "../db/connection.js";
import type { StoredFieldSecret } from "../types.js";

/** The one table holding service secrets. A value leaves it only into a scope's environment and out through `GET /api/keys`. */
export class FieldSecretStore {
  /* Prepared once per process; the type is inferred from this assignment. */
  private readonly statements;

  public constructor(db: Db) {
    this.statements = {
      get: db.prepare("SELECT env_name, value, updated_at FROM service_field_secrets WHERE service_id = ? AND field_key = ?"),
      insert: db.prepare(
        "INSERT INTO service_field_secrets (service_id, field_key, env_name, value, updated_at) VALUES (?, ?, ?, ?, ?)",
      ),
      update: db.prepare(
        "UPDATE service_field_secrets SET env_name = ?, value = ?, updated_at = ? WHERE service_id = ? AND field_key = ?",
      ),
      remove: db.prepare("DELETE FROM service_field_secrets WHERE service_id = ?"),
      removeOne: db.prepare("DELETE FROM service_field_secrets WHERE service_id = ? AND field_key = ?"),
      ids: db.prepare("SELECT DISTINCT service_id FROM service_field_secrets"),
      all: db.prepare("SELECT service_id, field_key, env_name, value, updated_at FROM service_field_secrets"),
    };
  }

  public get(serviceId: string, fieldKey: string): StoredFieldSecret | null {
    const row = this.statements.get.get(serviceId, fieldKey) as
      { env_name: string; value: string; updated_at: number } | undefined;
    if (row === undefined) {
      return null;
    }
    return { serviceId, fieldKey, envName: row.env_name, value: row.value, updatedAt: row.updated_at };
  }

  public list(): StoredFieldSecret[] {
    const rows = this.statements.all.all() as
      { service_id: string; field_key: string; env_name: string; value: string; updated_at: number }[];
    return rows.map((row) => ({
      serviceId: row.service_id,
      fieldKey: row.field_key,
      envName: row.env_name,
      value: row.value,
      updatedAt: row.updated_at,
    }));
  }

  /** The one writer of a secret: the service that started with it. */
  public set(serviceId: string, fieldKey: string, envName: string, value: string, now: number = Date.now()): void {
    if (this.get(serviceId, fieldKey) === null) {
      this.statements.insert.run(serviceId, fieldKey, envName, value, now);
      return;
    }
    this.statements.update.run(envName, value, now, serviceId, fieldKey);
  }

  public clear(serviceId: string): boolean {
    return this.statements.remove.run(serviceId).changes > 0;
  }

  /** Forgets the secret of one field, leaving the other fields of the same service alone. */
  public forget(serviceId: string, fieldKey: string): boolean {
    return this.statements.removeOne.run(serviceId, fieldKey).changes > 0;
  }

  /** Secrets of services that are no longer in the services file - a renamed service's secrets are dead. */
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
