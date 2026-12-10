import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';

export interface SqlQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface SqlClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<SqlQueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface SqlExecutor extends SqlClient {
  engine: 'postgres' | 'pglite';
  transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface DbConnectionConfig {
  mode: 'postgres' | 'pglite';
  connectionString?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: boolean;
  pgDataDir?: string;
}

export function resolveDbConnectionConfig(env: NodeJS.ProcessEnv = process.env, fallbackPgDataDir?: string): DbConnectionConfig {
  const connectionString = env.DATABASE_URL?.trim();
  const host = env.PGHOST?.trim() || env.SQL_HOST?.trim();
  const user = env.PGUSER?.trim() || env.SQL_USER?.trim();
  const password = env.PGPASSWORD ?? env.SQL_PASSWORD;
  const database = env.PGDATABASE?.trim() || env.SQL_DB_NAME?.trim();
  const port = env.PGPORT ? Number(env.PGPORT) : undefined;

  if (connectionString || host) {
    return {
      mode: 'postgres',
      connectionString,
      host,
      port: Number.isFinite(port) ? port : 5432,
      user,
      password,
      database,
      ssl: env.PGSSLMODE === 'require' || env.DATABASE_SSL === 'true',
    };
  }

  return {
    mode: 'pglite',
    pgDataDir: fallbackPgDataDir,
  };
}

class PgExecutor implements SqlExecutor {
  readonly engine = 'postgres' as const;
  private pool: Pool;

  constructor(config: DbConnectionConfig) {
    const poolConfig: PoolConfig = config.connectionString
      ? {
          connectionString: config.connectionString,
          ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
          max: 10,
          connectionTimeoutMillis: 10000,
        }
      : {
          host: config.host,
          port: config.port,
          user: config.user,
          password: config.password,
          database: config.database,
          ssl: config.ssl ? { rejectUnauthorized: false } : false,
          max: 10,
          connectionTimeoutMillis: 10000,
        };
    this.pool = new Pool(poolConfig);
    this.pool.on('error', (err) => {
      console.error('[ENCO FLOW DB] Idle PostgreSQL pool error:', err);
    });
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<SqlQueryResult<T>> {
    const res = await this.pool.query(sql, params);
    return { rows: res.rows as unknown as T[], rowCount: res.rowCount ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txClient: SqlClient = {
        query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const res = await client.query(sql, params);
          return { rows: res.rows as unknown as R[], rowCount: res.rowCount ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
      };
      const result = await fn(txClient);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PgliteExecutor implements SqlExecutor {
  readonly engine = 'pglite' as const;
  private db: PGlite;
  private closed = false;

  constructor(pgDataDir?: string) {
    if (pgDataDir) {
      fs.mkdirSync(path.dirname(pgDataDir), { recursive: true });
      this.db = new PGlite(pgDataDir);
    } else {
      this.db = new PGlite();
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<SqlQueryResult<T>> {
    const res = await this.db.query<T>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const txClient: SqlClient = {
        query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const res = await tx.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await tx.exec(sql);
        },
      };
      return fn(txClient);
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.db.close();
  }
}

export function createSqlExecutor(config: DbConnectionConfig): SqlExecutor {
  if (config.mode === 'postgres') {
    return new PgExecutor(config);
  }
  return new PgliteExecutor(config.pgDataDir);
}
