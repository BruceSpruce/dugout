// Prepares the database before the app starts in Docker: applies the migrations and, when a league
// of the open data or a generated group has no squads, loads them (open:load, squads:generate,
// pool:generate; all idempotent). A database that already has them is only migrated. Makes no
// network calls.
//
// Run:   node --import tsx scripts/docker-setup.ts   (from the repository root; see Dockerfile)
// Needs: DATABASE_URL in the environment.
// Exit:  0 ready, 1 error.

import { spawn } from "node:child_process";

import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { OPEN_SEASON } from "../src/import/openfootball/leagues";
import { missingLeagues } from "../src/import/setup/missing";
import * as schema from "../src/server/db/schema";

/** In this order: squads need the clubs, the pool needs the names already taken. */
const LOAD_SCRIPTS = [
	"scripts/openfootball-load.ts",
	"scripts/squads-generate.ts",
	"scripts/pool-generate.ts",
];

/** Message of an error with its cause (a failed query says why only there); never the URL. */
function reason(e: unknown): string {
	if (!(e instanceof Error)) return String(e);
	return e.cause instanceof Error
		? `${e.message}: ${e.cause.message}`
		: e.message;
}

/** Runs a script as its own process; rejects unless it exits with 0. */
function run(script: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["--import", "tsx", script], {
			stdio: "inherit",
		});
		child.on("error", reject);
		child.once("exit", (code, signal) => {
			if (code === 0) resolve();
			else reject(new Error(`${script} failed (${signal ?? `exit ${code}`})`));
		});
	});
}

/** Applies the migrations and returns the leagues that still have to be loaded. */
async function prepare(url: string): Promise<number[]> {
	// The migrator's "already exists" notices are not worth a line in the log.
	const conn = postgres(url, { max: 1, onnotice: () => {} });
	try {
		const db = drizzle(conn, { schema });
		console.log("setup: applying migrations");
		await migrate(db, { migrationsFolder: "drizzle" });
		const { competitionSeason, squadMember } = schema;
		const rows = await db
			.selectDistinct({ leagueApiId: competitionSeason.leagueApiId })
			.from(competitionSeason)
			.innerJoin(
				squadMember,
				eq(squadMember.competitionSeasonId, competitionSeason.id),
			)
			.where(
				and(
					isNull(competitionSeason.gameId),
					eq(competitionSeason.season, OPEN_SEASON),
				),
			);
		return missingLeagues(new Set(rows.map((r) => r.leagueApiId)));
	} finally {
		await conn.end();
	}
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL.");
		return 1;
	}
	const missing = await prepare(url);
	if (missing.length > 0) {
		console.log(`setup: loading open data, missing: ${missing.join(", ")}`);
		for (const script of LOAD_SCRIPTS) {
			console.log(`setup: ${script}`);
			await run(script);
		}
	}
	console.log("setup: ready");
	return 0;
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(`setup error: ${reason(e)}`);
		process.exit(1);
	},
);
