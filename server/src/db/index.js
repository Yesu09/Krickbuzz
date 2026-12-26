import { config } from '../config.js';
import { PgStore } from './pgStore.js';
import { SqliteStore } from './sqliteStore.js';

export async function createStore({ databaseUrl = config.databaseUrl, sqlitePath = config.sqlitePath } = {}) {
  if (databaseUrl) {
    try {
      const pgStore = new PgStore(databaseUrl);
      await pgStore.init();
      console.log('[DB] Connected to PostgreSQL');
      return pgStore;
    } catch (err) {
      console.warn(`[DB] PostgreSQL unavailable (${err.message}); falling back to SQLite at ${sqlitePath}`);
    }
  }

  const sqliteStore = new SqliteStore(sqlitePath);
  await sqliteStore.init();
  console.log(`[DB] Connected to SQLite (${sqlitePath})`);
  return sqliteStore;
}
