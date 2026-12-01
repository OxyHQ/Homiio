/**
 * The pool `connectPostgres()` opens binds the caller's values when postgres.js
 * retries a prepared query.
 *
 * postgres.js 3.x serialises a query's parameters in place, and when the server
 * refuses a prepared statement (0A000 after a migration changed its result type,
 * 26000 when the statement is gone) it retries the same query with the already
 * serialised array: `true` is stored as `false` and bytes as the hex of their
 * hex (porsager/postgres#1197). `@oxy.so/db` 1.7.0's `guardRetriedParameters`
 * closes it; Homiio opens its pool with bare `postgres()`, so `connectPostgres()`
 * installs the guard itself. Without that call the two retry cases below fail
 * with exactly that corruption.
 */

import { guardRetriedParameters } from '@oxy.so/db';
import type postgres from 'postgres';
import { closePostgres, connectPostgres, getPostgresClient } from '../../db/postgres';

/** A table of this file's own, so a migration on it touches nothing else. */
const TABLE = 'retried_prepared_query_probe';

let client: postgres.Sql;
let column = 0;

/**
 * One write binding a boolean and bytes, prepared by default, with a `returning *`.
 * Not jsonb: `drizzle()` replaces postgres.js's json serialiser with the identity
 * (drizzle serialises JSON itself), so a retried jsonb string is already safe here.
 */
const write = (sql: postgres.ReservedSql, id: number) =>
  sql`update ${sql(TABLE)} set flag = ${true}, raw = ${Buffer.from('ab')} where id = ${id} returning *`;

async function stored(id: number) {
  const [row] = await client.unsafe(`select flag, raw::text as raw from ${TABLE} where id = $1`, [
    id,
  ]);
  return row;
}

/** A migration that changes the result type of every `returning *` on the table. */
async function migrate(): Promise<void> {
  column += 1;
  await client.unsafe(`alter table ${TABLE} add column extra_${column} integer`);
}

beforeAll(async () => {
  await connectPostgres();
  client = getPostgresClient();
  await client.unsafe(`drop table if exists ${TABLE}`);
  await client.unsafe(`create table ${TABLE} (id integer primary key, flag boolean, raw bytea)`);
  await client.unsafe(`insert into ${TABLE} (id) select generate_series(1, 2)`);
});

afterAll(async () => {
  await client?.unsafe(`drop table if exists ${TABLE}`);
  await closePostgres();
});

it.each([
  ['0A000, a migration changed the result type', 1, migrate],
  ['26000, the prepared statement is gone', 2, null],
] as const)('a retried prepared write keeps its values after %s', async (_case, id, before) => {
  // One connection, so the statement the first writes prepare is the one the
  // last write reuses and the server refuses.
  const sql = await client.reserve();
  try {
    await write(sql, id);
    await write(sql, id);
    await client.unsafe(`update ${TABLE} set flag = false, raw = null where id = $1`, [id]);
    if (before) await before();
    else await sql`deallocate all`;
    await write(sql, id);
  } finally {
    sql.release();
  }
  expect(await stored(id)).toEqual({ flag: true, raw: '\\x6162' });
});

// Last on purpose: on a pool without the guard, this call installs it, and the
// writes above must not run behind a guard the test put there.
it('installs the guard on the pool connectPostgres() opens', () => {
  expect(guardRetriedParameters(client)).toBe('already-installed');
});
