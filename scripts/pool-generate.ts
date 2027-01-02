// Generates the leagues of the career world without open data: the English non-league pool (2 groups x
// 24 clubs), the Spanish tiers 3 and 4 (2 x 20 and 5 x 18 clubs, real names) and the Spanish pool
// (5 x 18), with squads, coaches and a double round-robin fixture list (season 2024, "generated"
// version); last the European pool (100 clubs with squads and coaches, no fixtures).
// Deterministic and idempotent: a repeated run changes nothing.
// Reads club names from the database, no network calls.
//
// Run:   npm run pool:generate
// Needs: DATABASE_URL in .env.
// Exit:  0 done, 1 error.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { buildEuropePool, buildPool } from "../src/import/synthetic/pool";
import {
	loadPoolGroup,
	takenClubNames,
} from "../src/import/synthetic/pool-load";
import * as schema from "../src/server/db/schema";

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const conn = postgres(url);
	const db = drizzle(conn, { schema });
	let failed = false;
	try {
		const plans = [...buildPool(await takenClubNames(db)), buildEuropePool()];
		for (const plan of plans) {
			try {
				const r = await loadPoolGroup(db, plan);
				console.log(
					`${plan.group.leagueApiId} ${plan.group.name.en}: clubs=+${r.clubs.inserted}/~${r.clubs.updated} players=+${r.players.inserted}/~${r.players.updated} fixtures=+${r.fixtures.inserted}/~${r.fixtures.updated}`,
				);
			} catch (e) {
				failed = true;
				console.error(
					`${plan.group.leagueApiId}: error: ${e instanceof Error ? e.message : String(e)}`,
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
			`pool:generate error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
