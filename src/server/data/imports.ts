// Data import storage: the job rows, the API key and the last known quota, plus the state shown on
// the data screen. No env and no db client here (the CLI process and tests load this module).

import { and, eq, sql } from "drizzle-orm";

import type { Db } from "~/import/api-football/load";
import type { Quota } from "~/import/api-football/quota";
import type { ImportEntry, ImportPatch } from "~/import/data-import/run";
import { OPEN_SEASON } from "~/import/openfootball/leagues";
import { CAREER_TIERS } from "~/import/world/england";
import { dataImport, dataSource } from "~/server/db/schema";

/** A queued job without a live process counts as starting for this long. */
export const START_GRACE_MS = 30_000;

export type ImportState =
	| "none"
	| "starting"
	| "running"
	| "interrupted"
	| "waiting"
	| "failed"
	| "calibrationFailed"
	| "ready";

/** State of one league on the screen; a free worker lock means no process is alive. */
export function importState(
	row: { status: string; updatedAt: Date } | null,
	ctx: { workerAlive: boolean; ready: boolean; now: Date },
): ImportState {
	if (row?.status === "running" && ctx.workerAlive) return "running";
	if (ctx.ready) return "ready";
	if (!row) return "none";
	switch (row.status) {
		case "queued": {
			const age = ctx.now.getTime() - row.updatedAt.getTime();
			return ctx.workerAlive || age < START_GRACE_MS
				? "starting"
				: "interrupted";
		}
		case "running":
			return "interrupted";
		case "waiting":
			return "waiting";
		case "done":
			return "calibrationFailed";
		default:
			return "failed";
	}
}

/** Only the career leagues of the open season can be imported. */
export function isImportEntry(e: ImportEntry): boolean {
	return (
		e.season === OPEN_SEASON &&
		CAREER_TIERS.some((t) => t.leagueApiId === e.league)
	);
}

function assertImportEntry(e: ImportEntry): void {
	if (!isImportEntry(e))
		throw new Error(`Not an import league season: ${e.league}/${e.season}`);
}

const ownRow = (e: ImportEntry) =>
	and(eq(dataImport.leagueApiId, e.league), eq(dataImport.season, e.season));

/** The global api version is the season-1 competition of some career. */
export async function apiVersionInUse(
	db: Db,
	league: number,
	season: number,
): Promise<boolean> {
	const rows = await db.execute(
		sql`select 1 from dugout_competition_season cs
			where cs.league_api_id = ${league} and cs.season = ${season}
				and cs.squad_source = 'api' and cs.game_id is null
				and exists (select 1 from dugout_game_competition gc
					where gc.competition_season_id = cs.id)`,
	);
	return rows.length > 0;
}

/** Number of clubs in the version's fixtures that have no coach. */
export async function clubsWithoutCoach(
	db: Db,
	competitionSeasonId: number,
): Promise<number> {
	const rows = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from (
				select home_club_id as club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
				union
				select away_club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
			) sc
			where not exists (select 1 from dugout_coach c where c.club_id = sc.club_id)`,
	);
	return Number(rows[0]?.n ?? 0);
}

/** For the import process only: the key must not reach any response, log or job row. */
export async function readApiKey(db: Db): Promise<string | null> {
	const rows = await db.select({ key: dataSource.apiKey }).from(dataSource);
	return rows[0]?.key ?? null;
}

export async function hasApiKey(db: Db): Promise<boolean> {
	const rows = await db
		.select({ has: sql<boolean>`${dataSource.apiKey} is not null` })
		.from(dataSource);
	return rows[0]?.has === true;
}

/** An error of this call carries the key in its message: never pass it on. */
export async function saveApiKey(db: Db, apiKey: string): Promise<void> {
	await db
		.insert(dataSource)
		.values({ id: 1, apiKey })
		.onConflictDoUpdate({ target: dataSource.id, set: { apiKey } });
}

export async function clearApiKey(db: Db): Promise<void> {
	await db.update(dataSource).set({ apiKey: null });
}

export async function saveQuota(db: Db, quota: Quota): Promise<void> {
	const set = { ...quota, checkedAt: sql`now()` };
	await db
		.insert(dataSource)
		.values({ id: 1, ...set })
		.onConflictDoUpdate({ target: dataSource.id, set });
}

export async function readImport(db: Db, entry: ImportEntry) {
	const rows = await db.select().from(dataImport).where(ownRow(entry));
	return rows[0] ?? null;
}

export async function patchImport(
	db: Db,
	entry: ImportEntry,
	patch: ImportPatch,
): Promise<void> {
	assertImportEntry(entry);
	await db
		.update(dataImport)
		.set({ ...patch, updatedAt: sql`now()` })
		.where(ownRow(entry));
}

/**
 * Called right after taking WORKER_LOCK, in one UPDATE: the own row becomes running and every other
 * queued/running row failed/interrupted (the lock is global, so their process is gone). False when
 * the own row is missing or not startable.
 */
export async function claimImport(
	db: Db,
	entry: ImportEntry,
): Promise<boolean> {
	assertImportEntry(entry);
	const own = sql`(league_api_id = ${entry.league} and season = ${entry.season})`;
	const leagues = sql.join(
		CAREER_TIERS.map((t) => sql`${t.leagueApiId}`),
		sql`, `,
	);
	const rows = await db.execute<{ own: boolean }>(
		sql`update dugout_data_import set
				status = case when ${own} then 'running' else 'failed' end,
				stage = case when ${own} then null else stage end,
				ready = case when ${own} then null else ready end,
				error = case when ${own} then null else 'interrupted' end,
				detail = null,
				updated_at = now()
			where (${own} and status in ('queued', 'running', 'waiting', 'failed'))
				or (not ${own} and league_api_id in (${leagues})
					and status in ('queued', 'running'))
			returning ${own} as own`,
	);
	return rows.some((r) => r.own);
}

/**
 * The worker lock is taken by another process: a still queued own row will not be picked up. The
 * running job's own row is `running`, so a second start of the same league leaves it alone.
 */
export async function dropQueuedImport(
	db: Db,
	entry: ImportEntry,
): Promise<void> {
	assertImportEntry(entry);
	await db
		.update(dataImport)
		.set({
			status: "failed",
			error: "interrupted",
			detail: null,
			updatedAt: sql`now()`,
		})
		.where(and(ownRow(entry), eq(dataImport.status, "queued")));
}
