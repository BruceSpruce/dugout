// Engine input of the world reports (development:report, market:report): the English leagues of the
// career world (39-42 and the pool groups, REPORT_LEAGUES) at season POOL_SEASON, one club per player as in the
// game, attributes from the source league's tier, the coaches' tactics and birth dates. Read-only.

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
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
import { POOL_TIER, REPORT_LEAGUES, worldSquads } from "~/server/game/world";

export type WorldInput = {
	input: DevelopmentReportInput;
	players: number;
	/** Players with a known birth date. */
	knownBirths: number;
};

/**
 * The world of a career's season 1; `source` picks the version of leagues 39-42 (the pool groups
 * use their only version). Throws when a league season is not loaded.
 */
export async function loadWorldInput(
	db: Db,
	source?: SquadSource,
): Promise<WorldInput> {
	const loaded = [];
	for (const { tier, leagueApiId } of REPORT_LEAGUES) {
		const id = await findCompetitionSeason(
			db,
			leagueApiId,
			POOL_SEASON,
			tier === POOL_TIER ? undefined : source,
		);
		const input = id === undefined ? null : await loadSeasonInput(db, id);
		if (!input) {
			throw new Error(`Season ${leagueApiId}/${POOL_SEASON} not loaded`);
		}
		loaded.push({
			...input,
			tier,
			leagueApiId: leagueApiId as CareerLeagueId,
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
	return {
		input: {
			leagues,
			squads,
			tactics,
			birthDates: new Map(births.map((b) => [Number(b.id), b.birth_date])),
		},
		players: ids.length,
		knownBirths: births.filter((b) => b.birth_date !== null).length,
	};
}
