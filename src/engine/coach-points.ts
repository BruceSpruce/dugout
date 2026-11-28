// Coach points (PRD S-02): per match delta = B x weight x (result - expected), play-off matches
// weighted up, start points of the AI coaches by their club's table position, ranking of the coach
// seats.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	MATCH_MODEL,
	type MatchModel,
	outcomeProbabilities,
	type Ratings,
} from "./match";

/**
 * Parameters of the coach points. To be tuned after playtesting in the game.
 * - base: B in delta = B x w x (result - expected).
 * - tierWeights: weight of a competition tier (1 = PL ... 5 = pool groups).
 * - countryWeight: weight of the country (only England in milestone 1).
 * - rankShare: share of the ranking Elo in the expected result (the rest comes from the goal model).
 * - seedScale: S, the spread of the start table of a tier and the scale of the ranking Elo.
 */
export const COACH_POINTS = {
	base: 400,
	tierWeights: { 1: 1, 2: 0.3, 3: 0.1, 4: 0.01, 5: 0.001 } as Record<
		number,
		number
	>,
	countryWeight: 1,
	rankShare: 0.2,
	seedScale: 4000,
};

/** Weight of a play-off match relative to a league match of the same tier. */
export const PLAYOFF_WEIGHT_FACTOR = 1.25;
/** Results of a match decided on penalties (instead of 1 / 0). */
export const SHOOTOUT_RESULT = { winner: 0.75, loser: 0.25 };

/** Weight of a match: country weight x weight of the tier. */
export function matchWeight(tier: number): number {
	const w = COACH_POINTS.tierWeights[tier];
	if (w === undefined) throw new Error(`coach-points: unknown tier ${tier}`);
	return COACH_POINTS.countryWeight * w;
}

/**
 * Expected result of the home coach, 0..1: (1 - rankShare) x squad part (P(win) + 0.5 P(draw) from
 * the goal model on the kickoff ratings) + rankShare x ranking Elo of the points gap. Without
 * ratings the squad part is 0.5.
 */
export function expectedScore(input: {
	homeRatings?: Ratings;
	awayRatings?: Ratings;
	model: MatchModel;
	homePoints: number;
	awayPoints: number;
	tier: number;
}): number {
	const w = matchWeight(input.tier);
	let squad = 0.5;
	if (input.homeRatings && input.awayRatings) {
		const p = outcomeProbabilities(
			input.homeRatings,
			input.awayRatings,
			input.model,
		);
		squad = p.home + 0.5 * p.draw;
	}
	const ranking =
		1 /
		(1 +
			10 **
				(-(input.homePoints - input.awayPoints) /
					(COACH_POINTS.seedScale * w)));
	return (
		(1 - COACH_POINTS.rankShare) * squad + COACH_POINTS.rankShare * ranking
	);
}

type MatchScore = {
	homeGoals: number;
	awayGoals: number;
	/** Shootout score; missing = not decided on penalties. */
	penalties?: { home: number; away: number };
};

/**
 * Result of the home side: after a shootout SHOOTOUT_RESULT whatever the goals, else from the
 * goals (after 90 or 120 minutes) 1 win, 0.5 draw, 0 loss.
 */
function resultOf({ homeGoals, awayGoals, penalties }: MatchScore): number {
	if (penalties) {
		return penalties.home > penalties.away
			? SHOOTOUT_RESULT.winner
			: SHOOTOUT_RESULT.loser;
	}
	if (homeGoals > awayGoals) return 1;
	return homeGoals === awayGoals ? 0.5 : 0;
}

/** Points of both coaches for one match; `expected` is the home coach's (the away one gets 1 - expected). Sum = 0. */
export function matchPoints(
	input: MatchScore & {
		expected: number;
		tier: number;
		/** Weight x PLAYOFF_WEIGHT_FACTOR. */
		playoff?: boolean;
	},
): { home: number; away: number } {
	const home =
		COACH_POINTS.base *
		matchWeight(input.tier) *
		(input.playoff ? PLAYOFF_WEIGHT_FACTOR : 1) *
		(resultOf(input) - input.expected);
	return { home, away: -home };
}

/** Start points of an AI coach: seedScale x w x (n + 1 - position) / n (position 1 = champion). */
export function seedPoints(input: {
	tier: number;
	position: number;
	clubs: number;
}): number {
	return (
		(COACH_POINTS.seedScale *
			matchWeight(input.tier) *
			(input.clubs + 1 - input.position)) /
		input.clubs
	);
}

/**
 * Ranks 1..N by points descending; a tie goes to the higher tier (lower number), then the club
 * name, then the coach id, so the order is deterministic.
 */
export function rankCoaches(
	rows: { coachId: number; points: number; tier: number; clubName: string }[],
): Map<number, number> {
	const sorted = [...rows].sort(
		(a, b) =>
			b.points - a.points ||
			a.tier - b.tier ||
			(a.clubName < b.clubName ? -1 : a.clubName > b.clubName ? 1 : 0) ||
			a.coachId - b.coachId,
	);
	return new Map(sorted.map((r, i) => [r.coachId, i + 1]));
}

export type PointsMatch = {
	fixtureId: number;
	competitionSeasonId: number;
	/** World step the match was played in. */
	step: number;
	homeClubId: number;
	awayClubId: number;
	/** Goals after 90 or 120 minutes. */
	homeGoals: number;
	awayGoals: number;
	/** A play-off match (weighted PLAYOFF_WEIGHT_FACTOR). */
	playoff: boolean;
	/** Shootout score; missing = not decided on penalties. */
	penalties?: { home: number; away: number };
	/** Kickoff ratings; missing = the squad part of the expected result is 0.5. */
	ratings?: { home: Ratings; away: Ratings };
};

export type PointsDelta = {
	fixtureId: number;
	coachId: number;
	step: number;
	/** Expected result of this coach (the away coach: 1 - home's). */
	expected: number;
	/** Result of this coach: 1 / 0.5 / 0; after a shootout 0.75 / 0.25. */
	score: number;
	delta: number;
};

/**
 * Pure core of a step write: the matches in order of `step`; within a step every match starts
 * from the points after the previous steps (a coach plays at most once per step, so the order
 * inside a step does not matter). `seats` maps club to coach and the points before the write;
 * a match whose club has no seat is skipped. `models` and `tiers` are per competitionSeasonId (a
 * missing model = MATCH_MODEL, a missing tier throws). Returns the deltas and the points after.
 */
export function pointsOfWrite(input: {
	matches: PointsMatch[];
	seats: Map<number, { coachId: number; points: number }>;
	models: Map<number, MatchModel>;
	tiers: Map<number, number>;
}): { deltas: PointsDelta[]; points: Map<number, number> } {
	const points = new Map<number, number>();
	for (const s of input.seats.values()) points.set(s.coachId, s.points);
	const deltas: PointsDelta[] = [];
	const steps = new Map<number, PointsMatch[]>();
	for (const m of input.matches) {
		const list = steps.get(m.step) ?? [];
		list.push(m);
		steps.set(m.step, list);
	}
	for (const step of [...steps.keys()].sort((a, b) => a - b)) {
		const before = new Map(points);
		for (const m of steps.get(step) ?? []) {
			const home = input.seats.get(m.homeClubId);
			const away = input.seats.get(m.awayClubId);
			if (!home || !away) continue;
			const tier = input.tiers.get(m.competitionSeasonId);
			if (tier === undefined) {
				throw new Error(
					`coach-points: no tier for competition ${m.competitionSeasonId}`,
				);
			}
			const homePoints = before.get(home.coachId) ?? 0;
			const awayPoints = before.get(away.coachId) ?? 0;
			const expected = expectedScore({
				homeRatings: m.ratings?.home,
				awayRatings: m.ratings?.away,
				model: input.models.get(m.competitionSeasonId) ?? MATCH_MODEL,
				homePoints,
				awayPoints,
				tier,
			});
			const d = matchPoints({
				expected,
				homeGoals: m.homeGoals,
				awayGoals: m.awayGoals,
				penalties: m.penalties,
				playoff: m.playoff,
				tier,
			});
			const score = resultOf(m);
			deltas.push(
				{
					fixtureId: m.fixtureId,
					coachId: home.coachId,
					step,
					expected,
					score,
					delta: d.home,
				},
				{
					fixtureId: m.fixtureId,
					coachId: away.coachId,
					step,
					expected: 1 - expected,
					score: 1 - score,
					delta: d.away,
				},
			);
			points.set(home.coachId, (points.get(home.coachId) ?? 0) + d.home);
			points.set(away.coachId, (points.get(away.coachId) ?? 0) + d.away);
		}
	}
	return { deltas, points };
}
