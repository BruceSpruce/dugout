// Season-end ranking points for a coach's players in the top 5 scorers (GitHub #40): one scorers
// list per league competition of the game (its tier) and one per cup competition (League Cup,
// FA Cup and Copa del Rey each its own list with its own top 5, weighted as tier 1: owner's decision for #40, "a cup
// has its own scorers list with its own top 5, weighted by the higher league"; a pool scorer in a
// cup's top 5 earns at tier-1 weight like any cup scorer; play-offs and the super cups, a match or
// three each, excluded), scorerAwards per list, each club's award to the coach who led the club the whole
// season (a spell opened before the season or in its summer and not closed within it), summed
// into scorer_delta of his season row. The formula is in ~/engine/scorer-bonus.ts.

import { sql } from "drizzle-orm";

import { CUP_RULES } from "~/engine/cups";
import { scorerAwards } from "~/engine/scorer-bonus";
import { FIRST_LEAGUE_POSITION } from "~/engine/world-calendar";
import type { DbOrTx } from "~/server/db/types";
import { cupIdOf } from "./cup";
import {
	type StandingsFixture,
	type StandingsGoal,
	topScorers,
} from "./standings";

/** The goals of one scorers list and the tier its points are weighted with. */
export type ScorerList = {
	tier: number;
	/** `dugout_competition_season.league_api_id` of the competition (48 League Cup, 45 FA Cup, 143 Copa del Rey). */
	leagueApiId: number;
	fixtures: StandingsFixture[];
	goals: StandingsGoal[];
};

/** A coach who led a club the whole season. */
export type WholeSeasonSeat = { coachId: number; clubId: number };

export type ScorerDelta = { coachId: number; clubId: number; delta: number };

/**
 * scorer_delta of every whole-season seat (0 without awards): the awards of all lists summed per
 * club and given to the club's whole-season coach; a club without one gets nothing.
 */
export function scorerDeltasOf(
	lists: readonly ScorerList[],
	seats: readonly WholeSeasonSeat[],
): ScorerDelta[] {
	const byClub = new Map<number, number>();
	for (const list of lists) {
		const fixtureById = new Map(list.fixtures.map((f) => [f.fixtureId, f]));
		const rows = topScorers(list.goals, fixtureById);
		for (const award of scorerAwards(rows, list.tier)) {
			byClub.set(award.clubId, (byClub.get(award.clubId) ?? 0) + award.points);
		}
	}
	const byKey = new Map<string, ScorerDelta>();
	for (const s of seats) {
		const key = `${s.coachId}:${s.clubId}`;
		if (byKey.has(key)) continue;
		byKey.set(key, {
			coachId: s.coachId,
			clubId: s.clubId,
			delta: byClub.get(s.clubId) ?? 0,
		});
	}
	return [...byKey.values()];
}

/**
 * Sets scorer_delta of the season rows of `seasonNo` inside the transaction of its last step
 * (before the goal evaluation, whose penalty cap reads the points with this bonus). Values are set,
 * never added, so a repeated call changes nothing. Returns the number of rows changed.
 */
export async function awardScorerBonus(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<number> {
	const seatRows = await tx.execute<{ coach_id: number; club_id: number }>(
		sql`select coach_id, club_id from dugout_game_coach_spell
			where game_id = ${gameId}
				and (from_season < ${seasonNo} or (from_season = ${seasonNo} and from_position <= ${FIRST_LEAGUE_POSITION}))
				and (to_season is null or to_season > ${seasonNo})`,
	);
	if (seatRows.length === 0) return 0;
	const lists = await loadScorerLists(tx, gameId, seasonNo);
	const deltas = scorerDeltasOf(
		lists,
		seatRows.map((s) => ({ coachId: s.coach_id, clubId: s.club_id })),
	);
	const values = sql.join(
		deltas.map(
			(d) => sql`(${d.coachId}::int, ${d.clubId}::int, ${d.delta}::float8)`,
		),
		sql`, `,
	);
	const updated = await tx.execute(
		sql`update dugout_game_coach_season s
			set scorer_delta = v.delta
			from (values ${values}) as v(coach_id, club_id, delta)
			where s.game_id = ${gameId} and s.season_no = ${seasonNo} and s.coach_id = v.coach_id
				and s.club_id = v.club_id and s.left_position is null
				and s.scorer_delta is distinct from v.delta
			returning s.coach_id`,
	);
	return updated.length;
}

/** A goal of a league or cup competition of the season, as loadScorerLists reads it. */
export type ScorerGoalRow = {
	competition_season_id: number;
	stage: "league" | "cup";
	tier: number;
	league_api_id: number;
	fixture_id: number;
	round: number;
	home_club_id: number;
	away_club_id: number;
	minute: number;
	side: "home" | "away";
	player_id: number | null;
	player_name: string | null;
};

/**
 * The scorers lists of the goal rows: one per competition (each cup competition its own list,
 * tier 1; a league its tier), in the order of the rows; none for a super cup.
 */
export function scorerListsOf(
	goalRows: readonly ScorerGoalRow[],
): ScorerList[] {
	const lists = new Map<number, ScorerList & { seen: Set<number> }>();
	for (const r of goalRows) {
		if (
			r.stage === "cup" &&
			CUP_RULES[cupIdOf(Number(r.league_api_id))].superCup
		)
			continue;
		let list = lists.get(r.competition_season_id);
		if (!list) {
			list = {
				tier: r.stage === "cup" ? 1 : Number(r.tier),
				leagueApiId: Number(r.league_api_id),
				fixtures: [],
				goals: [],
				seen: new Set(),
			};
			lists.set(r.competition_season_id, list);
		}
		if (!list.seen.has(r.fixture_id)) {
			list.seen.add(r.fixture_id);
			list.fixtures.push({
				fixtureId: r.fixture_id,
				round: r.round,
				homeClubId: r.home_club_id,
				awayClubId: r.away_club_id,
			});
		}
		list.goals.push({
			fixtureId: r.fixture_id,
			minute: r.minute,
			side: r.side,
			playerId: r.player_id,
			playerName: r.player_name,
		});
	}
	return [...lists.values()].map(({ seen: _seen, ...list }) => list);
}

/**
 * The scorers lists of season `seasonNo` of a game: one per league competition and one per cup
 * competition, with the goals of every fixture (scorerListsOf). The write (awardScorerBonus) and
 * the views read the same lists.
 */
export async function loadScorerLists(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<ScorerList[]> {
	const goalRows = await db.execute<ScorerGoalRow>(
		sql`select gc.competition_season_id, gc.stage, gc.tier, cs.league_api_id, f.id as fixture_id, f.round,
				f.home_club_id, f.away_club_id, g.minute, g.side, g.player_id, p.name as player_name
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_goal g on g.fixture_id = f.id
				and g.game_id = gc.game_id and g.season_no = gc.season_no
			left join dugout_player p on p.id = g.player_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
				and gc.stage in ('league', 'cup')
			order by gc.competition_season_id, g.fixture_id, g.seq`,
	);
	return scorerListsOf(goalRows);
}

/** A player of the club in the top 5 of a scorers list, with the points he earned. */
export type ScorerBonusPlayer = {
	playerId: number;
	name: string;
	/** The league of the list (48 League Cup, 45 FA Cup, 143 Copa del Rey). */
	leagueApiId: number;
	rank: number;
	goals: number;
	points: number;
};

/**
 * The awarded players of club `clubId` over all lists: per list its topScorers and scorerAwards,
 * ordered by list order, rank, name. Their points sum to the club's delta in scorerDeltasOf.
 */
export function scorerBonusPlayers(
	lists: readonly ScorerList[],
	clubId: number,
): ScorerBonusPlayer[] {
	return lists.flatMap((list) => {
		const fixtureById = new Map(list.fixtures.map((f) => [f.fixtureId, f]));
		const rows = topScorers(list.goals, fixtureById);
		const rowOf = new Map(rows.map((r) => [r.playerId, r]));
		return scorerAwards(rows, list.tier)
			.filter((a) => a.clubId === clubId)
			.flatMap((a) => {
				const row = rowOf.get(a.playerId);
				if (!row) return [];
				return [
					{
						playerId: a.playerId,
						name: row.name,
						leagueApiId: list.leagueApiId,
						rank: row.rank,
						goals: row.goals,
						points: a.points,
					},
				];
			})
			.sort((x, y) => x.rank - y.rank || x.name.localeCompare(y.name));
	});
}
