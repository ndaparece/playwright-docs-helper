// Opens the database: PostgreSQL (for example Neon) when DATABASE_URL is set, or a small local one.
import { mkdirSync } from 'node:fs';
import pg from 'pg';

export async function openDatabase({ url, localPath }: { url?: string; localPath?: string }): Promise<pg.Pool> {
  if (url) {
    // Always check the server's certificate, also when the address only says "require".
    const connectionString = url.replace(/sslmode=(require|prefer|verify-ca)/, 'sslmode=verify-full');
    const pool = new pg.Pool({ connectionString, max: 4, connectionTimeoutMillis: 15_000 });
    pool.on('error', (err) => console.error('Database connection closed:', err.message)); // Neon sleeps when idle
    return pool;
  }
  // PGlite is real PostgreSQL inside Node.js. It is only for local work and tests.
  const { PGlite } = await import('@electric-sql/pglite');
  const { vector } = await import('@electric-sql/pglite-pgvector');
  if (localPath) mkdirSync(localPath, { recursive: true });
  const db = await PGlite.create({ dataDir: localPath, extensions: { vector } });
  const query = async (sql: string | { text: string; values?: unknown[] }, values?: unknown[]) => {
    const [text, params] = typeof sql === 'string' ? [sql, values] : [sql.text, sql.values ?? values];
    const result = params?.length ? await db.query(text, params) : (await db.exec(text)).at(-1)!;
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  return { query, connect: async () => ({ query, release() {} }), end: () => db.close(), on() {} } as unknown as pg.Pool;
}
