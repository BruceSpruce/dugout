// Leagues offered in the new-game screen: a pure aggregate -> row mapping plus one SQL loader.
// One row per (league, season): the ready, playable "api" version (real squads) when there is one,
// else the "generated" version. Running games keep the version they were created on.

import { sql } from "drizzle-orm";

import type { Db } from "~/import/api-football/load";
import { OPEN_LEAGUES } from "~/import/openfootball/leagues";

/** A club counts as having a squad with at least this many squad_member rows in the season. */
export const MIN_SQUAD_SIZE = 11;

export type LeagueAggregate = {
	competitionSeasonId: number;
	leagueApiId: number;
	name: string;
	country: string | null;
	season: number;
	clubCount: number;
	clubsWithSquad: number;
	/** "generated" or "api" (competition_season.squad_source). */
	squadSource: string;
	/** ready_at is set (the api version passed calibration). */
	ready: boolean;
};

export type LeagueRow = {
	competitionSeasonId: number;
	name: string;
	country: string | null;
	season: number;
	clubCount: number;
	playable: boolean;
	/** The offered version has real (API-Football) squads. */
	realSquads: boolean;
};

/** Every club of the season has a squad of at least MIN_SQUAD_SIZE. */
export const isPlayable = (a: LeagueAggregate) =>
	a.clubCount > 0 && a.clubsWithSquad === a.clubCount;

/**
 * Version offered for one (league, season): api when ready and playable, else generated; a lone
 * api version that is not ready is not offered (same gate as `pickCompetitionSeason`).
 */
function offeredVersion(
	versions: LeagueAggregate[],
): LeagueAggregate | undefined {
	return (
		versions.find((v) => v.squadSource === "api" && v.ready && isPlayable(v)) ??
		versions.find((v) => v.squadSource === "generated")
	);
}

/** One row per league season; playable leagues first, then OPEN_LEAGUES order, unknown leagues last by name. */
export function leagueRows(aggregates: LeagueAggregate[]): LeagueRow[] {
	const order = new Map(OPEN_LEAGUES.map((l, i) => [l.leagueApiId, i]));
	const byLeague = new Map<string, LeagueAggregate[]>();
	for (const a of aggregates) {
		const key = `${a.leagueApiId}/${a.season}`;
		byLeague.set(key, [...(byLeague.get(key) ?? []), a]);
	}
	const offered = [...byLeague.values()].flatMap((v) => {
		const o = offeredVersion(v);
		return o ? [o] : [];
	});
	const rows = offered.map((a) => ({
		agg: a,
		row: {
			competitionSeasonId: a.competitionSeasonId,
			name: a.name,
			country: a.country,
			season: a.season,
			clubCount: a.clubCount,
			playable: isPlayable(a),
			realSquads: a.squadSource === "api",
		} satisfies LeagueRow,
	}));
	rows.sort((x, y) => {
		if (x.row.playable !== y.row.playable) return x.row.playable ? -1 : 1;
		const ox = order.get(x.agg.leagueApiId) ?? Number.POSITIVE_INFINITY;
		const oy = order.get(y.agg.leagueApiId) ?? Number.POSITIVE_INFINITY;
		if (ox !== oy) return ox < oy ? -1 : 1;
		return x.row.name.localeCompare(y.row.name) || y.row.season - x.row.season;
	});
	return rows.map((r) => r.row);
}

/**
 * Imported (global) competition seasons with at least one fixture, with club and squad counts (one
 * query). Competitions and fixtures of games are left out.
 */
export async function loadLeagueAggregates(db: Db): Promise<LeagueAggregate[]> {
	const rows = await db.execute<{
		id: number;
		league_api_id: number;
		name: string;
		country: string | null;
		season: number;
		club_count: number;
		clubs_with_squad: number;
		squad_source: string;
		ready: boolean;
	}>(
		sql`with global_seasons as (
				select * from dugout_competition_season where game_id is null
			),
			season_clubs as (
				select f.competition_season_id as cs, f.home_club_id as club_id
				from dugout_fixture f join global_seasons g on g.id = f.competition_season_id
				union
				select f.competition_season_id, f.away_club_id
				from dugout_fixture f join global_seasons g on g.id = f.competition_season_id
			),
			squads as (
				select competition_season_id as cs, club_id, count(*) as n
				from dugout_squad_member group by competition_season_id, club_id
			)
			select s.id, s.league_api_id, s.name, s.country, s.season, s.squad_source,
				s.ready_at is not null as ready,
				count(sc.club_id)::int as club_count,
				count(sq.club_id) filter (where sq.n >= ${MIN_SQUAD_SIZE})::int as clubs_with_squad
			from global_seasons s
			join season_clubs sc on sc.cs = s.id
			left join squads sq on sq.cs = s.id and sq.club_id = sc.club_id
			group by s.id, s.league_api_id, s.name, s.country, s.season, s.squad_source, s.ready_at`,
	);
	return rows.map((r) => ({
		competitionSeasonId: r.id,
		leagueApiId: r.league_api_id,
		name: r.name,
		country: r.country,
		season: r.season,
		clubCount: r.club_count,
		clubsWithSquad: r.clubs_with_squad,
		squadSource: r.squad_source,
		ready: r.ready,
	}));
}

export async function loadLeagues(db: Db): Promise<LeagueRow[]> {
	return leagueRows(await loadLeagueAggregates(db));
}
