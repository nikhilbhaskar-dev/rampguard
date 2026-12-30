import pg from 'pg';

/** Either the pool or a transaction. Values always go in `values`, never into the SQL text. */
export interface Queryable {
  query<Row extends pg.QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<Row>>;
}

/** Only `inTransaction` creates this, so asking for one guarantees a transaction is open. */
export interface Transaction extends Queryable {
  readonly isTransaction: true;
}

export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 10_000,
  });
  // Without this listener, the database closing an idle connection would crash the process.
  pool.on('error', (error) => {
    console.error('Idle database connection failed:', error.message);
  });
  return pool;
}

/** Runs `work` so that either all of its changes are saved or none are. */
export async function inTransaction<Result>(
  pool: pg.Pool,
  work: (tx: Transaction) => Promise<Result>,
): Promise<Result> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await work({
      isTransaction: true,
      query: (sql, values) => client.query(sql, values),
    });
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    client.release(broken); // true discards the connection instead of reusing it
  }
}
