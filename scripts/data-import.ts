// Import process of one career league (season 2024): fetch -> link -> load -> coaches -> calibrate.
// Started detached by the app, or from the terminal, on an existing job row (dugout_data_import).
// Holds WORKER_LOCK for its whole run, so a free lock means no import is alive; a repeated run
// resumes. The API key is read from the database (dugout_data_source) and never printed or logged.
//
// Run:   npm run data:import -- --league 39|40|41|42
// Needs: DATABASE_URL in .env (the app passes it in the environment).
// Exit:  0 done or waiting (quota), 1 otherwise. Prints stages and the result code only.

import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { createClient } from "../src/import/api-football/client";
import { fetchSeason } from "../src/import/api-football/fetch";
import { linkLeagueClubs } from "../src/import/api-football/link-clubs";
import {
	type Db,
	IncompleteDataError,
	loadSeason,
	readSeasonFiles,
} from "../src/import/api-football/load";
import {
	API_LOCK,
	assertHeld,
	isLockHeld,
	LockLostError,
	openLockClient,
	tryLock,
	unlock,
	WORKER_LOCK,
} from "../src/import/api-football/locks";
import {
	dailyBudget,
	parseQuota,
	type Quota,
} from "../src/import/api-football/quota";
import {
	ApiVersionInUseError,
	errorDetail,
} from "../src/import/data-import/errors";
import {
	type ImportDeps,
	type ImportEntry,
	type ImportOutcome,
	type ImportPatch,
	runImport,
} from "../src/import/data-import/run";
import { OPEN_LEAGUES, OPEN_SEASON } from "../src/import/openfootball/leagues";
import { loadSynthetic } from "../src/import/synthetic/load";
import {
	apiVersionInUse,
	claimImport,
	clubsWithoutCoach,
	dropQueuedImport,
	isImportEntry,
	patchImport,
	readApiKey,
	readImport,
	saveQuota,
} from "../src/server/data/imports";
import * as schema from "../src/server/db/schema";
import { calibrateVersion } from "../src/server/engine-input/calibrate-version";
import {
	findCompetitionSeason,
	loadSeasonVersions,
} from "../src/server/engine-input/competition-season";

const DATA_DIR = join(".data", "api-football");
const MIN_INTERVAL_MS = 6500;
const PROGRESS_MS = 1000;
const CALIBRATION_SEASONS = 100;
const CALIBRATION_SEED = 1;

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : undefined;
}

/** assertHeld; a check that cannot run at all means the connection, and so the lock, is gone. */
async function held(lock: postgres.Sql, key: bigint): Promise<void> {
	try {
		await assertHeld(lock, key);
	} catch (e) {
		throw e instanceof LockLostError ? e : new LockLostError(key);
	}
}

function buildDeps(
	db: Db,
	lock: postgres.Sql,
	apiKey: string | null,
	save: (patch: ImportPatch) => Promise<void>,
): ImportDeps {
	let quota: Quota | null = null;
	const source = (e: ImportEntry, s: "generated" | "api") =>
		findCompetitionSeason(db, e.league, e.season, s);

	return {
		apiKey,
		save: async (patch) => {
			await save(patch);
			if (patch.stage) console.log(`stage ${patch.stage}`);
		},
		filesComplete: async (e) => {
			try {
				const files = await readSeasonFiles(
					join(DATA_DIR, String(e.league), String(e.season)),
				);
				const n = 2 + files.playerPages.length;
				await save({ filesDone: n, filesTotal: n });
				return true;
			} catch (err) {
				if (err instanceof IncompleteDataError) return false;
				throw err;
			}
		},
		acquireApiLock: () => tryLock(lock, API_LOCK),
		releaseApiLock: async () => {
			await held(lock, API_LOCK);
			await unlock(lock, API_LOCK);
		},
		checkQuota: async () => {
			// /status is free and allowed with a zero budget.
			const probe = createClient({ apiKey: apiKey ?? "", maxRequests: 0 });
			quota = parseQuota(await probe.get("/status"));
			if (quota) await saveQuota(db, quota);
			return dailyBudget(quota);
		},
		fetch: async (e, budget) => {
			const client = createClient({
				apiKey: apiKey ?? "",
				maxRequests: budget,
				minIntervalMs: MIN_INTERVAL_MS,
			});
			type Progress = { done: number; total: number };
			const progress: { last?: Progress; written?: Progress } = {};
			let writtenAt = 0;
			let spent = 0;
			const write = async (p: Progress) => {
				await held(lock, WORKER_LOCK);
				await held(lock, API_LOCK);
				await save({ filesDone: p.done, filesTotal: p.total });
				progress.written = p;
				writtenAt = Date.now();
				spent = client.spent;
			};
			try {
				const result = await fetchSeason({
					league: e.league,
					season: e.season,
					dataDir: DATA_DIR,
					client,
					onProgress: async (p) => {
						progress.last = p;
						// After a file from the network, else at most once per second.
						if (client.spent > spent || Date.now() - writtenAt >= PROGRESS_MS)
							await write(p);
					},
				});
				if (progress.last && progress.last !== progress.written)
					await write(progress.last);
				return result;
			} finally {
				// Informative only: a failed write must not hide the fetch result.
				if (quota && client.remaining !== null)
					await saveQuota(db, {
						limitDay: quota.limitDay,
						usedToday: Math.max(0, quota.limitDay - client.remaining),
					}).catch(() => {});
			}
		},
		inUse: (e) => apiVersionInUse(db, e.league, e.season),
		ready: async (e) =>
			(await loadSeasonVersions(db, e.league, e.season)).some(
				(v) => v.squadSource === "api" && v.ready,
			),
		assertHeld: () => held(lock, WORKER_LOCK),
		hasGenerated: async (e) => (await source(e, "generated")) !== undefined,
		link: async (e) => {
			await linkLeagueClubs(db, e.league, e.season, DATA_DIR);
		},
		load: async (e) => {
			await loadSeason({
				db,
				league: e.league,
				season: e.season,
				dataDir: DATA_DIR,
			});
		},
		coaches: async (e) => {
			const id = await source(e, "api");
			const league = OPEN_LEAGUES.find((l) => l.leagueApiId === e.league);
			// Regenerates the generated squads in place, so only when a coach is really missing.
			if (id !== undefined && league && (await clubsWithoutCoach(db, id)) > 0)
				await loadSynthetic(db, league);
		},
		calibrate: async (e) => {
			const id = await source(e, "api");
			if (id === undefined) return { kind: "notLoaded" };
			return calibrateVersion(db, {
				competitionSeasonId: id,
				league: e.league,
				season: e.season,
				source: "api",
				fit: true,
				markReady: true,
				seasons: CALIBRATION_SEASONS,
				seed: CALIBRATION_SEED,
				// The calibration takes long enough for a career to start on the version.
				beforeWrite: async () => {
					await held(lock, WORKER_LOCK);
					if (await apiVersionInUse(db, e.league, e.season))
						throw new ApiVersionInUseError();
				},
			});
		},
	};
}

/** Runs the claimed job and stores its outcome; an outcome always comes back. */
async function runClaimed(
	db: Db,
	lock: postgres.Sql,
	entry: ImportEntry,
): Promise<ImportOutcome> {
	const finish = async (o: ImportOutcome) => {
		if (o.status === "failed" && o.error === "lockLost") {
			// Another process that took the lock owns the rows now.
			if (await isLockHeld(db, WORKER_LOCK)) return;
		} else await held(lock, WORKER_LOCK);
		await patchImport(db, entry, {
			status: o.status,
			ready: o.status === "done" ? o.ready : null,
			error: "error" in o ? o.error : null,
			detail: "detail" in o ? o.detail : null,
		});
	};
	const lost: ImportOutcome = {
		status: "failed",
		error: "lockLost",
		detail: null,
	};

	let apiKey: string | null = null;
	let outcome: ImportOutcome;
	try {
		apiKey = await readApiKey(db);
		const deps = buildDeps(db, lock, apiKey, (patch) =>
			patchImport(db, entry, patch),
		);
		outcome = await runImport(entry, deps);
		await finish(outcome);
		return outcome;
	} catch (e) {
		outcome =
			e instanceof LockLostError
				? lost
				: {
						status: "failed",
						error: "internal",
						detail: errorDetail(e, apiKey),
					};
	}
	// Best effort: without a database the row stays running and the free lock marks it interrupted.
	try {
		await finish(outcome);
	} catch (e) {
		if (!(e instanceof LockLostError)) return outcome;
		outcome = lost;
		await finish(outcome).catch(() => {});
	}
	return outcome;
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const entry: ImportEntry = {
		league: Number(arg("league")),
		season: OPEN_SEASON,
	};
	if (!isImportEntry(entry)) {
		console.error("Usage: npm run data:import -- --league 39|40|41|42");
		return 1;
	}

	const lock = openLockClient(url);
	const conn = postgres(url, { onnotice: () => {} });
	const db = drizzle(conn, { schema });
	try {
		const row = await readImport(db, entry);
		if (!row || row.status === "done") {
			console.error("no startable job");
			return 1;
		}
		if (!(await tryLock(lock, WORKER_LOCK))) {
			await dropQueuedImport(db, entry);
			console.error("interrupted");
			return 1;
		}
		if (!(await claimImport(db, entry))) {
			console.error("no startable job");
			return 1;
		}
		const outcome = await runClaimed(db, lock, entry);
		const code = "error" in outcome ? outcome.error : "ready";
		console.log(`${outcome.status} ${code}`);
		return outcome.status === "failed" ? 1 : 0;
	} finally {
		// Closing the connection releases the locks.
		await lock.end({ timeout: 5 }).catch(() => {});
		await conn.end({ timeout: 5 }).catch(() => {});
	}
}

main().then(
	(code) => process.exit(code),
	() => {
		// The message may carry query parameters: only the code is printed.
		console.error("internal");
		process.exit(1);
	},
);
