import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/** Every D1 migration file, in the order they are applied. */
export const MIGRATIONS = readdirSync(MIGRATIONS_DIR)
  .filter((file) => file.endsWith('.sql'))
  .sort();

export interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
  close(): void;
}

const migrationSql = (file: string) => readFileSync(`${MIGRATIONS_DIR}${file}`, 'utf8');

export function applyMigrations(sqlite: SqliteDb, files: readonly string[]): void {
  for (const file of files) sqlite.exec(migrationSql(file));
}

/** An empty database that has had the first `count` migrations applied. */
export function openDb(count = MIGRATIONS.length): SqliteDb {
  const sqlite: SqliteDb = new DatabaseSync(':memory:');
  applyMigrations(sqlite, MIGRATIONS.slice(0, count));
  return sqlite;
}

/**
 * Like `openDb`, but the D1 that workerd runs: slower to start, with the limits and
 * error messages of the real service. Call `stop` when done.
 */
export async function startD1(count = MIGRATIONS.length) {
  const dir = mkdtempSync(join(tmpdir(), 'mahjong-d1-'));
  const configPath = join(dir, 'wrangler.json');
  const database = { binding: 'STATS', database_name: 'stats', database_id: 'stats' };
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'd1',
      compatibility_date: '2025-12-01',
      d1_databases: [database],
    }),
  );
  const proxy = await getPlatformProxy<{ STATS: D1Database }>({ configPath, persist: false });
  rmSync(dir, { recursive: true });
  const db = proxy.env.STATS;
  await db.batch(MIGRATIONS.slice(0, count).map((file) => db.prepare(migrationSql(file))));
  return { db, stop: () => proxy.dispose() };
}

/** A D1 binding over `sqlite`; `onSql` sees each statement a batch runs. */
export function d1Over(
  sqlite: SqliteDb,
  onSql: (sql: string, params: unknown[]) => void = () => undefined,
): D1Database {
  return {
    prepare: (sql: string) => ({ bind: (...params: unknown[]) => ({ sql, params }) }),
    async batch(statements: { sql: string; params: unknown[] }[]) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(({ sql, params }) => {
          onSql(sql, params);
          // `node:sqlite` cannot bind D1's numbered `?1` by position.
          return { results: sqlite.prepare(sql.replace(/\?1\b/g, '?')).all(...params) };
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as D1Database;
}
