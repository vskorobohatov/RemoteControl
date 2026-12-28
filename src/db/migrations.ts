import type { Db } from "./connection.js";

export interface Migration {
  id: number;
  name: string;
  sql: string;
}

/** Append-only: never edit a migration that has already been applied on a host, add the next one. */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: "users-and-sessions",
    sql: `
      CREATE TABLE users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        login         TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        role          TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'guest')),
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        last_login_at INTEGER
      );

      CREATE TABLE sessions (
        token_hash   TEXT PRIMARY KEY,
        user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        created_at   INTEGER NOT NULL,
        expires_at   INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );

      CREATE INDEX sessions_expires_idx ON sessions (expires_at);
    `,
  },
  {
    id: 2,
    name: "service-api-keys",
    sql: `
      CREATE TABLE service_keys (
        service_id  TEXT  PRIMARY KEY,
        env_name    TEXT  NOT NULL,
        api_key     TEXT  NOT NULL,
        updated_at  INTEGER NOT NULL
      );
    `,
  },
  {
    id: 3,
    name: "service-field-secrets",
    sql: `
      CREATE TABLE service_field_secrets (
        service_id TEXT  NOT NULL,
        field_key  TEXT  NOT NULL,
        env_name   TEXT  NOT NULL,
        value      TEXT  NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (service_id, field_key)
      );

      /* The single api key each service used to have becomes the secret of field "api_key". */
      INSERT INTO service_field_secrets (service_id, field_key, env_name, value, updated_at)
        SELECT service_id, 'api_key', env_name, api_key, updated_at FROM service_keys;

      DROP TABLE service_keys;
    `,
  },
  {
    id: 4,
    name: "service-field-values",
    sql: `
      CREATE TABLE service_field_values (
        service_id TEXT  NOT NULL,
        field_key  TEXT  NOT NULL,
        value      TEXT  NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (service_id, field_key)
      );
    `,
  },
  {
    id: 5,
    name: "service-stop-times",
    sql: `
      CREATE TABLE service_stop_times (
        service_id TEXT  PRIMARY KEY,
        stopped_at INTEGER NOT NULL
      );
    `,
  },
];

/** Applies every pending migration, each in its own transaction. Safe to call on every start. */
export function runMigrations(db: Db): readonly Migration[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    )
  `);

  const rows = db.prepare("SELECT id FROM schema_migrations ORDER BY id").all() as { id: number }[];
  const applied = new Set(rows.map((row) => row.id));
  const highest = rows.at(-1)?.id ?? 0;
  const record = db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)");
  const appliedNow: Migration[] = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) {
      continue;
    }
    if (migration.id <= highest) {
      throw new Error(
        `migration ${migration.id} (${migration.name}) is out of order: ${highest} is already applied`,
      );
    }
    db.transaction(() => {
      db.exec(migration.sql);
      record.run(migration.id, migration.name, Date.now());
    })();
    appliedNow.push(migration);
  }

  return appliedNow;
}
