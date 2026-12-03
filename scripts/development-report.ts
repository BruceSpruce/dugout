// Development spread report (read-only): the career world over several seasons with promotion and
// relegation, without (A) and with (B) player development; gate on the points spread per tier and
// on the immediate relegation of promoted clubs.
//
// Run:   npm run development:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as calibration:report
//        --promotion); the pool groups use their only version.
// Exit:  0 pass, 1 gate failed or error (usage, season not loaded).

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import type { PlayerAttributes } from "../src/engine/attributes";
import {
	buildDevelopmentReport,
	type DevelopmentLeague,
} from "../src/engine/development-report";
import type { CareerLeagueId } from "../src/engine/season-transition";
import type { Tactic } from "../src/engine/tactics";
import { computeTierAttributes } from "../src/engine/tier-strength";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import {
	findCompetitionSeason,
	isSquadSource,
} from "../src/server/engine-input/competition-season";
import { loadSeasonInput } from "../src/server/engine-input/season-input";
import {
	POOL_TIER,
	WORLD_LEAGUES,
	worldSquads,
} from "../src/server/game/world";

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
		const loaded = [];
		for (const { tier, leagueApiId } of WORLD_LEAGUES) {
			const id = await findCompetitionSeason(
				db,
				leagueApiId,
				POOL_SEASON,
				tier === POOL_TIER ? undefined : source,
			);
			const input = id === undefined ? null : await loadSeasonInput(db, id);
			if (!input) {
				console.error(`Season ${leagueApiId}/${POOL_SEASON} not loaded`);
				return 1;
			}
			loaded.push({ ...input, leagueApiId: leagueApiId as CareerLeagueId });
		}
		// One club per player, as in the game; attributes from the source league's tier.
		const clubOf = worldSquads(
			loaded.flatMap((l) =>
				l.players.map((p) => ({
					playerId: p.playerId,
					clubId: p.clubId,
					tier: l.tier,
					minutes: p.minutes,
					rating: p.ratingMinutes,
				})),
			),
			loaded.flatMap((l) => l.clubs),
		);
		const squads = new Map<number, PlayerAttributes[]>();
		const tactics = new Map<number, Tactic>();
		const leagues: DevelopmentLeague[] = [];
		for (const l of loaded) {
			for (const c of l.clubs) squads.set(c.clubId, []);
			for (const p of computeTierAttributes(l.players, l.tier)) {
				if (clubOf.get(p.playerId) === p.clubId) squads.get(p.clubId)?.push(p);
			}
			for (const [clubId, tactic] of l.tactics ?? []) {
				tactics.set(clubId, tactic);
			}
			leagues.push({
				leagueApiId: l.leagueApiId,
				tier: l.tier,
				clubs: l.clubs.map((c) => ({ clubId: c.clubId, name: c.name })),
				model: l.model,
			});
		}

		const ids = [...clubOf.keys()];
		const births = await db.execute<{ id: number; birth_date: string | null }>(
			sql`select id, birth_date::text as birth_date from dugout_player
				where id = any(${`{${ids.join(",")}}`}::int[])`,
		);
		const report = buildDevelopmentReport(
			{
				leagues,
				squads,
				tactics,
				birthDates: new Map(births.map((b) => [Number(b.id), b.birth_date])),
			},
			{ seasons, runs, seed, firstYear: POOL_SEASON },
		);
		const known = births.filter((b) => b.birth_date !== null).length;
		console.log(
			`piłkarzy ${ids.length}, z datą urodzenia ${known}, źródło lig 39–42: ${source ?? "domyślne"}`,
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
