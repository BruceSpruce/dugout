// Coach points (PRD S-02): per match delta = B x weight x (result - expected), play-off matches
// weighted up, then a little luck and a protection near zero (a coach never goes below zero), start
// points of the AI coaches by their club's table position, ranking of the coach seats.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { careerLeagueOf, isMarketCountry } from "./career-leagues";
import { deriveSeed } from "./live-match";
import {
	MATCH_MODEL,
	type MatchModel,
	outcomeProbabilities,
	type Ratings,
} from "./match";
import { createRng } from "./rng";

/**
 * Parameters of the coach points. To be tuned after playtesting in the game.
 * - base: B in delta = B x w x (result - expected).
 * - tierWeights: weight of a competition tier (1 = PL ... 5 = pool groups).
 * - countryWeight: weight of the country (only England in milestone 1).
 * - rankShare: share of the ranking Elo in the expected result (the rest comes from the goal model).
 * - seedScale: S, the spread of the start table of a tier and the scale of the ranking Elo.
 * - luck: every delta is multiplied by a random factor in 1 - luck .. 1 + luck.
 * - protection: size of the zone near zero, in stakes (B x w) of the match; above 1.375 =
 *   (1 + luck) x PLAYOFF_WEIGHT_FACTOR no loss can take a coach below zero.
 */
export const COACH_POINTS = {
	base: 200,
	tierWeights: { 1: 1, 2: 0.3, 3: 0.1, 4: 0.01, 5: 0.001 } as Record<
		number,
		number
	>,
	countryWeight: 1,
	rankShare: 0.2,
	seedScale: 4000,
	luck: 0.1,
	protection: 3,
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
	let squad = 0.5;
	if (input.homeRatings && input.awayRatings) {
		const p = outcomeProbabilities(
			input.homeRatings,
			input.awayRatings,
			input.model,
		);
		squad = p.home + 0.5 * p.draw;
	}
	const ranking = rankingElo(input.homePoints, input.awayPoints, input.tier);
	return (
		(1 - COACH_POINTS.rankShare) * squad + COACH_POINTS.rankShare * ranking
	);
}

/** Ranking Elo of the points gap (the rankShare part of expectedScore), 0..1. */
function rankingElo(
	points: number,
	opponentPoints: number,
	tier: number,
): number {
	return (
		1 /
		(1 +
			10 **
				(-(points - opponentPoints) /
					(COACH_POINTS.seedScale * matchWeight(tier))))
	);
}

/**
 * Squad part of a stored expected result: the inverse of expectedScore with respect to the Elo
 * part, (expected - rankShare x Elo(points - opponentPoints)) / (1 - rankShare). `points` and
 * `opponentPoints` are the two coaches' points before the match step.
 */
export function squadExpected(input: {
	expected: number;
	points: number;
	opponentPoints: number;
	tier: number;
}): number {
	const elo = rankingElo(input.points, input.opponentPoints, input.tier);
	return (
		(input.expected - COACH_POINTS.rankShare * elo) /
		(1 - COACH_POINTS.rankShare)
	);
}

/**
 * Season result of every coach over the squad part of his expected results: sum of (score -
 * squadExpected) over his league matches (rows with `league`; play-off and cup rows skipped, their
 * deltas still move the points). `rows` = all
 * register rows of the season (two per match, paired by fixtureId), `startPoints` = points at the
 * start of the season per coach (missing = 0), `tiers` = tier of the coach's league. The points
 * before a step are the start points plus the deltas of the earlier steps (floored at 0), as in
 * pointsOfWrite. A row without its opponent row is skipped; a coach without league rows gets 0
 * when he has a start-points entry. Optional `spends` (paid training and transfers) are subtracted from the
 * coach's points before the matches of the first step >= the spend's `step`.
 */
export function seasonSquadResults(input: {
	rows: SquadResultRow[];
	startPoints: Map<number, number>;
	tiers: Map<number, number>;
	spends?: PointsSpend[];
}): Map<number, number> {
	return squadResults(
		input.rows,
		input.startPoints,
		[...input.startPoints.keys()],
		(r) => r.coachId,
		(r) => input.tiers.get(r.coachId),
		input.spends,
	);
}

/**
 * seasonSquadResults per club instead of per coach: each league row counts for the club it was
 * played for (`clubId`), so a club that changed coaches in the season sums the rows of all of
 * them, and the points before a step are still each coach's own. `tiers` = tier of the club's
 * league by club id (the clubs listed get 0 without league rows); `startPoints` per coach.
 */
export function seasonSquadResultsByClub(input: {
	rows: (SquadResultRow & { clubId: number })[];
	startPoints: Map<number, number>;
	tiers: Map<number, number>;
	spends?: PointsSpend[];
}): Map<number, number> {
	return squadResults(
		input.rows,
		input.startPoints,
		[...input.tiers.keys()],
		(r) => r.clubId,
		(r) => input.tiers.get(r.clubId),
		input.spends,
	);
}

/**
 * Points a coach paid (paid training, a player bought) before the matches of position `step`; a
 * negative amount is income (a player sold).
 */
export type PointsSpend = { coachId: number; step: number; amount: number };

type SquadResultRow = {
	fixtureId: number;
	coachId: number;
	step: number;
	expected: number;
	score: number;
	delta: number;
	/** A league match (counted); false = play-off or cup match. */
	league: boolean;
};

function squadResults<R extends SquadResultRow>(
	allRows: R[],
	startPoints: Map<number, number>,
	keys: number[],
	keyOf: (r: R) => number,
	tierOf: (r: R) => number | undefined,
	spends: PointsSpend[] = [],
): Map<number, number> {
	const results = new Map<number, number>();
	for (const key of keys) results.set(key, 0);
	const points = new Map(startPoints);
	const pointsOf = (coachId: number) => Math.max(0, points.get(coachId) ?? 0);
	const byStep = new Map<number, R[]>();
	for (const r of allRows) {
		const list = byStep.get(r.step) ?? [];
		list.push(r);
		byStep.set(r.step, list);
	}
	const pendingSpends = [...spends].sort((a, b) => a.step - b.step);
	let nextSpend = 0;
	for (const step of [...byStep.keys()].sort((a, b) => a - b)) {
		// Spends paid before this step's matches (step <= current) are already off the balance.
		for (
			let sp = pendingSpends[nextSpend];
			sp && sp.step <= step;
			sp = pendingSpends[++nextSpend]
		) {
			points.set(sp.coachId, (points.get(sp.coachId) ?? 0) - sp.amount);
		}
		const rows = byStep.get(step) ?? [];
		const byFixture = new Map<number, R[]>();
		for (const r of rows) {
			const list = byFixture.get(r.fixtureId) ?? [];
			list.push(r);
			byFixture.set(r.fixtureId, list);
		}
		for (const r of rows) {
			if (!r.league) continue;
			const opponent = byFixture
				.get(r.fixtureId)
				?.find((o) => o.coachId !== r.coachId);
			if (!opponent) continue;
			const tier = tierOf(r);
			if (tier === undefined) {
				throw new Error(`coach-points: no tier for coach ${r.coachId}`);
			}
			const squad = squadExpected({
				expected: r.expected,
				points: pointsOf(r.coachId),
				opponentPoints: pointsOf(opponent.coachId),
				tier,
			});
			const key = keyOf(r);
			results.set(key, (results.get(key) ?? 0) + (r.score - squad));
		}
		for (const r of rows) {
			points.set(r.coachId, (points.get(r.coachId) ?? 0) + r.delta);
		}
	}
	return results;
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

/**
 * Points of both coaches for one match before luck and protection (settleDelta); `expected` is the
 * home coach's (the away one gets 1 - expected). Sum = 0.
 */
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

/**
 * The delta a coach really gets: `raw` (matchPoints) x a luck factor, adjusted near zero. Within
 * protection x B x w points the closeness to zero goes from 0 to 1: a loss shrinks by it (to
 * nothing at zero points), a gain grows by a random share of it (up to double). `rolls` are two
 * numbers in [0, 1): the luck and the bonus. The two coaches of a match do not sum to 0.
 */
export function settleDelta(input: {
	raw: number;
	/** The coach's points before the match. */
	points: number;
	tier: number;
	rolls: [number, number];
}): number {
	const [luckRoll, bonusRoll] = input.rolls;
	const luck = 1 + COACH_POINTS.luck * (2 * luckRoll - 1);
	const zone =
		COACH_POINTS.protection * COACH_POINTS.base * matchWeight(input.tier);
	const closeness = Math.min(1, Math.max(0, 1 - input.points / zone));
	const protection = input.raw > 0 ? 1 + closeness * bonusRoll : 1 - closeness;
	return input.raw * luck * protection;
}

/** The two rolls of a coach in a match: the same for every computation of that match. */
function rollsOf(
	seed: number,
	fixtureId: number,
	coachId: number,
): [number, number] {
	const rng = createRng(deriveSeed(seed, fixtureId, coachId));
	return [rng(), rng()];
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

/** A coach of a career as the ranking sorts him. */
export type RankedCoach = {
	coachId: number;
	points: number;
	tier: number;
	clubName: string;
	/** League of his club in the season; null without a club or a league. */
	leagueApiId: number | null;
};

/**
 * The place of every coach in the ranking of a career: rankCoaches over the coaches of the market
 * countries and those without a club, 1..N without gaps; null for a coach of a background league,
 * who has points but no place.
 */
export function rankMarketCoaches(
	rows: readonly RankedCoach[],
): Map<number, number | null> {
	const ranks = rankCoaches(
		rows.filter(
			(r) =>
				r.leagueApiId === null ||
				isMarketCountry(careerLeagueOf(r.leagueApiId).country),
		),
	);
	return new Map(rows.map((r) => [r.coachId, ranks.get(r.coachId) ?? null]));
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
	/**
	 * Tier that weights this match instead of the competition's (a cup match: the higher tier, i.e.
	 * the lower number, of the two clubs' leagues); missing = the tier of competitionSeasonId.
	 */
	tier?: number;
	/** Shootout score; missing = not decided on penalties. */
	penalties?: { home: number; away: number };
	/** Kickoff ratings; missing = the squad part of the expected result is 0.5. */
	ratings?: { home: Ratings; away: Ratings };
};

export type PointsDelta = {
	fixtureId: number;
	coachId: number;
	/** The club the coach led in the match (his side of the fixture). */
	clubId: number;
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
 * missing model = MATCH_MODEL, a missing tier throws unless the match carries its own `tier`). `seed` drives the luck of every delta (one
 * per game and season). Returns the deltas and the points after.
 */
export function pointsOfWrite(input: {
	matches: PointsMatch[];
	seats: Map<number, { coachId: number; points: number }>;
	models: Map<number, MatchModel>;
	tiers: Map<number, number>;
	seed: number;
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
			const tier = m.tier ?? input.tiers.get(m.competitionSeasonId);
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
			const settled = (coachId: number, raw: number, before: number) =>
				settleDelta({
					raw,
					points: before,
					tier,
					rolls: rollsOf(input.seed, m.fixtureId, coachId),
				});
			const homeDelta = settled(home.coachId, d.home, homePoints);
			const awayDelta = settled(away.coachId, d.away, awayPoints);
			deltas.push(
				{
					fixtureId: m.fixtureId,
					coachId: home.coachId,
					clubId: m.homeClubId,
					step,
					expected,
					score,
					delta: homeDelta,
				},
				{
					fixtureId: m.fixtureId,
					coachId: away.coachId,
					clubId: m.awayClubId,
					step,
					expected: 1 - expected,
					score: 1 - score,
					delta: awayDelta,
				},
			);
			points.set(home.coachId, (points.get(home.coachId) ?? 0) + homeDelta);
			points.set(away.coachId, (points.get(away.coachId) ?? 0) + awayDelta);
		}
	}
	return { deltas, points };
}
