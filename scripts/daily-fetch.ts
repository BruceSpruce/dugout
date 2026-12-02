// Daily league download (run by the systemd user timer, see scripts/systemd/). Walks
// scripts/league-queue.json in order with today's Free quota: finishes the current league, then
// starts the next. Leagues with `load: true` are loaded into the DB and reported once complete.
//
// Run:   npm run daily:fetch [-- --max-requests 95] [--lock-wait-min 25]
// Lock:  holds the API-Football advisory lock (shared with the app's data import) while it runs; when
//        the app holds it, waits (every 30 s, up to --lock-wait-min) and then exits 75 without
//        touching the state files. Without a reachable database it runs without the lock.
// State: .data/api-football/daily-state.json; one-line status: .data/api-football/daily-status.txt
//        (shown by the Claude Code SessionStart hook); history: .data/api-football/daily.log
// A `load: true` league created by `npm run open:load` is fetched but not loaded until its clubs are
// linked (`npm run api:link-clubs`; `loadBlocked` in the state file, remove it to retry). A loaded
// league is offered to new games only after `calibration:report --source api --mark-ready` passes.

import { spawnSync } from "node:child_process";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { createClient } from "../src/import/api-football/client";
import {
	type DailyState,
	type QueueEntry,
	runDaily,
	statusLine,
} from "../src/import/api-football/daily";
import { fetchSeason } from "../src/import/api-football/fetch";
import { isApiLoadBlocked } from "../src/import/api-football/load";
import {
	API_LOCK,
	openLockClient,
	tryLock,
	unlock,
} from "../src/import/api-football/locks";
import { dailyBudget, parseQuota } from "../src/import/api-football/quota";
import * as schema from "../src/server/db/schema";

const DATA_DIR = join(".data", "api-football");
const STATE_FILE = join(DATA_DIR, "daily-state.json");
const STATUS_FILE = join(DATA_DIR, "daily-status.txt");
const LOG_FILE = join(DATA_DIR, "daily.log");
const EX_TEMPFAIL = 75;
const LOCK_RETRY_MS = 30_000;
const DB_WAIT_MS = 15_000;

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

async function readState(): Promise<DailyState> {
	try {
		return JSON.parse(await readFile(STATE_FILE, "utf8")) as DailyState;
	} catch {
		return {};
	}
}

function npm(script: string, e: QueueEntry): number {
	const r = spawnSync(
		"npm",
		[
			"run",
			"--silent",
			script,
			"--",
			"--league",
			String(e.league),
			"--season",
			String(e.season),
		],
		{ stdio: "inherit" },
	);
	return r.status ?? 1;
}

function loadAndReport(e: QueueEntry): Promise<number> {
	spawnSync("docker", ["start", "dugout-postgres"], { stdio: "ignore" });
	if (npm("import:load", e) !== 0) return Promise.resolve(1);
	return Promise.resolve(npm("import:report", e));
}

async function loadBlocked(e: QueueEntry): Promise<string | null> {
	const url = process.env.DATABASE_URL;
	if (!url) return null; // the load step reports the missing variable
	spawnSync("docker", ["start", "dugout-postgres"], { stdio: "ignore" });
	const conn = postgres(url);
	try {
		return await isApiLoadBlocked(
			drizzle(conn, { schema }),
			e.league,
			e.season,
		);
	} catch {
		return null; // DB down: let the load step fail and retry tomorrow
	} finally {
		await conn.end();
	}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Held = { conn: ReturnType<typeof openLockClient> } | "busy" | null;

/** Takes API_LOCK, waiting up to `waitMs`. Null = no database (run without the lock). */
async function acquireApiLock(waitMs: number): Promise<Held> {
	const url = process.env.DATABASE_URL;
	if (!url) return null;
	spawnSync("docker", ["start", "dugout-postgres"], { stdio: "ignore" });
	const conn = openLockClient(url);
	try {
		const upBy = Date.now() + DB_WAIT_MS;
		for (;;) {
			try {
				await conn`select 1`;
				break;
			} catch (e) {
				if (Date.now() >= upBy) throw e;
				await sleep(1000);
			}
		}
		const giveUp = Date.now() + waitMs;
		while (!(await tryLock(conn, API_LOCK))) {
			if (Date.now() + LOCK_RETRY_MS > giveUp) {
				await conn.end();
				return "busy";
			}
			await sleep(LOCK_RETRY_MS);
		}
		return { conn };
	} catch {
		await conn.end().catch(() => {});
		return null; // DB down: behave as before, without the lock
	}
}

async function main(): Promise<number> {
	const apiKey = process.env.API_FOOTBALL_KEY;
	if (!apiKey) {
		console.error("Missing API_FOOTBALL_KEY (add it to .env).");
		return 1;
	}
	const waitMin = Number(arg("lock-wait-min", "25"));
	const held = await acquireApiLock(
		(Number.isFinite(waitMin) ? waitMin : 25) * 60_000,
	);
	if (held === "busy") {
		console.error(
			"daily-fetch: API-Football lock is held by the app's data import — try again later.",
		);
		return EX_TEMPFAIL;
	}
	try {
		return await run(apiKey);
	} finally {
		// Release before the process ends: closing the connection drops the lock as well.
		if (held) {
			await unlock(held.conn, API_LOCK).catch(() => {});
			await held.conn.end().catch(() => {});
		}
	}
}

async function run(apiKey: string): Promise<number> {
	const queue = JSON.parse(
		await readFile(join("scripts", "league-queue.json"), "utf8"),
	) as QueueEntry[];
	await mkdir(DATA_DIR, { recursive: true });

	// /status is free; its counter can lag, so keep a margin.
	const probe = createClient({ apiKey, maxRequests: 0 });
	const status = await probe.get("/status");
	const quota = parseQuota(status);
	const maxRequests = dailyBudget(quota, Number(arg("max-requests", "95")));
	console.log(
		`daily-fetch: requests today=${quota?.usedToday}/${quota?.limitDay} budget=${maxRequests}`,
	);

	const client = createClient({ apiKey, maxRequests, minIntervalMs: 6500 });
	const at = new Date();
	const { outcomes, state } = await runDaily(queue, await readState(), {
		client,
		dataDir: DATA_DIR,
		fetchSeason,
		load: loadAndReport,
		loadBlocked,
	});
	await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);

	const line = statusLine(queue, state, outcomes, at, client.spent);
	await writeFile(STATUS_FILE, `${line}\n`);
	const detail = outcomes
		.filter((o) => o.status !== "skipped")
		.map(
			(o) =>
				`${o.name}: ${o.status} req=${o.requested} missing=${o.missing}${o.loadExit === undefined ? "" : ` load/report exit=${o.loadExit}`}${o.loadBlocked ? ` load skipped: ${o.loadBlocked}` : ""}`,
		)
		.join("; ");
	await appendFile(LOG_FILE, `${line}${detail ? ` || ${detail}` : ""}\n`);
	console.log(line);
	if (detail) console.log(detail);
	return 0;
}

main().then(
	(code) => process.exit(code),
	async (e: unknown) => {
		const msg = `daily-fetch error ${new Date().toISOString().slice(0, 16)}Z: ${e instanceof Error ? e.message : String(e)}`;
		console.error(msg);
		try {
			await mkdir(DATA_DIR, { recursive: true });
			await writeFile(STATUS_FILE, `${msg}\n`);
			await appendFile(LOG_FILE, `${msg}\n`);
		} catch {}
		process.exit(1);
	},
);
