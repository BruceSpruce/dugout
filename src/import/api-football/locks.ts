// Session advisory locks between the app's import process and the daily timer. Per database: a
// test database does not exclude the timer running on the main one. Keys stay below 2^31, so
// pg_locks shows them as classid 0, objid = key, objsubid 1.

import { sql } from "drizzle-orm";
import postgres from "postgres";

import type { Db } from "./load";

/** Held while requests go to API-Football (shared with the daily timer). */
export const API_LOCK = 0x44470001n;
/** Held by the import process for its whole run; a free lock means the process is gone. */
export const WORKER_LOCK = 0x44470002n;
/** Transaction-scoped (pg_advisory_xact_lock): serializes the app's checks before starting a job. */
export const START_LOCK = 0x44470003n;

export class LockLostError extends Error {
	override readonly name = "LockLostError";
	constructor(readonly key: bigint) {
		super(`Advisory lock ${key} is no longer held`);
	}
}

/** Own client for a lock: one connection that never recycles (a recycled one drops the lock). */
export function openLockClient(url: string): postgres.Sql {
	return postgres(url, { max: 1, max_lifetime: 0, idle_timeout: 0 });
}

export async function tryLock(
	conn: postgres.Sql,
	key: bigint,
): Promise<boolean> {
	const rows = await conn<{ ok: boolean }[]>`
		select pg_try_advisory_lock(${key.toString()}::bigint) as ok`;
	return rows[0]?.ok === true;
}

export async function unlock(conn: postgres.Sql, key: bigint): Promise<void> {
	await conn`select pg_advisory_unlock(${key.toString()}::bigint)`;
}

/**
 * Throws LockLostError unless this connection's own session holds the lock: after a dropped
 * connection the client reconnects silently, without the lock.
 */
export async function assertHeld(
	conn: postgres.Sql,
	key: bigint,
): Promise<void> {
	const rows = await conn`
		select 1 from pg_locks
		where locktype = 'advisory' and granted and pid = pg_backend_pid()
			and database = (select oid from pg_database where datname = current_database())
			and classid = 0 and objid = ${key.toString()}::bigint::oid and objsubid = 1`;
	if (rows.length === 0) throw new LockLostError(key);
}

/** Whether any session holds the lock; takes nothing. */
export async function isLockHeld(
	db: Pick<Db, "execute">,
	key: bigint,
): Promise<boolean> {
	const rows = await db.execute(
		sql`select 1 from pg_locks
			where locktype = 'advisory' and granted
				and database = (select oid from pg_database where datname = current_database())
				and classid = 0 and objid = ${key.toString()}::bigint::oid and objsubid = 1`,
	);
	return rows.length > 0;
}
