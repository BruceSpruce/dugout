// DB layer of the board objective: the goals of a season for every coaching seat, written in the
// transaction that creates the season (createCareer, startSeason), their evaluation with the
// bonuses, in the transaction of the step write that ends the season, and the reads of the player's
// goals for the views. seasonGoalRows, evaluationsOf and goalView are pure; the rules are in
// ~/engine/board-goal.ts.

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import {
	BOARD_GOAL,
	bonusStake,
	evaluateGoal,
	expectedPlaces,
	type GoalId,
	type GoalOutcome,
	goalFor,
	goalLadder,
	seasonBonuses,
	squadScore,
} from "~/engine/board-goal";
import { byCareerLeague } from "~/engine/career-leagues";
import { deriveSeed } from "~/engine/live-match";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
	type ClubMove,
} from "~/engine/season-transition";
import { gameCoachSeason } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadSeasonOutcome, type SeasonOutcome } from "./load-transition";
import {
	loadScorerLists,
	type ScorerBonusPlayer,
	scorerBonusPlayers,
} from "./scorer-bonus";
import {
	blamelessRelegations,
	finalTables,
	playoffResultsOf,
	promotionWinners,
	transitionSeed,
	worldTransitionOf,
} from "./transition";

/** Key of the squad luck, apart from the league ids and the key of the pool-group draw. */
const GOAL_KEY = 0x60a1;

/** Seed of the squad luck in season `seasonNo` (the same on every retry). */
export const goalSeed = (gameId: number, seasonNo: number): number =>
	deriveSeed(gameId, seasonNo, GOAL_KEY);

export type SeasonGoalsInput = {
	/** Clubs of every league of the season, by league api id. */
	leagues: Record<number, number[]>;
	/** Last year's place of every club in its league of the season. */
	previousPlaces: Map<number, number>;
	/** Minutes per player that pick the most used eleven (no entry = 0). */
	minutes: Map<number, number>;
	/** Squad of every club (loadWorldSquads). */
	squads: Map<number, PlayerAttributes[]>;
};

/** An evaluated goal of a coach's season before. */
export type PreviousGoal = {
	leagueApiId: number;
	goal: GoalId;
	outcome: GoalOutcome;
};

export type SeasonGoalRow = {
	coachId: number;
	/** The club the row belongs to (the coach's club when the season starts). */
	clubId: number;
	leagueApiId: number;
	expectedPlace: number;
	goal: GoalId;
	extraGoal: GoalId;
};

/** Minutes per player as his squad carries them (the import): what season 1 uses. */
export function squadMinutes(
	squads: Map<number, PlayerAttributes[]>,
): Map<number, number> {
	return new Map(
		[...squads.values()].flatMap((squad) =>
			squad.map((p): [number, number] => [p.playerId, p.minutes]),
		),
	);
}

/** The goal of a club held by an offer of a summer window (no coach when the goals are set). */
export type HeldClubGoal = Omit<SeasonGoalRow, "coachId">;

/**
 * One row per seat whose club is in a league of the season: the expected place of the club in that
 * league (expectedPlaces over all its clubs) and the goals from it and from the coach's season
 * before (`previousGoals` by coach id); plus, in `held`, the goal of every club of `heldClubIds`
 * without a seat (no season before). Throws for a club without a place of the year before.
 */
export function seasonGoalPlan(
	input: SeasonGoalsInput & {
		seed: number;
		seats: { coachId: number; clubId: number }[];
		previousGoals: Map<number, PreviousGoal>;
		heldClubIds?: ReadonlySet<number>;
	},
): { rows: SeasonGoalRow[]; held: HeldClubGoal[] } {
	const coachOf = new Map(input.seats.map((s) => [s.clubId, s.coachId]));
	const rows: SeasonGoalRow[] = [];
	const held: HeldClubGoal[] = [];
	for (const [leagueApiId, clubIds] of byCareerLeague(input.leagues)) {
		const places = expectedPlaces({
			clubs: clubIds.map((clubId) => {
				const previousPlace = input.previousPlaces.get(clubId);
				if (previousPlace === undefined) {
					throw new Error(`coach-goals: club ${clubId} has no previous place`);
				}
				return {
					clubId,
					score: squadScore(input.squads.get(clubId) ?? [], input.minutes),
					previousPlace,
				};
			}),
			seed: input.seed,
		});
		for (const [clubId, expectedPlace] of places) {
			const coachId = coachOf.get(clubId);
			if (coachId === undefined) {
				if (input.heldClubIds?.has(clubId)) {
					held.push({
						clubId,
						leagueApiId,
						expectedPlace,
						...goalFor({ leagueApiId, expectedPlace }),
					});
				}
				continue;
			}
			rows.push({
				coachId,
				clubId,
				leagueApiId,
				expectedPlace,
				...goalFor({
					leagueApiId,
					expectedPlace,
					previous: input.previousGoals.get(coachId),
				}),
			});
		}
	}
	return { rows, held };
}

/** The coach rows of seasonGoalPlan. */
export function seasonGoalRows(
	input: SeasonGoalsInput & {
		seed: number;
		seats: { coachId: number; clubId: number }[];
		previousGoals: Map<number, PreviousGoal>;
	},
): SeasonGoalRow[] {
	return seasonGoalPlan(input).rows;
}

/** Minutes per player over the appearances of one season of a game (league and play-offs). */
export async function loadSeasonMinutes(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, number>> {
	const rows = await db.execute<{ player_id: number; minutes: number }>(
		sql`select player_id, sum(minutes)::int as minutes from dugout_game_player_match
			where game_id = ${gameId} and season_no = ${seasonNo}
			group by player_id`,
	);
	return new Map(rows.map((r) => [r.player_id, Number(r.minutes)]));
}

/**
 * Writes the goals of season `seasonNo`, one row per employed coach of a club in a league of the
 * season (with that club), from the input and the evaluated goals of the season before (the row
 * the coach finished it with: rows he left during the season are never evaluated). Rows that exist
 * already are left alone. An unemployed coach gets no row. Returns the goals of the clubs of
 * `heldClubIds` that have no coach (clubs held by the human's offers of a summer window), not
 * written: the caller stores them on the offer rows.
 */
export async function assignSeasonGoals(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	input: SeasonGoalsInput & { heldClubIds?: ReadonlySet<number> },
): Promise<HeldClubGoal[]> {
	// Current club: an unemployed coach has no season row.
	const seats = await tx.execute<{ coach_id: number; club_id: number }>(
		sql`select id as coach_id, club_id from dugout_game_coach
			where game_id = ${gameId} and club_id is not null`,
	);
	// A goal that is not evaluated does not count as the season before.
	const previous = await tx.execute<{
		coach_id: number;
		league_api_id: number;
		goal: GoalId;
		outcome: GoalOutcome;
	}>(
		sql`select coach_id, league_api_id, goal, outcome from dugout_game_coach_season
			where game_id = ${gameId} and season_no = ${seasonNo - 1} and outcome is not null
				and left_position is null`,
	);
	const { rows, held } = seasonGoalPlan({
		...input,
		seed: goalSeed(gameId, seasonNo),
		seats: seats.map((s) => ({ coachId: s.coach_id, clubId: s.club_id })),
		previousGoals: new Map(
			previous.map((r) => [
				r.coach_id,
				{ leagueApiId: r.league_api_id, goal: r.goal, outcome: r.outcome },
			]),
		),
	});
	if (rows.length === 0) return held;
	await tx
		.insert(gameCoachSeason)
		.values(rows.map((r) => ({ gameId, seasonNo, ...r })))
		.onConflictDoNothing({
			target: [
				gameCoachSeason.gameId,
				gameCoachSeason.seasonNo,
				gameCoachSeason.coachId,
				gameCoachSeason.clubId,
			],
		});
	return held;
}

/** A season row of a coach as the evaluation reads it, with the club of the row. */
export type EvaluationRow = {
	coachId: number;
	clubId: number;
	leagueApiId: number;
	goal: GoalId;
	extraGoal: GoalId;
	/** Null = not evaluated yet. */
	outcome: GoalOutcome | null;
};

export type SeasonEvaluation = {
	coachId: number;
	clubId: number;
	/** Place in the league table; play-off matches do not change it. */
	finalPlace: number;
	outcome: GoalOutcome;
	/** Null = the club stays in its league. */
	move: ClubMove["kind"] | null;
	goalDelta: number;
	moveDelta: number;
};

/**
 * The evaluation of every row not evaluated yet, from the finished season: the club's place in the
 * final table of its league (finalTables), its move (from `moves`, those of the world's transition:
 * the place alone does not tell it in Spain), the goal outcome and the bonuses in stakes of the
 * league's tier. A promotion from below the direct places counts for the goal like a won promotion
 * play-off; the play-out against relegation does not. A relegation of a club in `blameless`
 * (blamelessRelegations) costs its coach nothing. `points` are the points
 * by coach id before the bonuses (after the season's last matches): a penalty is cut against them.
 * Throws for a row whose club is not in its league's table, or without a tier or points.
 */
export function evaluationsOf(input: {
	outcome: SeasonOutcome;
	rows: EvaluationRow[];
	points: Map<number, number>;
	moves: ClubMove[];
	blameless: ReadonlySet<number>;
}): SeasonEvaluation[] {
	const { fixtures, results, playoffs, clubs, tiers } = input.outcome;
	const tables = finalTables(results, fixtures, clubs);
	const playoffWinners = promotionWinners(playoffResultsOf(playoffs));
	const moveOf = new Map(input.moves.map((m) => [m.clubId, m.kind]));
	return input.rows
		.filter((row) => row.outcome === null)
		.map((row) => {
			const { coachId, clubId, leagueApiId } = row;
			const finalPlace = tables
				.get(leagueApiId)
				?.find((r) => r.clubId === clubId)?.position;
			const tier = tiers.get(leagueApiId);
			const points = input.points.get(coachId);
			if (finalPlace === undefined || tier === undefined) {
				throw new Error(
					`coach-goals: club ${clubId} has no table place in league ${leagueApiId}`,
				);
			}
			if (points === undefined) {
				throw new Error(`coach-goals: coach ${coachId} has no points`);
			}
			const move = moveOf.get(clubId) ?? null;
			const outcome = evaluateGoal({
				leagueApiId,
				goal: row.goal,
				extraGoal: row.extraGoal,
				position: finalPlace,
				wonPlayoff:
					playoffWinners.has(clubId) ||
					move === "promoted" ||
					move === "playoff",
			});
			return {
				coachId,
				clubId,
				finalPlace,
				outcome,
				move,
				...seasonBonuses({
					tier,
					outcome,
					move: input.blameless.has(clubId) ? null : move,
					points,
				}),
			};
		});
}

/**
 * Evaluates the goals of the finished season `seasonNo` inside the transaction of its last step,
 * after the results and the match points: one read of the rows not evaluated yet, one of the season
 * and one update of those rows. `points` as in evaluationsOf. Returns the number of rows evaluated;
 * 0 (and no further reads) without such rows, so a repeated call changes nothing.
 */
export async function evaluateSeasonGoals(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	points: Map<number, number>,
): Promise<number> {
	const rows = await tx.execute<{
		coach_id: number;
		club_id: number;
		league_api_id: number;
		goal: GoalId;
		extra_goal: GoalId;
	}>(
		sql`select s.coach_id, s.club_id, s.league_api_id, s.goal, s.extra_goal
			from dugout_game_coach_season s
			where s.game_id = ${gameId} and s.season_no = ${seasonNo} and s.outcome is null
				and s.left_position is null`,
	);
	if (rows.length === 0) return 0;
	const outcome = await loadSeasonOutcome(tx, gameId, seasonNo);
	const transition = worldTransitionOf(
		outcome,
		transitionSeed(gameId, seasonNo),
	);
	const evaluations = evaluationsOf({
		outcome,
		moves: transition.moves,
		blameless: blamelessRelegations(transition),
		rows: rows.map((r) => ({
			coachId: r.coach_id,
			clubId: r.club_id,
			leagueApiId: r.league_api_id,
			goal: r.goal,
			extraGoal: r.extra_goal,
			outcome: null,
		})),
		points,
	});
	const values = sql.join(
		evaluations.map(
			(e) =>
				sql`(${e.coachId}::int, ${e.clubId}::int, ${e.finalPlace}::int, ${e.outcome}::text, ${e.move}::text, ${e.goalDelta}::float8, ${e.moveDelta}::float8)`,
		),
		sql`, `,
	);
	const updated = await tx.execute(
		sql`update dugout_game_coach_season s
			set final_place = v.final_place, outcome = v.outcome, move = v.move,
				goal_delta = v.goal_delta, move_delta = v.move_delta
			from (values ${values})
				as v(coach_id, club_id, final_place, outcome, move, goal_delta, move_delta)
			where s.game_id = ${gameId} and s.season_no = ${seasonNo} and s.coach_id = v.coach_id
				and s.club_id = v.club_id and s.outcome is null and s.left_position is null
			returning s.coach_id`,
	);
	return updated.length;
}

/** The season row of a coach with the tier of its league, as the views read it. */
export type GoalRecord = {
	seasonNo: number;
	/** The club the row belongs to. */
	clubId: number;
	leagueApiId: number;
	tier: number;
	expectedPlace: number;
	goal: GoalId;
	extraGoal: GoalId;
	/** Null, like `outcome`, before the evaluation. */
	finalPlace: number | null;
	outcome: GoalOutcome | null;
	move: ClubMove["kind"] | null;
	/** Bonus points as stored (a penalty may be cut). */
	goalDelta: number;
	moveDelta: number;
	/** Cup trophy bonuses as stored (League Cup and FA Cup summed; 0 without a trophy). */
	cupDelta: number;
	/** Top-scorer bonus as stored (0 before the season end). */
	scorerDelta: number;
};

/** A goal with its threshold in the league. */
export type GoalTarget = {
	id: GoalId;
	/** The lowest table place that meets the goal. */
	place: number;
	/** A won play-off from below that place meets it too. */
	orPlayoff: boolean;
};

export type GoalView = {
	goal: GoalTarget;
	extraGoal: GoalTarget;
	expectedPlace: number;
	/**
	 * Nominal bonuses of the league in points; a penalty applied at the end of the season may be
	 * smaller (maxPenaltyShare). Null = the league has no such move.
	 */
	bonus: {
		met: number;
		exceeded: number;
		failed: number;
		promoted: number | null;
		relegated: number | null;
	};
	maxPenaltyShare: number;
	/** Null before the evaluation. */
	result: {
		finalPlace: number;
		outcome: GoalOutcome;
		move: ClubMove["kind"] | null;
		/** The bonuses as stored. */
		goalDelta: number;
		moveDelta: number;
		/** A stored penalty is smaller than the nominal one. */
		cut: boolean;
	} | null;
	/** The cup and top-scorer bonuses as stored, present before and after the evaluation. */
	extra: {
		cupDelta: number;
		scorerDelta: number;
		/** The awarded players of the club (loaded only when scorerDelta is not 0). */
		scorers: ScorerBonusPlayer[];
	};
};

/** Float noise allowed between a stored penalty and the nominal one. */
const CUT_TOLERANCE = 1e-9;

/**
 * What the views show of a season row; `scorers` are the awarded players of its club (see
 * scorerBonusPlayers). Throws for a goal that is not on the league's ladder.
 */
export function goalView(
	record: GoalRecord,
	scorers: ScorerBonusPlayer[] = [],
): GoalView {
	const { leagueApiId, finalPlace, outcome, move, goalDelta, moveDelta } =
		record;
	const ladder = goalLadder(leagueApiId);
	const rules = CAREER_RULES[leagueApiId as CareerLeagueId];
	const target = (id: GoalId): GoalTarget => {
		const rung = ladder.find((r) => r.id === id);
		if (!rung) {
			throw new Error(`coach-goals: no goal ${id} in league ${leagueApiId}`);
		}
		return {
			id,
			place: rung.place,
			orPlayoff:
				id !== "title" &&
				rules.playoff !== undefined &&
				rung.place < rules.playoff[1],
		};
	};
	const stake = bonusStake(record.tier);
	const points = {
		met: stake * BOARD_GOAL.bonus.met,
		exceeded: stake * BOARD_GOAL.bonus.exceeded,
		failed: stake * BOARD_GOAL.bonus.failed,
		promoted: stake * BOARD_GOAL.bonus.promoted,
		relegated: stake * BOARD_GOAL.bonus.relegated,
	};
	const isCut = (stored: number, nominal: number) =>
		nominal < 0 && stored - nominal > CUT_TOLERANCE;
	// No penalty at all, not a cut one: blamelessRelegations.
	const blameless =
		moveDelta === 0 &&
		finalPlace !== null &&
		finalPlace <=
			CAREER_LEAGUE_SIZES[leagueApiId as CareerLeagueId] - rules.relegated;
	return {
		goal: target(record.goal),
		extraGoal: target(record.extraGoal),
		expectedPlace: record.expectedPlace,
		bonus: {
			...points,
			promoted:
				rules.promoted > 0 || rules.playoff !== undefined
					? points.promoted
					: null,
			relegated: rules.relegated > 0 ? points.relegated : null,
		},
		maxPenaltyShare: BOARD_GOAL.maxPenaltyShare,
		result:
			outcome === null || finalPlace === null
				? null
				: {
						finalPlace,
						outcome,
						move,
						goalDelta,
						moveDelta,
						cut:
							isCut(goalDelta, points[outcome]) ||
							(move === "relegated" &&
								!blameless &&
								isCut(moveDelta, points.relegated)),
					},
		extra: {
			cupDelta: record.cupDelta,
			scorerDelta: record.scorerDelta,
			scorers,
		},
	};
}

/**
 * The season rows of one coach of the game (default: the human seat; `coachId` picks another),
 * by season; one season only when `seasonNo` is given. Within a season the row he holds (no
 * left_position) comes first, then rows of clubs he left.
 */
export async function loadPlayerGoals(
	db: DbOrTx,
	gameId: number,
	seasonNo?: number,
	coachId?: number,
): Promise<GoalRecord[]> {
	const rows = await db.execute<{
		season_no: number;
		club_id: number;
		league_api_id: number;
		tier: number;
		expected_place: number;
		goal: GoalId;
		extra_goal: GoalId;
		final_place: number | null;
		outcome: GoalOutcome | null;
		move: ClubMove["kind"] | null;
		goal_delta: number;
		move_delta: number;
		cup_delta: number;
		scorer_delta: number;
	}>(
		sql`select s.season_no, s.club_id, s.league_api_id, gc.tier, s.expected_place, s.goal, s.extra_goal,
				s.final_place, s.outcome, s.move, s.goal_delta, s.move_delta,
				s.cup_delta, s.scorer_delta
			from dugout_game_coach h
			join dugout_game_coach_season s on s.game_id = h.game_id and s.coach_id = h.id
			join dugout_game_competition gc
				on gc.game_id = s.game_id and gc.season_no = s.season_no and gc.stage = 'league'
			join dugout_competition_season cs
				on cs.id = gc.competition_season_id and cs.league_api_id = s.league_api_id
			where h.game_id = ${gameId}
					and ${coachId === undefined ? sql`h.is_human` : sql`h.id = ${coachId}`}
				and (${seasonNo ?? null}::int is null or s.season_no = ${seasonNo ?? null}::int)
			order by s.season_no, s.left_position desc nulls first`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		clubId: r.club_id,
		leagueApiId: r.league_api_id,
		tier: r.tier,
		expectedPlace: r.expected_place,
		goal: r.goal,
		extraGoal: r.extra_goal,
		finalPlace: r.final_place,
		outcome: r.outcome,
		move: r.move,
		goalDelta: Number(r.goal_delta),
		moveDelta: Number(r.move_delta),
		cupDelta: Number(r.cup_delta),
		scorerDelta: Number(r.scorer_delta),
	}));
}

/** The club of a season, one per season. */
type SeasonClub = { seasonNo: number; clubId: number };

/** The goal rows of the clubs he finished the seasons with (`clubs`), not of those he left; by season. */
export function finalClubGoals<T extends SeasonClub>(
	goals: readonly T[],
	clubs: readonly SeasonClub[],
): Map<number, T> {
	const clubOf = new Map(clubs.map((c) => [c.seasonNo, c.clubId]));
	return new Map(
		goals
			.filter((r) => r.clubId === clubOf.get(r.seasonNo))
			.map((r) => [r.seasonNo, r]),
	);
}

/** A season row of any coach, as clubMovesOf reads it. */
export type ClubMoveRow = SeasonClub & {
	leftPosition: number | null;
	outcome: GoalOutcome | null;
	move: ClubMove["kind"] | null;
};

/**
 * The move of each of `clubs` from its evaluated season row, whoever coached the club at the end (a
 * row left during the season is never evaluated); a club without such a row is left out. By season.
 */
export function clubMovesOf(
	rows: readonly ClubMoveRow[],
	clubs: readonly SeasonClub[],
): Map<number, { move: ClubMove["kind"] | null }> {
	const evaluated = rows.filter(
		(r) => r.leftPosition === null && r.outcome !== null,
	);
	return new Map(
		[...finalClubGoals(evaluated, clubs)].map(([seasonNo, { move }]) => [
			seasonNo,
			{ move },
		]),
	);
}

/** clubMovesOf for the season rows of the game. */
export async function loadClubMoves(
	db: DbOrTx,
	gameId: number,
	clubs: readonly SeasonClub[],
): Promise<Map<number, { move: ClubMove["kind"] | null }>> {
	if (clubs.length === 0) return new Map();
	const rows = await db.execute<{
		season_no: number;
		club_id: number;
		left_position: number | null;
		outcome: GoalOutcome | null;
		move: ClubMove["kind"] | null;
	}>(
		sql`select s.season_no, s.club_id, s.left_position, s.outcome, s.move
			from dugout_game_coach_season s
			join (values ${sql.join(
				clubs.map((c) => sql`(${c.seasonNo}::int, ${c.clubId}::int)`),
				sql`, `,
			)}) as v(season_no, club_id) on v.season_no = s.season_no and v.club_id = s.club_id
			where s.game_id = ${gameId}`,
	);
	return clubMovesOf(
		rows.map((r) => ({
			seasonNo: r.season_no,
			clubId: r.club_id,
			leftPosition: r.left_position,
			outcome: r.outcome,
			move: r.move,
		})),
		clubs,
	);
}

/** The view of a coach's goal of one season (default: the player's); null without a row. */
export async function loadPlayerGoal(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	coachId?: number,
): Promise<GoalView | null> {
	const [record] = await loadPlayerGoals(db, gameId, seasonNo, coachId);
	if (!record) return null;
	if (record.scorerDelta === 0) return goalView(record);
	const lists = await loadScorerLists(db, gameId, seasonNo);
	return goalView(record, scorerBonusPlayers(lists, record.clubId));
}
