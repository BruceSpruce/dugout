// Links the clubs of the openfootball leagues to API-Football teams by voting over the
// regular-season fixtures in .data/api-football/<league>/<season>/fixtures.json, and writes
// club.api_id, logo_url and code. One transaction per league; idempotent. No network calls.
// A league without a "generated" season version (Premier League: API clubs already) is skipped.
//
// Run:   npm run api:link-clubs [-- --league 140]   (default: all openfootball leagues)
// Needs: DATABASE_URL in .env.
// Exit:  0 linked, 1 error (usage, a league could not be linked one to one).

import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { linkLeagueClubs } from "../src/import/api-football/link-clubs";
import { OPEN_LEAGUES, OPEN_SEASON } from "../src/import/openfootball/leagues";
import * as schema from "../src/server/db/schema";
import { findCompetitionSeason } from "../src/server/engine-input/competition-season";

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
	const only = arg("league");
	const leagues = only
		? OPEN_LEAGUES.filter((l) => String(l.leagueApiId) === only)
		: OPEN_LEAGUES;
	if (leagues.length === 0) {
		console.error(
			`Unknown league "${only}". Known: ${OPEN_LEAGUES.map((l) => l.leagueApiId).join(", ")}`,
		);
		return 1;
	}

	const conn = postgres(url);
	const db = drizzle(conn, { schema });
	let failed = false;
	try {
		for (const league of leagues) {
			const id = league.leagueApiId;
			if (
				(await findCompetitionSeason(db, id, OPEN_SEASON, "generated")) ===
				undefined
			) {
				console.log(`${id} ${league.code}: skipped, no generated version`);
				continue;
			}
			try {
				const r = await linkLeagueClubs(
					db,
					id,
					OPEN_SEASON,
					join(".data", "api-football"),
				);
				const changed = r.links.filter((l) => l.changed).length;
				console.log(
					`${id} ${league.code}: linked ${r.links.length}/${r.clubs}, changed ${changed}`,
				);
				for (const l of r.links)
					console.log(
						`  ${l.name} <-> ${l.apiName} (${l.apiId}${l.code ? `, ${l.code}` : ""})`,
					);
			} catch (e) {
				failed = true;
				console.error(
					`${id} ${league.code}: ${e instanceof Error ? e.message : String(e)}`,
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
			`api:link-clubs error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
