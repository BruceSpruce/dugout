// DB layer of the coach points: the start points of a career, in the transaction of a step write
// the ledger (game_coach_match), at the end of a season the goal evaluation (coach-goals.ts), the
// points and the ranking of the seats, and the reads of the ranking views. Thin SQL; the formula is
// in ~/engine/coach-points.ts, the start ranking in world.ts, the view model in ranking.ts.

import { type SQL, sql } from "drizzle-orm";

import { CAREER_COUNTRIES } from "~/engine/career-leagues";
import { pointsOfWrite, rankMarketCoaches } from "~/engine/coach-points";
import { FULL_TIME, playLive } from "~/engine/live-match";
import { CALENDAR } from "~/engine/world-calendar";
import { seasonYearOf } from "~/import/world/england";
import { gameCoachMatch } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadSeasonMatchModel } from "~/server/engine-input/competition-season";
import { evaluateSeasonGoals } from "./coach-goals";
import {
	awardCupBonus,
	CUP_DEFS,
	loadCupCompetitionIds,
	loadCupsPlayedAt,
} from "./cup";
import { leaguesLiteral } from "./load-transition";
import {
	type LiveRowLite,
	previewFinish,
	type RoundFinish,
} from "./match-flow";
import {
	deltaOfClub,
	type PointsFinish,
	pointsInputOf,
	type Ranking,
	type RankingSeatRow,
	rankingOf,
	type SeatRow,
} from "./ranking";
import { awardScorerBonus } from "./scorer-bonus";
import { POOL_TIER, type StartPlace, startPlaces, startRanking } from "./world";

/**
 * Net points of the transfers per coach, a subquery `(coach_id, delta)`: + the income of the players
 * he sold, - the price of the players he bought, - what the user paid to keep players who asked to
 * leave (`kept` requests). `season` narrows the rows by season_no.
 */
export const transferSums = (gameId: number, season: SQL = sql``): SQL =>
	sql`(
		select x.coach_id, sum(x.delta) as delta
		from (
			select buyer_coach_id as coach_id, -price as delta from dugout_game_transfer
			where game_id = ${gameId} ${season}
			union all
			select seller_coach_id, income from dugout_game_transfer
			where game_id = ${gameId} ${season}
			union all
			select coach_id, -cost from dugout_game_leave_request
			where game_id = ${gameId} and decision = 'kept' ${season}
		) x
		group by x.coach_id
	)`;

/** `rank` null = a coach of a background league, who has no place (rankMarketCoaches). */
type RankedSeat = { coachId: number; points: number; rank: number | null };

/** `(id, points, rank)` rows for `update ... from (values ...)`. */
const seatValues = (rows: RankedSeat[]): SQL =>
	sql.join(
		rows.map(
			(r) => sql`(${r.coachId}::int, ${r.points}::float8, ${r.rank}::int)`,
		),
		sql`, `,
	);

/**
 * Start points of every seat of a game (startRanking over the competitions of season 1): sets
 * seed_points, points, rank and prev_rank (no ranks in the background leagues) and stamps
 * game.ranking_seeded_at. Called by
 * createCareer, and at the first step write of a career created before the coach points. Returns
 * the start place of every club (startPlaces), which the goals of season 1 use too.
 */
export async function seedCoachPoints(
	tx: DbOrTx,
	gameId: number,
): Promise<Map<number, StartPlace>> {
	const seats = await tx.execute<{
		coach_id: number;
		club_id: number;
		is_human: boolean;
		club_name: string;
		source_key: string | null;
	}>(
		// Current club: at career creation every coach holds one (nobody is unemployed yet).
		sql`select h.id as coach_id, h.club_id, h.is_human, c.name as club_name, c.source_key
			from dugout_game_coach h
			join dugout_club c on c.id = h.club_id
			where h.game_id = ${gameId}`,
	);
	const fixtures = await tx.execute<{
		competition_season_id: number;
		league_api_id: number;
		tier: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
	}>(
		sql`select gc.competition_season_id, cs.league_api_id, gc.tier, f.home_club_id,
				f.away_club_id, f.home_goals, f.away_goals
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'`,
	);
	const seedSeats = seats.map((s) => ({
		coachId: s.coach_id,
		clubId: s.club_id,
		isHuman: s.is_human,
		clubName: s.club_name,
		sourceKey: s.source_key,
	}));
	const seedFixtures = fixtures.map((f) => ({
		competitionSeasonId: f.competition_season_id,
		leagueApiId: f.league_api_id,
		tier: f.tier,
		homeClubId: f.home_club_id,
		awayClubId: f.away_club_id,
		homeGoals: f.home_goals,
		awayGoals: f.away_goals,
	}));
	const ranked = startRanking(seedSeats, seedFixtures);
	if (ranked.length > 0) {
		await tx.execute(
			sql`update dugout_game_coach h
				set points = v.points, seed_points = v.points, rank = v.rank, prev_rank = v.rank
				from (values ${seatValues(ranked)}) as v(id, points, rank)
				where h.game_id = ${gameId} and h.id = v.id`,
		);
	}
	await tx.execute(
		sql`update dugout_game set ranking_seeded_at = now() where id = ${gameId}`,
	);
	return startPlaces(seedSeats, seedFixtures);
}

/** loadSeats: the play-off competition of the match of club `h.club_id` at a position (null: none). */
function playoffAt(seasonNo: number, position: number | undefined): SQL {
	const rounds = CAREER_COUNTRIES.flatMap((country) => {
		const round =
			position === undefined
				? null
				: CALENDAR.playoffRoundOf(position, country);
		return round === null
			? []
			: [
					sql`(ps.league_api_id = any(${leaguesLiteral(country)}::int[]) and f.round = ${round})`,
				];
	});
	if (rounds.length === 0) return sql`null::int`;
	return sql`(select p.competition_season_id
		from dugout_game_competition p
		join dugout_competition_season ps on ps.id = p.competition_season_id
		join dugout_fixture f on f.competition_season_id = p.competition_season_id
		where p.game_id = g.id and p.season_no = ${seasonNo} and p.stage = 'playoff'
			and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
			and (${sql.join(rounds, sql` or `)})
		order by p.competition_season_id
		limit 1)`;
}

/**
 * Every employed coach of a game (the current coach of each club: the inner join on the club
 * leaves the unemployed out on purpose, they play no matches) with his points, his club's league
 * competition and tier in `seasonNo`, the play-off competition of his club's match at `position`
 * (from the fixtures: in Spain it can hang under another league; null without such a match or
 * without `position`), and whether the game has its start points. Cup rows are never joined (a
 * season has one per cup: they would duplicate the seats); the cup competitions come from
 * loadCupCompetitionIds.
 */
export async function loadSeats(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	position?: number,
) {
	return tx.execute<{
		coach_id: number;
		club_id: number;
		points: number;
		club_name: string;
		competition_season_id: number | null;
		league_api_id: number | null;
		tier: number | null;
		playoff_competition_season_id: number | null;
		seeded: boolean;
	}>(
		// The play-off is a scalar subquery of one row, so it can never repeat a seat.
		sql`select h.id as coach_id, h.club_id, h.points, c.name as club_name,
				w.competition_season_id,
				(select l.league_api_id from dugout_competition_season l
					where l.id = w.competition_season_id) as league_api_id, w.tier,
				${playoffAt(seasonNo, position)} as playoff_competition_season_id,
				g.ranking_seeded_at is not null as seeded
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id
			join dugout_club c on c.id = h.club_id
			left join (
				select distinct f.home_club_id as club_id, gc.competition_season_id, gc.tier
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
					and gc.stage = 'league'
			) w on w.club_id = h.club_id
			where g.id = ${gameId}`,
	);
}

/**
 * pointsInputOf, with the models the row does not carry (older rows) read from their versions.
 * Shared by the step write and the preview, so both compute from the same inputs.
 */
async function loadPointsInput(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	seats: SeatRow[],
	finish: PointsFinish,
) {
	const input = pointsInputOf(
		gameId,
		seasonNo,
		seats,
		finish,
		await loadCupCompetitionIds(db, gameId, seasonNo),
	);
	for (const id of new Set(input.matches.map((m) => m.competitionSeasonId))) {
		if (!input.models.has(id)) {
			input.models.set(id, await loadSeasonMatchModel(db, id));
		}
	}
	return input;
}

/**
 * The user's points for the live match at its end (90, or 120 after extra time), as the step write
 * will compute them: the same input and function for his match alone (the clubs of his league play
 * only once in a write, so their points before it are the stored ones). Null before the end of the
 * match, and in a career without start points yet (the write gives them first).
 */
export async function previewCoachPoints(
	db: DbOrTx,
	row: LiveRowLite,
	score: { home: number; away: number },
): Promise<number | null> {
	const side = row.setup.userSide;
	if (row.status !== "live" || row.minute < FULL_TIME || !side) return null;
	// A knockout match: whether it has ended, and its shootout, come from the replay.
	const knockout = row.setup.knockout
		? playLive(row.setup, row.seed, row.changes, row.minute)
		: null;
	if (knockout && !knockout.finished) return null;
	const seats = await loadSeats(db, row.gameId, row.seasonNo, row.round);
	if (!seats[0]?.seeded) return null;
	const input = await loadPointsInput(
		db,
		row.gameId,
		row.seasonNo,
		seats,
		previewFinish(row, { ...score, penalties: knockout?.outcome?.penalties }),
	);
	return deltaOfClub(input, row.setup[side].clubId);
}

/**
 * The ranking of a game in one query, without the coaches of the background leagues (they have no
 * rank): every seat with its club, tier in the current season, points,
 * points of that season (the ledger and the season's bonuses minus its paid training sessions, plus the net
 * of its transfers) and last match (from the ledger).
 * Null when the game has no seats (no such game).
 */
export async function loadRanking(
	db: DbOrTx,
	gameId: number,
): Promise<Ranking | null> {
	const rows = await db.execute<RankingSeatRow & { season_no: number }>(
		sql`with g as (
				select id, season_no from dugout_game where id = ${gameId}
			)
			select h.id as coach_id, h.name, h.is_human, h.nationality, h.birth_date::text as birth_date,
				h.club_id, c.name as club_name, c.code,
				c.logo_url, h.points, h.rank, h.prev_rank, w.tier,
				coalesce(s.season_points, 0) + coalesce(b.delta, 0) - coalesce(t.cost, 0)
					+ coalesce(x.delta, 0) as season_points,
				l.delta as last_delta, l.expected as last_expected, g.season_no
			from g
			join dugout_game_coach h on h.game_id = g.id
			-- The current club: null for an unemployed coach (no club, no tier).
			left join dugout_club c on c.id = h.club_id
			left join (
				select distinct f.home_club_id as club_id, gc.tier
				from g
				join dugout_game_competition gc on gc.game_id = g.id and gc.season_no = g.season_no
					and gc.stage = 'league'
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			) w on w.club_id = h.club_id
			left join (
				select m.coach_id, sum(m.delta) as season_points
				from g
				join dugout_game_coach_match m on m.game_id = g.id and m.season_no = g.season_no
				group by m.coach_id
			) s on s.coach_id = h.id
			-- One row per club the coach led in the season: zero until the season is evaluated.
			left join (
				select b.coach_id, sum(b.goal_delta + b.move_delta + b.cup_delta + b.scorer_delta) as delta
				from g
				join dugout_game_coach_season b on b.game_id = g.id and b.season_no = g.season_no
				group by b.coach_id
			) b on b.coach_id = h.id
			left join (
				select t.coach_id, sum(t.cost) as cost
				from g
				join dugout_game_training_session t on t.game_id = g.id and t.season_no = g.season_no
				group by t.coach_id
			) t on t.coach_id = h.id
			left join ${transferSums(gameId, sql`and season_no = (select season_no from g)`)} x
				on x.coach_id = h.id
			-- One index probe per seat: the cost stays flat as the ledger grows with the seasons.
			left join lateral (
				select delta, expected
				from dugout_game_coach_match
				where game_id = g.id and coach_id = h.id
				order by season_no desc, step desc
				limit 1
			) l on true`,
	);
	const first = rows[0];
	return first === undefined
		? null
		: rankingOf([...rows], seasonYearOf(first.season_no));
}

/**
 * Points by coach id from the tables: seed_points + the ledger's sum + the bonuses of every season
 * (goal, move, League Cup trophy and top scorers) - the cost of his paid training sessions + the net
 * of his transfers (transferSums), never below zero (the bonuses are cut to that, a session and a
 * purchase need their price, a sum in another order may miss it by a float's rounding). The sums are
 * materialized: for a career younger than the statistics of the tables the planner expects one row and
 * would else compute them again for every coach.
 */
async function loadPointSums(
	tx: DbOrTx,
	gameId: number,
): Promise<Map<number, number>> {
	const sums = await tx.execute<{ coach_id: number; points: number }>(
		sql`with m as materialized (
				select coach_id, sum(delta) as delta from dugout_game_coach_match
				where game_id = ${gameId}
				group by coach_id
			), b as materialized (
				select coach_id, sum(goal_delta + move_delta + cup_delta + scorer_delta) as delta
				from dugout_game_coach_season
				where game_id = ${gameId}
				group by coach_id
			), t as materialized (
				select coach_id, sum(cost) as cost from dugout_game_training_session
				where game_id = ${gameId}
				group by coach_id
			), x as materialized (
				select * from ${transferSums(gameId)} s
			)
			select h.id as coach_id,
				greatest(0, h.seed_points + coalesce(m.delta, 0) + coalesce(b.delta, 0)
					- coalesce(t.cost, 0) + coalesce(x.delta, 0)) as points
			from dugout_game_coach h
			left join m on m.coach_id = h.id
			left join b on b.coach_id = h.id
			left join t on t.coach_id = h.id
			left join x on x.coach_id = h.id
			where h.game_id = ${gameId}`,
	);
	return new Map(sums.map((s) => [s.coach_id, Number(s.points)]));
}

/**
 * The coach points of a step write, inside its transaction (after writeRoundFinish): start points
 * when the game has none, the deltas of every match of the write (pointsOfWrite) appended to the
 * ledger with the club each coach led (on conflict do nothing), at the write that ends the season
 * the top-scorer bonus (awardScorerBonus) and then the goal evaluation and its bonuses (cut
 * against the points after those matches and that bonus), at the write that leaves a cup's
 * final the winner's trophy bonus (awardCupBonus), then rerankCoaches (every coach of the game,
 * the unemployed too), once for the matches and the bonuses. Models come from the row; a
 * competition without one (older rows) is read from its version. Any error rolls the whole step
 * write back.
 */
export async function applyCoachPoints(
	tx: DbOrTx,
	gameId: number,
	finish: RoundFinish,
): Promise<void> {
	const { seasonNo } = finish.from;
	// A write at a play-off position of any country covers that position only.
	const at = finish.from.round;
	let seats = await loadSeats(tx, gameId, seasonNo, at);
	if (seats[0] && !seats[0].seeded) {
		await seedCoachPoints(tx, gameId);
		seats = await loadSeats(tx, gameId, seasonNo, at);
	}
	const { deltas } = pointsOfWrite(
		await loadPointsInput(tx, gameId, seasonNo, seats, finish),
	);
	let inserted = 0;
	if (deltas.length > 0) {
		const added = await tx
			.insert(gameCoachMatch)
			.values(deltas.map((d) => ({ gameId, seasonNo, ...d })))
			.onConflictDoNothing({
				target: [
					gameCoachMatch.gameId,
					gameCoachMatch.seasonNo,
					gameCoachMatch.fixtureId,
					gameCoachMatch.coachId,
				],
			})
			.returning({ coachId: gameCoachMatch.coachId });
		inserted = added.length;
	}
	// The write that leaves a cup's final (two cups can have theirs at one position): the trophy bonus
	// of the winner's coach (before the season-end evaluation, which never touches cup_delta).
	let awarded = 0;
	for (const { cup, round } of await loadCupsPlayedAt(
		tx,
		gameId,
		seasonNo,
		finish.from.round,
	)) {
		if (round !== CUP_DEFS[cup].rounds) continue;
		awarded += await awardCupBonus(
			tx,
			gameId,
			seasonNo,
			cup,
			seats.map((s) => ({
				coachId: s.coach_id,
				clubId: s.club_id,
				tier: s.tier,
			})),
		);
	}
	// The write that ends the season: the top-scorer bonus first, so the goal evaluation's penalty
	// cap (loadPointSums) already counts it.
	const seasonEnd = finish.next.round === CALENDAR.SEASON_END_POSITION;
	const scorers = seasonEnd ? await awardScorerBonus(tx, gameId, seasonNo) : 0;
	const evaluated = seasonEnd
		? await evaluateSeasonGoals(
				tx,
				gameId,
				seasonNo,
				await loadPointSums(tx, gameId),
			)
		: 0;
	// A write that added nothing (all conflicts), awarded and evaluated nothing changes no points:
	// keep the ranks and rank changes.
	if (inserted === 0 && awarded === 0 && scorers === 0 && evaluated === 0)
		return;

	await rerankCoaches(tx, gameId, seasonNo);
}

/**
 * Points and ranks of every coach of a game, employed or not (an unemployed coach keeps his frozen
 * points and is ranked after the employed ones of equal points): prev_rank = rank, points =
 * loadPointSums (summed from the tables, not incremented: a repeated write cannot count anything
 * twice), the new rank (rankMarketCoaches with the tier of the current club's league in `seasonNo`)
 * and best_rank (nextBestRank). A coach of a background league gets his points only: every rank
 * column of his stays null. Used by the step write, the coach windows, the paid training and the transfer
 * windows; all but the first pass `keepPrevRank`, so the rank change shown is the one since before the step write (a new coach's prev_rank = his rank).
 */
export async function rerankCoaches(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	opts: { keepPrevRank?: boolean } = {},
): Promise<void> {
	const coaches = await tx.execute<{
		coach_id: number;
		tier: number | null;
		league_api_id: number | null;
		club_name: string | null;
	}>(
		sql`select h.id as coach_id, w.tier, w.league_api_id, c.name as club_name
			from dugout_game_coach h
			left join dugout_club c on c.id = h.club_id
			left join (
				select distinct f.home_club_id as club_id, gc.tier, cs.league_api_id
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
					and gc.stage = 'league'
			) w on w.club_id = h.club_id
			where h.game_id = ${gameId}`,
	);
	const pointsOf = await loadPointSums(tx, gameId);
	const rows = coaches.map((s) => ({
		coachId: s.coach_id,
		points: pointsOf.get(s.coach_id) ?? 0,
		// An unemployed coach sorts after every tier at equal points.
		tier: s.club_name === null ? POOL_TIER + 1 : (s.tier ?? POOL_TIER),
		clubName: s.club_name ?? "",
		leagueApiId: s.league_api_id,
	}));
	if (rows.length === 0) return;
	const ranks = rankMarketCoaches(rows);
	const ranked = rows.map((r) => ({
		coachId: r.coachId,
		points: r.points,
		rank: ranks.get(r.coachId) ?? null,
	}));
	await tx.execute(
		sql`update dugout_game_coach h
			set prev_rank = ${opts.keepPrevRank ? sql`coalesce(h.prev_rank, v.rank)` : sql`h.rank`},
				points = v.points, rank = v.rank,
				best_rank = case when v.rank is null then null
					else least(coalesce(h.best_rank, v.rank), v.rank) end,
				best_rank_season = case
					when v.rank is null then null
					when h.best_rank is null or v.rank < h.best_rank then ${seasonNo}::int
					else h.best_rank_season end
			from (values ${seatValues(ranked)}) as v(id, points, rank)
			where h.game_id = ${gameId} and h.id = v.id`,
	);
}
