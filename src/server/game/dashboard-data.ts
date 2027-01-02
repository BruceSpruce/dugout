// Loaders and row types shared by the entity dashboards (coach, club): a club's current league,
// its place and form in the table, its matches with the coach ledger and the seasons of its seat.
// Thin SQL, no behaviour of its own; the dashboards put the rows together in pure functions.

import { sql } from "drizzle-orm";

import type { GoalOutcome } from "~/engine/board-goal";
import { CUP_RULES } from "~/engine/cups";
import type { ClubMove } from "~/engine/season-transition";
import type { CupId, PlayoffStage } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { cupIdOf } from "./cup";
import { loadFixtures, loadLeagueResults } from "./load-round-screen";
import { loadSeasonGoals, loadSeasonRatings } from "./load-season";
import {
	buildStandings,
	type FormMatch,
	type FormResult,
	type StandingRow,
	type Standings,
} from "./standings";
import { POOL_TIER } from "./world";

// A player can miss the first leg, so pair fixtures independently of appearances.
export const previousLegJoin = sql`
	left join dugout_fixture prev on gc.stage in ('cup', 'playoff')
		and prev.competition_season_id = f.competition_season_id and prev.round = f.round - 1
		and prev.home_club_id = f.away_club_id and prev.away_club_id = f.home_club_id
	left join dugout_game_result leg on leg.game_id = gc.game_id
		and leg.season_no = gc.season_no and leg.fixture_id = prev.id`;

export type LegScore = { homeGoals: number; awayGoals: number };
export type Aggregate = { for: number; against: number };

export function aggregateOf(match: {
	cup: CupId | null;
	round: number;
	playoffStage: PlayoffStage | null;
	home: boolean;
	firstLeg?: LegScore;
	result: LegScore | null;
}): Aggregate | undefined {
	const { firstLeg, result, cup, playoffStage } = match;
	if (!firstLeg || !result) return undefined;
	const second =
		cup !== null
			? CUP_RULES[cup].legOf(match.round) === 2
			: playoffStage === "semi2" ||
				playoffStage === "final2" ||
				playoffStage === "playout2";
	if (!second) return undefined;
	const home = result.homeGoals + firstLeg.awayGoals;
	const away = result.awayGoals + firstLeg.homeGoals;
	return match.home
		? { for: home, against: away }
		: { for: away, against: home };
}

/** A match of the coach's club with a result in the game (league, play-off or a cup). */
export type ClubMatchRow = {
	seasonNo: number;
	/** The club of the row's side (the club the coach led in the match). */
	clubId: number;
	/** Position of the match in the season (game_coach_match.step, CALENDAR). */
	step: number;
	fixtureId: number;
	/** Goals after 90/120 minutes; a shootout does not change them. */
	goalsFor: number;
	goalsAgainst: number;
	opponentClubId: number;
	opponentName: string;
	stage: "league" | "playoff" | "cup";
	/** The cup of a cup match (competition_season.league_api_id); null for a league or play-off match. */
	cup: CupId | null;
};

/** A row of the coach points ledger with the opponent of the fixture. */
export type LedgerRow = {
	seasonNo: number;
	step: number;
	fixtureId: number;
	/** Expected result of the coach, 0..1. */
	expected: number;
	/** 1 / 0.5 / 0; after a shootout 0.75 / 0.25. */
	score: number;
	delta: number;
	opponentClubId: number;
	opponentName: string;
};

/** A season row (game_coach_season) of a coach at a club, with the tier of its league. */
export type SeasonRow = {
	seasonNo: number;
	/** The coach of the row and his name (empty = unnamed). */
	coachId: number;
	coachName: string;
	leagueApiId: number;
	/** 1 = top flight; pool groups carry POOL_TIER. */
	tier: number;
	competitionName: string;
	/** Null until the season is finished. */
	finalPlace: number | null;
	/** Null until evaluated. */
	outcome: GoalOutcome | null;
	/** Null = stayed. */
	move: ClubMove["kind"] | null;
	goal: string;
};

/** A club in the table of his current league (what FormStrip needs, mirrors the round screen). */
export type TableStanding = {
	position: number;
	/** Clubs in the league. */
	clubs: number;
	form: FormResult[];
	formMatches: FormMatch[];
	next: boolean;
	nextMatch: StandingRow["nextMatch"];
};

/** The league competition of a club in a season of the game. */
export type ClubLeague = {
	competitionSeasonId: number;
	name: string;
	leagueApiId: number;
	/** 1 = top flight, POOL_TIER = pool group. */
	tier: number;
};

/** The league (stage 'league') the club plays in `seasonNo` of the game; null when it plays in none. */
export async function loadClubLeague(
	db: Db,
	gameId: number,
	clubId: number,
	seasonNo: number,
): Promise<ClubLeague | null> {
	const [r] = await db.execute<{
		competition_season_id: number;
		name: string;
		league_api_id: number;
		tier: number | null;
	}>(
		sql`select gc.competition_season_id, cs.name, cs.league_api_id, gc.tier
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = ${clubId} or f.away_club_id = ${clubId})
				)
			order by gc.tier, gc.competition_season_id limit 1`,
	);
	return r
		? {
				competitionSeasonId: r.competition_season_id,
				name: r.name,
				leagueApiId: r.league_api_id,
				tier: r.tier ?? POOL_TIER,
			}
		: null;
}

/**
 * The full standings of the league season of a club (clubs, fixtures, results); with `withPlayers`
 * also the goals and ratings of the competition season, so the scorers and ratings tabs are filled.
 * Null without a league.
 */
export async function loadLeagueStandings(
	db: Db,
	gameId: number,
	input: {
		seasonNo: number;
		league: ClubLeague | null;
		withPlayers?: boolean;
	},
): Promise<Standings | null> {
	if (!input.league) return null;
	const csId = input.league.competitionSeasonId;
	const [clubRows, { fixtures }, results, goals, ratings] = await Promise.all([
		db.execute<{
			club_id: number;
			name: string;
			code: string | null;
			logo_url: string | null;
			country: string | null;
		}>(
			sql`select c.id as club_id, c.name, c.code, c.logo_url, c.country
				from dugout_club c
				where c.id in (
					select home_club_id from dugout_fixture where competition_season_id = ${csId}
					union
					select away_club_id from dugout_fixture where competition_season_id = ${csId}
				)`,
		),
		loadFixtures(db, csId),
		loadLeagueResults(db, gameId, input.seasonNo, csId),
		input.withPlayers
			? loadSeasonGoals(db, gameId, input.seasonNo, csId)
			: Promise.resolve([]),
		input.withPlayers
			? loadSeasonRatings(db, gameId, input.seasonNo, csId)
			: Promise.resolve([]),
	]);
	const played = new Set(results.map((r) => r.fixtureId));
	return buildStandings({
		clubs: clubRows.map((c) => ({
			clubId: c.club_id,
			name: c.name,
			code: c.code,
			logoUrl: c.logo_url,
			country: c.country,
		})),
		fixtures,
		results,
		goals,
		ratings,
		nextFixtures: fixtures
			.filter((f) => !played.has(f.fixtureId))
			.sort(
				(a, b) =>
					a.round - b.round || a.kickoffAt.getTime() - b.kickoffAt.getTime(),
			),
	});
}

/** The club's place and form in the standings (pure); null when the club is not in the table. */
export function tableStandingOf(
	standings: Standings,
	clubId: number,
): TableStanding | null {
	const row = standings.table.all.find((x) => x.clubId === clubId);
	return row
		? {
				position: row.position,
				clubs: standings.table.all.length,
				form: row.form,
				formMatches: row.formMatches,
				next: row.next,
				nextMatch: row.nextMatch,
			}
		: null;
}

/** The club's place and form in the current table of its league (goals are not needed here). */
export async function loadTableStanding(
	db: Db,
	gameId: number,
	input: { clubId: number; seasonNo: number; league: ClubLeague | null },
): Promise<TableStanding | null> {
	const standings = await loadLeagueStandings(db, gameId, input);
	return standings ? tableStandingOf(standings, input.clubId) : null;
}

/**
 * Matches with a result in the game (league, play-offs and League Cup, every season) and their
 * ledger rows, in one query: those of a coach (`coachId`: every club he led, the side = the row's
 * club) or those of a club (`clubId`: by whichever coach). Scores are the game's results (not the
 * fixtures' real-world goals); the step comes from the ledger.
 */
export async function loadMatches(
	db: Db,
	gameId: number,
	by: { coachId: number } | { clubId: number },
): Promise<{ matches: ClubMatchRow[]; ledger: LedgerRow[] }> {
	const rows = await db.execute<{
		season_no: number;
		step: number;
		fixture_id: number;
		club_id: number;
		goals_for: number;
		goals_against: number;
		opponent_id: number;
		opponent_name: string;
		stage: "league" | "playoff" | "cup";
		cup: number | null;
		expected: number;
		score: number;
		delta: number;
	}>(
		sql`select m.season_no, m.step, f.id as fixture_id, m.club_id,
				case when f.home_club_id = m.club_id then r.home_goals else r.away_goals end
					as goals_for,
				case when f.home_club_id = m.club_id then r.away_goals else r.home_goals end
					as goals_against,
				o.id as opponent_id, o.name as opponent_name, gc.stage,
				case when gc.stage = 'cup' then cs.league_api_id end as cup,
				m.expected, m.score, m.delta
			from dugout_game_coach_match m
			join dugout_game_result r on r.game_id = m.game_id and r.season_no = m.season_no
				and r.fixture_id = m.fixture_id
			join dugout_fixture f on f.id = m.fixture_id
			join dugout_game_competition gc on gc.game_id = m.game_id
				and gc.season_no = m.season_no and gc.competition_season_id = f.competition_season_id
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_club o
				on o.id = case when f.home_club_id = m.club_id then f.away_club_id else f.home_club_id end
			where m.game_id = ${gameId}
				and ${"coachId" in by ? sql`m.coach_id = ${by.coachId}` : sql`m.club_id = ${by.clubId}`}`,
	);
	return {
		matches: rows.map((r) => ({
			seasonNo: r.season_no,
			clubId: r.club_id,
			step: r.step,
			fixtureId: r.fixture_id,
			goalsFor: r.goals_for,
			goalsAgainst: r.goals_against,
			opponentClubId: r.opponent_id,
			opponentName: r.opponent_name,
			stage: r.stage,
			cup: r.cup === null ? null : cupIdOf(Number(r.cup)),
		})),
		ledger: rows.map((r) => ({
			seasonNo: r.season_no,
			step: r.step,
			fixtureId: r.fixture_id,
			expected: Number(r.expected),
			score: Number(r.score),
			delta: Number(r.delta),
			opponentClubId: r.opponent_id,
			opponentName: r.opponent_name,
		})),
	};
}

/**
 * Season rows with the game's league competition (name, tier) of each: those of a coach
 * (`coachId`: every club he led, a club he left during a season first) or those of a club
 * (`clubId`: per season the row of the coach who holds it or ended the season with it).
 */
export async function loadSeasons(
	db: Db,
	gameId: number,
	by: { coachId: number } | { clubId: number },
): Promise<SeasonRow[]> {
	const rows = await db.execute<{
		season_no: number;
		coach_id: number;
		coach_name: string;
		league_api_id: number;
		tier: number;
		name: string;
		final_place: number | null;
		outcome: GoalOutcome | null;
		move: ClubMove["kind"] | null;
		goal: string;
	}>(
		sql`select s.season_no, s.coach_id, h.name as coach_name, s.league_api_id, gc.tier, cs.name,
				s.final_place, s.outcome, s.move, s.goal
			from dugout_game_coach_season s
			join dugout_game_coach h on h.id = s.coach_id
			join dugout_game_competition gc
				on gc.game_id = s.game_id and gc.season_no = s.season_no and gc.stage = 'league'
			join dugout_competition_season cs
				on cs.id = gc.competition_season_id and cs.league_api_id = s.league_api_id
			where s.game_id = ${gameId}
				and ${
					"coachId" in by
						? sql`s.coach_id = ${by.coachId}`
						: sql`s.club_id = ${by.clubId} and s.left_position is null`
				}
			order by s.season_no, s.left_position nulls last`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		coachId: r.coach_id,
		coachName: r.coach_name,
		leagueApiId: r.league_api_id,
		tier: r.tier,
		competitionName: r.name,
		finalPlace: r.final_place,
		outcome: r.outcome,
		move: r.move,
		goal: r.goal,
	}));
}
