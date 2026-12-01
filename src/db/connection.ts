import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/** The one SQLite handle every persisted domain shares. */
export type Db = InstanceType<typeof Database>;

export const DATABASE_FILE_NAME = "remotecontrol.db";

export function openDatabase(filePath: string): Db {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const db: Db = new Database(filePath);
  /* WAL lets the API read while another process writes; busy_timeout avoids failing on a momentary lock. */
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  return db;
}
