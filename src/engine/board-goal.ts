// Board objective of a season (PRD S-05): the strength of a squad, the expected league place, the
// place of the year before, the goal and the extra goal, their evaluation at the end of the season
// and the one-off point bonuses.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes } from "./attributes";
import { findCareerLeague } from "./career-leagues";
import { bestEleven, lineupStrength } from "./club-strength";
import { COACH_POINTS, matchWeight } from "./coach-points";
import { deriveSeed } from "./live-match";
import { createRng } from "./rng";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
	type ClubMove,
} from "./season-transition";
import {
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "./world-calendar";

/**
 * Parameters of the board objective.
 * - minutesShare: share of the most used eleven in the squad score (the rest is the best eleven).
 * - luck: every squad score is multiplied by a random factor in 1 - luck .. 1 + luck.
 * - previousShare: share of last year's place in the expected place (the rest is the squad place).
 * - bonus: one-off points at the end of a season, in stakes (COACH_POINTS.base x tier weight);
 *   cupWon / faCupWon / copaWon / communityShieldWon / supercopaWon are the trophy bonuses of the
 *   League Cup / FA Cup / Copa del Rey / Community Shield / Supercopa de España winner.
 * - maxPenaltyShare: the penalties of a season take at most this share of the coach's points.
 */
export const BOARD_GOAL = {
	minutesShare: 0.3,
	luck: 0.05,
	previousShare: 0.5,
	bonus: {
		promoted: 5,
		relegated: -5,
		met: 2,
		exceeded: 3,
		failed: -3,
		/** The League Cup winner's coach (cupBonus). */
		cupWon: 3,
		/** The FA Cup winner's coach (cupBonus). */
		faCupWon: 4,
		/** The Copa del Rey winner's coach (cupBonus). */
		copaWon: 7,
		/** The Community Shield winner's coach (cupBonus). */
		communityShieldWon: 1,
		/** The Supercopa de España winner's coach (cupBonus). */
		supercopaWon: 2,
	},
	maxPenaltyShare: 0.5,
};

/** A rung of a goal ladder. */
export type GoalId =
	| "title"
	| "topFour"
	| "promotion"
	| "europe"
	| "playoffs"
	| "topSix"
	| "upperHalf"
	| "midTable"
	| "survival";

/** `place` = the lowest table place that still meets the goal. */
export type GoalRung = { id: GoalId; place: number };

export type GoalOutcome = "failed" | "met" | "exceeded";

const rung = (id: GoalId, place: number): GoalRung => ({ id, place });

/** The last direct promotion place. */
const promotion = (id: CareerLeagueId) =>
	rung("promotion", CAREER_RULES[id].promoted);

/** The last play-off place. */
const playoffs = (id: CareerLeagueId) => {
	const places = CAREER_RULES[id].playoff;
	if (!places) throw new Error(`board-goal: league ${id} has no playoff`);
	return rung("playoffs", places[1]);
};

/** The last safe place: above the relegation places and the play-off against relegation. */
const survival = (id: CareerLeagueId) => {
	const { relegated, playout } = CAREER_RULES[id];
	return rung(
		"survival",
		playout ? playout[0] - 1 : CAREER_LEAGUE_SIZES[id] - relegated,
	);
};

/** The ladder of a Football League division (Championship, League One, League Two). */
const divisionLadder = (id: CareerLeagueId): GoalRung[] => [
	rung("title", 1),
	promotion(id),
	playoffs(id),
	rung("upperHalf", 12),
	rung("midTable", 17),
	survival(id),
];

const POOL_LADDER: GoalRung[] = [
	rung("title", 1),
	rung("topSix", 6),
	rung("upperHalf", 12),
	rung("midTable", 18),
];

/** Primera Federación (tier 3): one direct promotion, so the title is that rung. */
const primeraFederacion = (id: CareerLeagueId): GoalRung[] => [
	rung("title", 1),
	playoffs(id),
	rung("upperHalf", 10),
	rung("midTable", 13),
	survival(id),
];

/** Segunda Federación (tier 4), with a play-off against relegation. */
const segundaFederacion = (id: CareerLeagueId): GoalRung[] => [
	rung("title", 1),
	playoffs(id),
	rung("upperHalf", 9),
	survival(id),
];

/** A Spanish pool group: nobody goes down. */
const spanishPool = (id: CareerLeagueId): GoalRung[] => [
	rung("title", 1),
	promotion(id),
	rung("upperHalf", 9),
	rung("midTable", 14),
];

/**
 * A league of the background: nobody goes down, so the last rung is a place at about three quarters
 * of the table. `europe` = its last European place.
 */
const backgroundLadder = (id: CareerLeagueId, europe: number): GoalRung[] => {
	const size = CAREER_LEAGUE_SIZES[id];
	return [
		rung("title", 1),
		...(europe > 4 ? [rung("topFour", 4)] : []),
		rung("europe", europe),
		rung("upperHalf", size / 2),
		rung("midTable", Math.round(size * 0.75)),
	];
};

const LADDERS: Record<CareerLeagueId, GoalRung[]> = {
	39: [
		rung("title", 1),
		rung("topFour", 4),
		rung("europe", 7),
		rung("upperHalf", 10),
		rung("midTable", 14),
		survival(39),
	],
	40: divisionLadder(40),
	41: divisionLadder(41),
	42: divisionLadder(42),
	900001: POOL_LADDER,
	900002: POOL_LADDER,
	140: [
		rung("title", 1),
		rung("topFour", 4),
		rung("europe", 8),
		rung("upperHalf", 10),
		rung("midTable", 14),
		survival(140),
	],
	141: [
		rung("title", 1),
		promotion(141),
		playoffs(141),
		rung("upperHalf", 11),
		rung("midTable", 16),
		survival(141),
	],
	435: primeraFederacion(435),
	436: primeraFederacion(436),
	875: segundaFederacion(875),
	876: segundaFederacion(876),
	877: segundaFederacion(877),
	878: segundaFederacion(878),
	879: segundaFederacion(879),
	900011: spanishPool(900011),
	900012: spanishPool(900012),
	900013: spanishPool(900013),
	900014: spanishPool(900014),
	900015: spanishPool(900015),
	135: backgroundLadder(135, 6),
	78: backgroundLadder(78, 6),
	61: backgroundLadder(61, 6),
	88: backgroundLadder(88, 4),
	94: backgroundLadder(94, 4),
};

/** The rungs of a league of the career world, hardest first; throws for another league. */
export function goalLadder(leagueApiId: number): GoalRung[] {
	const ladder = LADDERS[leagueApiId as CareerLeagueId];
	if (!ladder) throw new Error(`board-goal: no ladder for ${leagueApiId}`);
	return ladder.map((r) => ({ ...r }));
}

/**
 * Strength of a squad: (1 - minutesShare) x mean overall of the best eleven + minutesShare x mean
 * overall of the 11 players with the most minutes, whatever their positions (on equal minutes the
 * higher overall, then the lower player id). A player without an entry in `minutes` has 0;
 * `PlayerAttributes.minutes` is not read. 0 for an empty squad.
 */
export function squadScore(
	squad: PlayerAttributes[],
	minutes: Map<number, number>,
): number {
	const played = (p: PlayerAttributes) => minutes.get(p.playerId) ?? 0;
	const mostUsed = [...squad]
		.sort(
			(a, b) =>
				played(b) - played(a) ||
				b.overall - a.overall ||
				a.playerId - b.playerId,
		)
		.slice(0, 11);
	return (
		(1 - BOARD_GOAL.minutesShare) * lineupStrength(bestEleven(squad)) +
		BOARD_GOAL.minutesShare * lineupStrength(mostUsed)
	);
}

/** Places 1..N of the items in the order of `compare`, by club id. */
function placesBy<T extends { clubId: number }>(
	items: T[],
	compare: (a: T, b: T) => number,
): Map<number, number> {
	return new Map(
		[...items].sort(compare).map((item, i) => [item.clubId, i + 1]),
	);
}

/**
 * Expected place of every club of one league. Squad place = rank of the score after its luck factor
 * (one per seed and club; `seed` is one per game and season), highest first, then club id. Last
 * year's places are renumbered 1..N (equal ones by club id). Expected place = rank of the weighted
 * sum of both, lowest first, then the squad place, then club id.
 */
export function expectedPlaces(input: {
	clubs: { clubId: number; score: number; previousPlace: number }[];
	seed: number;
}): Map<number, number> {
	const lucky = input.clubs.map((c) => {
		const roll = createRng(deriveSeed(input.seed, c.clubId))();
		return {
			clubId: c.clubId,
			score: c.score * (1 + BOARD_GOAL.luck * (2 * roll - 1)),
		};
	});
	const squad = placesBy(
		lucky,
		(a, b) => b.score - a.score || a.clubId - b.clubId,
	);
	const previous = placesBy(
		input.clubs,
		(a, b) => a.previousPlace - b.previousPlace || a.clubId - b.clubId,
	);
	const mixed = input.clubs.map(({ clubId }) => {
		const squadPlace = squad.get(clubId) as number;
		return {
			clubId,
			squadPlace,
			value:
				(1 - BOARD_GOAL.previousShare) * squadPlace +
				BOARD_GOAL.previousShare * (previous.get(clubId) as number),
		};
	});
	return placesBy(
		mixed,
		(a, b) =>
			a.value - b.value || a.squadPlace - b.squadPlace || a.clubId - b.clubId,
	);
}

/**
 * Last year's place of every club in its league of the new season, 1..N per league: first the clubs
 * relegated into it, then those that stayed, then the promoted ones; within a group by the old
 * place, then the old league id, then the club id. `leagues` and `moves` are those of
 * transitionWorld, `tables` the final tables of the old season (club ids, champion first). Throws
 * for a club without an old place.
 */
export function previousPlacesAfterMoves(input: {
	leagues: Record<number, number[]>;
	tables: Record<number, number[]>;
	moves: ClubMove[];
}): Map<number, number> {
	const old = new Map<number, { league: number; place: number }>();
	for (const [league, table] of Object.entries(input.tables)) {
		table.forEach((clubId, i) => {
			old.set(clubId, { league: Number(league), place: i + 1 });
		});
	}
	const kinds = new Map(input.moves.map((m) => [m.clubId, m.kind]));
	const groupOf = (clubId: number) => {
		const kind = kinds.get(clubId);
		if (kind === undefined) return 1;
		return kind === "relegated" ? 0 : 2;
	};
	const places = new Map<number, number>();
	for (const clubIds of Object.values(input.leagues)) {
		const rows = clubIds.map((clubId) => {
			const before = old.get(clubId);
			if (!before) {
				throw new Error(`board-goal: club ${clubId} has no old table place`);
			}
			return { clubId, group: groupOf(clubId), ...before };
		});
		const ranked = placesBy(
			rows,
			(a, b) =>
				a.group - b.group ||
				a.place - b.place ||
				a.league - b.league ||
				a.clubId - b.clubId,
		);
		for (const [clubId, place] of ranked) places.set(clubId, place);
	}
	return places;
}

/**
 * Whether two seasons were played at the same level: in the same league, in Spain in the same tier
 * (its clubs change their regional group from season to season).
 */
function sameLevel(a: number, b: number): boolean {
	if (a === b) return true;
	const [x, y] = [findCareerLeague(a), findCareerLeague(b)];
	return x?.country === "Spain" && y?.country === "Spain" && x.tier === y.tier;
}

/**
 * The goal of a season: the hardest rung below the title whose place covers the expected place, else
 * the easiest one. After a success (last season met or exceeded, at the same level) one rung harder,
 * still below the title; it does not add up over the seasons. The extra goal is the rung directly
 * above the goal.
 */
export function goalFor(input: {
	leagueApiId: number;
	expectedPlace: number;
	previous?: { leagueApiId: number; goal: GoalId; outcome: GoalOutcome };
}): { goal: GoalId; extraGoal: GoalId } {
	const ladder = goalLadder(input.leagueApiId);
	// Index 0 is the title, never a main goal.
	const covering = ladder.findIndex(
		(r, i) => i > 0 && r.place >= input.expectedPlace,
	);
	let index = covering === -1 ? ladder.length - 1 : covering;
	const { previous } = input;
	if (
		previous &&
		sameLevel(previous.leagueApiId, input.leagueApiId) &&
		previous.outcome !== "failed"
	) {
		index = Math.max(1, index - 1);
	}
	return {
		goal: (ladder[index] as GoalRung).id,
		extraGoal: (ladder[index - 1] as GoalRung).id,
	};
}

/**
 * The evaluation of a season's goals from the league table place (play-off matches do not change
 * it): the title needs place 1, any other rung its place or a promotion won outside it (`wonPlayoff`:
 * a won promotion play-off, or a promotion from a place below the direct ones). Throws for a goal that
 * is not on the league's ladder.
 */
export function evaluateGoal(input: {
	leagueApiId: number;
	goal: GoalId;
	extraGoal: GoalId;
	position: number;
	wonPlayoff: boolean;
}): GoalOutcome {
	const ladder = goalLadder(input.leagueApiId);
	const reached = (id: GoalId) => {
		const target = ladder.find((r) => r.id === id);
		if (!target) {
			throw new Error(
				`board-goal: no goal ${id} in league ${input.leagueApiId}`,
			);
		}
		return (
			input.position <= target.place || (id !== "title" && input.wonPlayoff)
		);
	};
	const main = reached(input.goal);
	if (reached(input.extraGoal)) return "exceeded";
	return main ? "met" : "failed";
}

/** One stake of the season bonuses in a league of `tier`, in points. */
export const bonusStake = (tier: number): number =>
	COACH_POINTS.base * matchWeight(tier);

/** Stakes of the trophy bonus of `cup`. */
function trophyStakes(cup: CupId): number {
	switch (cup) {
		case LEAGUE_CUP_ID:
			return BOARD_GOAL.bonus.cupWon;
		case FA_CUP_ID:
			return BOARD_GOAL.bonus.faCupWon;
		case COPA_DEL_REY_ID:
			return BOARD_GOAL.bonus.copaWon;
		case COMMUNITY_SHIELD_ID:
			return BOARD_GOAL.bonus.communityShieldWon;
		case SUPERCOPA_ID:
			return BOARD_GOAL.bonus.supercopaWon;
	}
}

/**
 * Trophy bonus of the winner's coach of `cup` (League Cup 3 stakes, FA Cup 4, Copa del Rey 7,
 * Community Shield 1, Supercopa 2), in stakes of his league `tier`; no luck and never cut (it is positive).
 */
export const cupBonus = (tier: number, cup: CupId): number =>
	bonusStake(tier) * trophyStakes(cup);

/**
 * The one-off points of a coach at the end of a season, in stakes of the finished season's league
 * tier, without luck: for the goal outcome and for a promotion (direct or by play-off) or a
 * relegation. The negative bonuses together take at most maxPenaltyShare of `points` (before the
 * bonuses) plus the positive ones, so points never go below zero; the move takes its share first,
 * the goal what is left.
 */
export function seasonBonuses(input: {
	tier: number;
	outcome: GoalOutcome;
	move: ClubMove["kind"] | null;
	points: number;
}): { goalDelta: number; moveDelta: number } {
	const stake = bonusStake(input.tier);
	const { bonus } = BOARD_GOAL;
	const goal = stake * bonus[input.outcome];
	const move =
		input.move === null
			? 0
			: stake * (input.move === "relegated" ? bonus.relegated : bonus.promoted);
	let budget =
		BOARD_GOAL.maxPenaltyShare *
		(input.points + Math.max(0, goal) + Math.max(0, move));
	const cut = (raw: number) => {
		if (raw >= 0) return raw;
		// + 0 turns -0 into 0.
		const delta = Math.max(raw, -budget) + 0;
		budget += delta;
		return delta;
	};
	const moveDelta = cut(move);
	const goalDelta = cut(goal);
	return { goalDelta, moveDelta };
}
