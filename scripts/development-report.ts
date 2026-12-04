// Development spread report (read-only): the career world over several seasons with promotion and
// relegation, without (A) and with (B) player development; gate on the points spread per tier and
// on the immediate relegation of promoted clubs.
//
// Run:   npm run development:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as calibration:report
//        --promotion); the pool groups use their only version.
// Exit:  0 pass, 1 gate failed or error (usage, season not loaded).

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { buildDevelopmentReport } from "../src/engine/development-report";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import { isSquadSource } from "../src/server/engine-input/competition-season";
import { loadWorldInput } from "../src/server/engine-input/world-input";

const USAGE =
	"Usage: npm run development:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api]";

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const seasons = Number(arg("seasons", "10"));
	const runs = Number(arg("runs", "5"));
	const seed = Number(arg("seed", "1"));
	const source = arg("source");
	if (source !== undefined && !isSquadSource(source)) {
		console.error("--source must be generated or api");
		return 1;
	}
	if (
		!Number.isInteger(seasons) ||
		seasons < 1 ||
		!Number.isInteger(runs) ||
		runs < 1 ||
		!Number.isInteger(seed)
	) {
		console.error(USAGE);
		return 1;
	}

	const conn = postgres(url);
	try {
		const db = drizzle(conn, { schema });
		let world: Awaited<ReturnType<typeof loadWorldInput>>;
		try {
			world = await loadWorldInput(db, source);
		} catch (e) {
			console.error(e instanceof Error ? e.message : String(e));
			return 1;
		}
		const report = buildDevelopmentReport(world.input, {
			seasons,
			runs,
			seed,
			firstYear: POOL_SEASON,
		});
		console.log(
			`piłkarzy ${world.players}, z datą urodzenia ${world.knownBirths}, źródło lig 39–42: ${source ?? "domyślne"}`,
		);
		for (const line of report.lines) console.log(line);
		return report.exitCode;
	} finally {
		await conn.end();
	}
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(
			`development:report error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
