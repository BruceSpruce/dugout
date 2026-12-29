import { sql } from "drizzle-orm";

import { CAREER_LEAGUES } from "~/engine/career-leagues";
import type { DbOrTx } from "~/server/db/types";

/** The record of a club in one completed league season. */
export type LeagueSeasonRecord = {
	seasonNo: number;
	leagueApiId: number;
	clubId: number;
	name: string;
	played: number;
	won: number;
	drawn: number;
	lost: number;
	goalsFor: number;
	goalsAgainst: number;
};

export type AllTimeRow = Omit<
	LeagueSeasonRecord,
	"seasonNo" | "leagueApiId"
> & {
	/** Completed seasons of the club in this league, and how many of them it won. */
	seasons: number;
	titles: number;
	goalDiff: number;
	points: number;
};

export type AllTimeTable = { leagueApiId: number; rows: AllTimeRow[] };

type Sums = Pick<
	AllTimeRow,
	"name" | "won" | "drawn" | "goalsFor" | "goalsAgainst"
>;
const pointsOf = (r: Sums) => 3 * r.won + r.drawn;
const goalDiffOf = (r: Sums) => r.goalsFor - r.goalsAgainst;

/** The order of a league table (buildStandings): points, goal difference, goals, name. */
const byPlace = (a: Sums, b: Sums) =>
	pointsOf(b) - pointsOf(a) ||
	goalDiffOf(b) - goalDiffOf(a) ||
	b.goalsFor - a.goalsFor ||
	a.name.localeCompare(b.name);

/**
 * The all-time table of every league with a completed season, in the order of CAREER_LEAGUES. A
 * club counts in each league only with its seasons there.
 */
export function allTimeTables(
	records: readonly LeagueSeasonRecord[],
): AllTimeTable[] {
	return CAREER_LEAGUES.flatMap(({ leagueApiId }) => {
		const own = records.filter((r) => r.leagueApiId === leagueApiId);
		if (own.length === 0) return [];
		const champions = new Map<number, LeagueSeasonRecord>();
		for (const r of own) {
			const best = champions.get(r.seasonNo);
			if (!best || byPlace(r, best) < 0) champions.set(r.seasonNo, r);
		}
		const clubs = new Map<number, AllTimeRow>();
		for (const r of own) {
			const a = clubs.get(r.clubId) ?? {
				clubId: r.clubId,
				name: r.name,
				seasons: 0,
				titles: 0,
				played: 0,
				won: 0,
				drawn: 0,
				lost: 0,
				goalsFor: 0,
				goalsAgainst: 0,
				goalDiff: 0,
				points: 0,
			};
			a.seasons += 1;
			if (champions.get(r.seasonNo) === r) a.titles += 1;
			a.played += r.played;
			a.won += r.won;
			a.drawn += r.drawn;
			a.lost += r.lost;
			a.goalsFor += r.goalsFor;
			a.goalsAgainst += r.goalsAgainst;
			a.goalDiff += goalDiffOf(r);
			a.points += pointsOf(r);
			clubs.set(r.clubId, a);
		}
		return [{ leagueApiId, rows: [...clubs.values()].sort(byPlace) }];
	});
}

/**
 * The record of every club in every league of the completed seasons (season_no < `beforeSeasonNo`,
 * see completedBefore); play-offs and cups are not league matches.
 */
export async function loadLeagueSeasonRecords(
	db: DbOrTx,
	gameId: number,
	beforeSeasonNo: number,
): Promise<LeagueSeasonRecord[]> {
	const rows = await db.execute<{
		season_no: number;
		league_api_id: number;
		club_id: number;
		name: string;
		played: number;
		won: number;
		drawn: number;
		lost: number;
		goals_for: number;
		goals_against: number;
	}>(
		sql`select s.*, c.name from (
				select r.season_no, cs.league_api_id, side.club_id,
					count(*)::int as played,
					(count(*) filter (where side.gf > side.ga))::int as won,
					(count(*) filter (where side.gf = side.ga))::int as drawn,
					(count(*) filter (where side.gf < side.ga))::int as lost,
					sum(side.gf)::int as goals_for,
					sum(side.ga)::int as goals_against
				from dugout_game_result r
				join dugout_fixture f on f.id = r.fixture_id
				join dugout_game_competition gc on gc.game_id = r.game_id and gc.season_no = r.season_no
					and gc.competition_season_id = f.competition_season_id and gc.stage = 'league'
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				cross join lateral (values
					(f.home_club_id, r.home_goals, r.away_goals),
					(f.away_club_id, r.away_goals, r.home_goals)
				) as side(club_id, gf, ga)
				where r.game_id = ${gameId} and r.season_no < ${beforeSeasonNo}
				group by r.season_no, cs.league_api_id, side.club_id
			) s join dugout_club c on c.id = s.club_id`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		leagueApiId: r.league_api_id,
		clubId: r.club_id,
		name: r.name,
		played: r.played,
		won: r.won,
		drawn: r.drawn,
		lost: r.lost,
		goalsFor: r.goals_for,
		goalsAgainst: r.goals_against,
	}));
}
