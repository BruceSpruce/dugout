// Generates a coach for every club and a synthetic squad for clubs without a real one (openfootball
// leagues have no squads). Reads clubs and results from the database, makes no network calls.
// Idempotent: a repeated run changes nothing. Clubs with a partial squad are left untouched.
//
// Run:   npm run squads:generate [-- --league en.1|41]   (openfootball code or API-only league id; default: all)
// Needs: DATABASE_URL in .env, leagues loaded with open:load.
// Exit:  0 done, 1 error.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { OPEN_LEAGUES } from "../src/import/openfootball/leagues";
import { loadSynthetic } from "../src/import/synthetic/load";
import { API_ONLY_LEAGUES } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const code = arg("league");
	const all = [...OPEN_LEAGUES, ...API_ONLY_LEAGUES];
	const leagues = code
		? all.filter((l) => l.code === code || String(l.leagueApiId) === code)
		: all;
	if (leagues.length === 0) {
		console.error(
			`Unknown league "${code}". Known: ${OPEN_LEAGUES.map((l) => l.code).join(", ")}, ${API_ONLY_LEAGUES.map((l) => l.leagueApiId).join(", ")}`,
		);
		return 1;
	}

	const conn = postgres(url);
	const db = drizzle(conn, { schema });
	let failed = false;
	try {
		for (const league of leagues) {
			try {
				const r = await loadSynthetic(db, league);
				console.log(
					`${league.code}: coaches=+${r.coaches.inserted}/~${r.coaches.updated} clubs=${r.clubsGenerated} players=+${r.players.inserted}/~${r.players.updated} skipped=${r.skipped}`,
				);
			} catch (e) {
				failed = true;
				console.error(
					`${league.code}: error: ${e instanceof Error ? e.message : String(e)}`,
				);
			}
		}
	} finally {
		await conn.end();
	}
	return failed ? 1 : 0;
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(
			`squads:generate error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
