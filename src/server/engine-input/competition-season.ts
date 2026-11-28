// Squad versions of one (league, season): a "generated" version (S-14 generator) and an "api"
// version with real squads, ready for new games once it passed calibration (`ready_at`).
// `pickCompetitionSeason` / `pickImportTarget` are pure; `findCompetitionSeason` is the SQL layer.

import { sql } from "drizzle-orm";

import { MATCH_MODEL, type MatchModel } from "~/engine/match";
import type { Db } from "~/import/api-football/load";

export const SQUAD_SOURCES = ["generated", "api"] as const;
export type SquadSource = (typeof SQUAD_SOURCES)[number];

export const isSquadSource = (s: string): s is SquadSource =>
	(SQUAD_SOURCES as readonly string[]).includes(s);

export type SeasonVersion = {
	id: number;
	squadSource: string;
	ready: boolean;
};

/**
 * Id of the version to read in CLI reports. Without `source`: the ready "api" version when there is
 * one, else "generated", else the league's only version (an API-only league before calibration).
 * With `source`: exactly that version. Undefined when it does not exist. The new-game list applies
 * the stricter gate of `leagueRows` (a lone non-ready api version is not offered).
 */
export function pickCompetitionSeason(
	versions: SeasonVersion[],
	source?: SquadSource,
): number | undefined {
	if (source) return versions.find((v) => v.squadSource === source)?.id;
	const readyApi = versions.find((v) => v.squadSource === "api" && v.ready);
	return (
		readyApi?.id ??
		versions.find((v) => v.squadSource === "generated")?.id ??
		(versions.length === 1 ? versions[0]?.id : undefined)
	);
}

/**
 * Version the openfootball loader and the squad generator write to: "generated" when it exists,
 * else the league's only version (the Premier League has just "api"), else a new "generated".
 */
export function pickImportTarget(versions: SeasonVersion[]):
	| SeasonVersion
	| {
			id: undefined;
			squadSource: "generated";
	  } {
	return (
		versions.find((v) => v.squadSource === "generated") ??
		(versions.length === 1 ? versions[0] : undefined) ?? {
			id: undefined,
			squadSource: "generated",
		}
	);
}

/**
 * Calibration gate of an "api" version: ready only when the report passed (exit 0) and every club
 * has a playable squad. `reasons` is empty exactly when `ready`.
 */
export function readyDecision(input: {
	exitCode: number;
	shortSquads: { name: string; players: number }[];
	minSquad: number;
}): { ready: boolean; reasons: string[] } {
	const reasons: string[] = [];
	if (input.exitCode !== 0)
		reasons.push(`calibration did not pass (exit ${input.exitCode})`);
	for (const c of input.shortSquads)
		reasons.push(`${c.name}: ${c.players} players (min ${input.minSquad})`);
	return { ready: reasons.length === 0, reasons };
}

type Reader = Pick<Db, "execute">;

/** Imported (global) versions of a league season; competitions of games are not versions. */
export async function loadSeasonVersions(
	db: Reader,
	league: number,
	season: number,
): Promise<SeasonVersion[]> {
	const rows = await db.execute<{
		id: number;
		squad_source: string;
		ready: boolean;
	}>(
		sql`select id, squad_source, ready_at is not null as ready from dugout_competition_season
			where league_api_id = ${league} and season = ${season} and game_id is null
			order by id`,
	);
	return rows.map((r) => ({
		id: r.id,
		squadSource: r.squad_source,
		ready: r.ready,
	}));
}

/** Id of the version to read (see `pickCompetitionSeason`); undefined when not loaded. */
export async function findCompetitionSeason(
	db: Reader,
	league: number,
	season: number,
	source?: SquadSource,
): Promise<number | undefined> {
	return pickCompetitionSeason(
		await loadSeasonVersions(db, league, season),
		source,
	);
}

/** Clubs of the version's fixtures with fewer than `minSquad` squad members, fewest first. */
export async function loadShortSquads(
	db: Reader,
	competitionSeasonId: number,
	minSquad: number,
): Promise<{ name: string; players: number }[]> {
	const rows = await db.execute<{ name: string; players: number }>(
		sql`with season_clubs as (
				select home_club_id as club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
				union
				select away_club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
			)
			select c.name, count(m.player_id)::int as players
			from season_clubs sc
			join dugout_club c on c.id = sc.club_id
			left join dugout_squad_member m
				on m.competition_season_id = ${competitionSeasonId} and m.club_id = sc.club_id
			group by c.id, c.name
			having count(m.player_id) < ${minSquad}
			order by players, c.name`,
	);
	return rows.map((r) => ({ name: r.name, players: Number(r.players) }));
}

/** Sets (ready) or clears `ready_at` of one "api" version; true when the row was updated. */
export async function setSeasonReady(
	db: Reader,
	competitionSeasonId: number,
	ready: boolean,
): Promise<boolean> {
	const rows = await db.execute<{ id: number }>(
		sql`update dugout_competition_season
			set ready_at = ${ready ? sql`now()` : sql`null`}
			where id = ${competitionSeasonId} and squad_source = 'api'
			returning id`,
	);
	return rows.length > 0;
}

export type SeasonModelParams = {
	strengthBeta: number | null;
	logBaseGoals: number | null;
};

/**
 * Match model of a version: the fitted columns, each falling back to MATCH_MODEL when null;
 * homeAdvantage and drawRho are always the global ones.
 */
export function seasonMatchModel(row: SeasonModelParams): MatchModel {
	return {
		...MATCH_MODEL,
		strengthBeta: row.strengthBeta ?? MATCH_MODEL.strengthBeta,
		logBaseGoals: row.logBaseGoals ?? MATCH_MODEL.logBaseGoals,
	};
}

/** Match model of one version (MATCH_MODEL when the row does not exist or is not fitted). */
export async function loadSeasonMatchModel(
	db: Reader,
	competitionSeasonId: number,
): Promise<MatchModel> {
	const rows = await db.execute<{
		strength_beta: number | null;
		log_base_goals: number | null;
	}>(
		sql`select strength_beta, log_base_goals from dugout_competition_season
			where id = ${competitionSeasonId}`,
	);
	const r = rows[0];
	return seasonMatchModel({
		strengthBeta: r?.strength_beta == null ? null : Number(r.strength_beta),
		logBaseGoals: r?.log_base_goals == null ? null : Number(r.log_base_goals),
	});
}

/** Stores the fitted match model of one version; true when the row was updated. */
export async function saveSeasonMatchModel(
	db: Reader,
	competitionSeasonId: number,
	params: { strengthBeta: number; logBaseGoals: number },
): Promise<boolean> {
	const rows = await db.execute<{ id: number }>(
		sql`update dugout_competition_season
			set strength_beta = ${params.strengthBeta}, log_base_goals = ${params.logBaseGoals}
			where id = ${competitionSeasonId}
			returning id`,
	);
	return rows.length > 0;
}
