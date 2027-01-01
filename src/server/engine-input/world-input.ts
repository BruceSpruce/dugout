// Engine input of the world reports: the leagues of the career world at season POOL_SEASON, those of
// England (REPORT_LEAGUES) or of the countries asked for (market, transfers and generations: both),
// one club per player as in the game, attributes from the source league's tier, the coaches' tactics
// and birth dates. Read-only.

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import { type CareerCountry, careerLeagueOf } from "~/engine/career-leagues";
import type {
	DevelopmentLeague,
	DevelopmentReportInput,
} from "~/engine/development-report";
import type { CareerLeagueId } from "~/engine/season-transition";
import type { Tactic } from "~/engine/tactics";
import { computeTierAttributes } from "~/engine/tier-strength";
import type { Db } from "~/import/api-football/load";
import { POOL_SEASON } from "~/import/world/england";
import {
	findCompetitionSeason,
	type SquadSource,
} from "~/server/engine-input/competition-season";
import { loadSeasonInput } from "~/server/engine-input/season-input";
import { loadStartPlaces } from "~/server/game/start-places";
import { spanishClubDataOf } from "~/server/game/transition";
import {
	POOL_TIER,
	REPORT_LEAGUES,
	START_COUNTRY,
	WORLD_LEAGUES,
	worldSquads,
} from "~/server/game/world";

export type WorldInput = {
	input: DevelopmentReportInput;
	players: number;
	/** Players with a known birth date. */
	knownBirths: number;
};

/**
 * The world of a career's season 1; `source` picks the version of leagues 39-42 (every other league
 * uses its default version). `countries` (default START_COUNTRY alone) in the order of the registry;
 * with Spain also what its season end needs about the clubs. Throws when a league season is not
 * loaded.
 */
export async function loadWorldInput(
	db: Db,
	source?: SquadSource,
	opts: { countries?: readonly CareerCountry[] } = {},
): Promise<WorldInput> {
	const { countries } = opts;
	const world = countries
		? WORLD_LEAGUES.filter((l) => countries.includes(l.country))
		: REPORT_LEAGUES;
	const loaded = [];
	for (const { country, tier, leagueApiId } of world) {
		const id = await findCompetitionSeason(
			db,
			leagueApiId,
			POOL_SEASON,
			country === START_COUNTRY && tier !== POOL_TIER ? source : undefined,
		);
		const input = id === undefined ? null : await loadSeasonInput(db, id);
		if (!input) {
			throw new Error(`Season ${leagueApiId}/${POOL_SEASON} not loaded`);
		}
		loaded.push({
			...input,
			tier,
			leagueApiId: leagueApiId as CareerLeagueId,
			competitionSeasonId: id as number,
		});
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
		for (const p of computeTierAttributes(
			l.players,
			l.tier,
			l.strengthOffset,
		)) {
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
	const spanishLeagues = loaded.filter(
		(l) => careerLeagueOf(l.leagueApiId).country === "Spain",
	);
	const spanish = spanishLeagues.flatMap((l) => l.clubs);
	return {
		input: {
			leagues,
			squads,
			tactics,
			birthDates: new Map(births.map((b) => [Number(b.id), b.birth_date])),
			...(spanish.length > 0
				? {
						spain: {
							...(await loadSpanishClubData(db, spanish)),
							startPlaces: await loadStartPlaces(db, spanishLeagues),
						},
					}
				: {}),
		},
		players: ids.length,
		knownBirths: births.filter((b) => b.birth_date !== null).length,
	};
}

async function loadSpanishClubData(
	db: Db,
	clubs: { clubId: number; name: string }[],
) {
	const ids = clubs.map((c) => c.clubId);
	const rows = await db.execute<{ id: number; source_key: string | null }>(
		sql`select id, source_key from dugout_club
			where id = any(${`{${ids.join(",")}}`}::int[])`,
	);
	const keys = new Map(rows.map((r) => [Number(r.id), r.source_key]));
	return spanishClubDataOf(
		ids,
		clubs.map((c) => ({ ...c, sourceKey: keys.get(c.clubId) })),
	);
}
