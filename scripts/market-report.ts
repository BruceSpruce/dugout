// Coach market rarity report (read-only): the career world, England and Spain, over several seasons
// with both coach windows of every season (S-17 market rules, src/engine/coach-market.ts); prints
// sackings per season in tiers 1-4 (mean, min, max, by reason) and hires by source per country and
// together, the hires across the border and the cup upsets.
//
// Run:   npm run market:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as development:report).
// Exit:  0 pass (mean sackings per season in England 5-10, in Spain 9.3-18.7: the same rate per club),
//        1 gate failed or error.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { MARKET_COUNTRIES } from "../src/engine/career-leagues";
import { buildMarketReport } from "../src/engine/coach-market-report";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import { isSquadSource } from "../src/server/engine-input/competition-season";
import { loadWorldInput } from "../src/server/engine-input/world-input";

const USAGE =
	"Usage: npm run market:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api]";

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
			world = await loadWorldInput(db, source, {
				countries: MARKET_COUNTRIES,
			});
		} catch (e) {
			console.error(e instanceof Error ? e.message : String(e));
			return 1;
		}
		const report = buildMarketReport(world.input, { seasons, runs, seed });
		console.log(
			`piłkarzy ${world.players}, źródło lig 39–42: ${source ?? "domyślne"}, sezon ${POOL_SEASON}`,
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
			`market:report error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
