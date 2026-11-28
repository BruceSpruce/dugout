import { describe, expect, it } from "vitest";
import {
	COACH_POINTS,
	expectedScore,
	matchPoints,
	matchWeight,
	PLAYOFF_WEIGHT_FACTOR,
	type PointsMatch,
	pointsOfWrite,
	rankCoaches,
	SHOOTOUT_RESULT,
	seedPoints,
} from "./coach-points";
import { MATCH_MODEL } from "./match";

const eq = { attack: 70, defense: 70 };
const strong = { attack: 82, defense: 82 };
const weak = { attack: 58, defense: 58 };
const base = { model: MATCH_MODEL, homePoints: 0, awayPoints: 0, tier: 1 };

describe("matchWeight", () => {
	it("country weight x tier weight", () => {
		expect(matchWeight(1)).toBe(1);
		expect(matchWeight(2)).toBeCloseTo(0.3, 12);
		expect(matchWeight(5)).toBeCloseTo(0.001, 12);
		expect(() => matchWeight(9)).toThrow();
	});
});

describe("expectedScore", () => {
	it("without ratings and equal points is 0.5", () => {
		expect(expectedScore(base)).toBeCloseTo(0.5, 12);
	});

	it("rankShare 0 gives only the goal model", () => {
		const prev = COACH_POINTS.rankShare;
		COACH_POINTS.rankShare = 0;
		try {
			const e = expectedScore({
				...base,
				homeRatings: eq,
				awayRatings: eq,
				homePoints: 3000,
				awayPoints: 0,
			});
			const e2 = expectedScore({
				...base,
				homeRatings: eq,
				awayRatings: eq,
				homePoints: 0,
				awayPoints: 3000,
			});
			expect(e).toBeCloseTo(e2, 12);
			expect(
				expectedScore({ ...base, homePoints: 3000, awayPoints: 0 }),
			).toBeCloseTo(0.5, 12);
		} finally {
			COACH_POINTS.rankShare = prev;
		}
	});

	it("a higher ranking of the home coach raises the expected result", () => {
		const low = expectedScore({ ...base, homePoints: 0, awayPoints: 2000 });
		const high = expectedScore({ ...base, homePoints: 2000, awayPoints: 0 });
		expect(high).toBeGreaterThan(low);
	});
});

describe("matchPoints", () => {
	it("PRD examples at E = 0.5", () => {
		const pts = (tier: number, h: number, a: number) =>
			matchPoints({ expected: 0.5, homeGoals: h, awayGoals: a, tier });
		expect(pts(1, 1, 0).home).toBeCloseTo(200, 9);
		expect(pts(1, 1, 0).away).toBeCloseTo(-200, 9);
		expect(pts(2, 1, 0).home).toBeCloseTo(60, 9);
		expect(pts(2, 0, 1).home).toBeCloseTo(-60, 9);
		expect(pts(4, 1, 0).home).toBeCloseTo(2, 9);
		expect(pts(5, 1, 0).home).toBeCloseTo(0.2, 9);
		expect(pts(5, 0, 1).away).toBeCloseTo(0.2, 9);
	});

	it("equal opponents and a draw give 0", () => {
		const e = expectedScore({ ...base, homeRatings: eq, awayRatings: eq });
		// home advantage makes E > 0.5 for equal ratings, so use the symmetric expected 0.5 here
		expect(
			matchPoints({ expected: 0.5, homeGoals: 1, awayGoals: 1, tier: 1 }).home,
		).toBe(0);
		expect(e).toBeGreaterThan(0.5);
	});

	it("a draw with the weaker side is negative, with the stronger positive", () => {
		const vsWeak = expectedScore({
			...base,
			homeRatings: strong,
			awayRatings: weak,
		});
		const vsStrong = expectedScore({
			...base,
			homeRatings: weak,
			awayRatings: strong,
		});
		expect(
			matchPoints({ expected: vsWeak, homeGoals: 0, awayGoals: 0, tier: 1 })
				.home,
		).toBeLessThan(0);
		expect(
			matchPoints({ expected: vsStrong, homeGoals: 0, awayGoals: 0, tier: 1 })
				.home,
		).toBeGreaterThan(0);
	});

	it("deltas of a match sum to 0", () => {
		const d = matchPoints({
			expected: 0.63,
			homeGoals: 2,
			awayGoals: 1,
			tier: 3,
		});
		expect(d.home + d.away).toBeCloseTo(0, 12);
	});
});

describe("seedPoints", () => {
	it("PRD start points", () => {
		expect(seedPoints({ tier: 1, position: 1, clubs: 20 })).toBeCloseTo(
			4000,
			9,
		);
		expect(seedPoints({ tier: 1, position: 20, clubs: 20 })).toBeCloseTo(
			200,
			9,
		);
		expect(seedPoints({ tier: 4, position: 1, clubs: 24 })).toBeCloseTo(40, 9);
	});
});

describe("rankCoaches", () => {
	it("ranks by points, then higher tier, then club name, deterministically", () => {
		const rows = [
			{ coachId: 1, points: 10, tier: 2, clubName: "A" },
			{ coachId: 2, points: 10, tier: 1, clubName: "Z" },
			{ coachId: 3, points: 10, tier: 1, clubName: "B" },
			{ coachId: 4, points: 50, tier: 5, clubName: "Q" },
		];
		const expected = [4, 3, 2, 1];
		for (const r of [rows, [...rows].reverse()]) {
			const ranks = rankCoaches(r);
			expect(expected.map((id) => ranks.get(id))).toEqual([1, 2, 3, 4]);
		}
	});
});

describe("pointsOfWrite", () => {
	const seats = new Map([
		[10, { coachId: 1, points: 0 }],
		[20, { coachId: 2, points: 0 }],
		[30, { coachId: 3, points: 0 }],
	]);
	const models = new Map([[7, MATCH_MODEL]]);
	const tiers = new Map([[7, 1]]);
	const m = (
		fixtureId: number,
		step: number,
		homeClubId: number,
		awayClubId: number,
		homeGoals: number,
		awayGoals: number,
	): PointsMatch => ({
		fixtureId,
		competitionSeasonId: 7,
		step,
		homeClubId,
		awayClubId,
		homeGoals,
		awayGoals,
		playoff: false,
	});

	it("the second step starts from the points after the first", () => {
		// club 10 plays in steps 1 and 2; its second match must see the points won in the first
		const matches = [m(2, 2, 10, 30, 0, 0), m(1, 1, 10, 20, 1, 0)];
		const out = pointsOfWrite({ matches, seats, models, tiers });
		expect(out.deltas.map((d) => d.step)).toEqual([1, 1, 2, 2]);
		const second = out.deltas.find((d) => d.fixtureId === 2 && d.coachId === 1);
		const firstDelta = out.deltas.find(
			(d) => d.fixtureId === 1 && d.coachId === 1,
		);
		const expectedSecond = expectedScore({
			model: MATCH_MODEL,
			homePoints: firstDelta?.delta ?? Number.NaN,
			awayPoints: 0,
			tier: 1,
		});
		expect(second?.expected).toBeCloseTo(expectedSecond, 12);
		expect(expectedSecond).toBeGreaterThan(0.5);
		const total = out.deltas
			.filter((d) => d.coachId === 1)
			.reduce((s, d) => s + d.delta, 0);
		expect(out.points.get(1)).toBeCloseTo(total, 9);
	});

	it("sums of all points stay at the seeded total and skips seatless clubs", () => {
		const out = pointsOfWrite({
			matches: [m(1, 1, 10, 20, 3, 1), m(2, 1, 30, 99, 1, 1)],
			seats,
			models,
			tiers,
		});
		expect(out.deltas).toHaveLength(2);
		const sum = [...out.points.values()].reduce((a, b) => a + b, 0);
		expect(sum).toBeCloseTo(0, 9);
	});

	it("throws on a competition without a tier", () => {
		expect(() =>
			pointsOfWrite({
				matches: [m(1, 1, 10, 20, 1, 0)],
				seats,
				models,
				tiers: new Map(),
			}),
		).toThrow();
	});
});

describe("play-offs (season-transition p1)", () => {
	const match = (over: Partial<PointsMatch> = {}): PointsMatch => ({
		fixtureId: 1,
		competitionSeasonId: 7,
		step: 47,
		homeClubId: 10,
		awayClubId: 20,
		homeGoals: 1,
		awayGoals: 0,
		playoff: false,
		...over,
	});
	const write = (m: PointsMatch) =>
		pointsOfWrite({
			matches: [m],
			seats: new Map([
				[10, { coachId: 1, points: 500 }],
				[20, { coachId: 2, points: 200 }],
			]),
			models: new Map([[7, MATCH_MODEL]]),
			tiers: new Map([[7, 2]]),
		}).deltas;

	it("constants", () => {
		expect(PLAYOFF_WEIGHT_FACTOR).toBe(1.25);
		expect(SHOOTOUT_RESULT).toEqual({ winner: 0.75, loser: 0.25 });
	});

	it("a league match is unchanged: base x tier weight x (result - expected)", () => {
		const [home, away] = write(match());
		expect(home?.score).toBe(1);
		expect(away?.score).toBe(0);
		expect(home?.delta).toBeCloseTo(
			COACH_POINTS.base * matchWeight(2) * (1 - (home?.expected ?? 0)),
			10,
		);
	});

	it("a play-off match weighs 1.25 x the league match, the expected result is the same", () => {
		for (const [homeGoals, awayGoals] of [
			[2, 0],
			[1, 1],
			[0, 3],
		] as const) {
			const league = write(match({ homeGoals, awayGoals }));
			const playoff = write(match({ homeGoals, awayGoals, playoff: true }));
			for (const [i, d] of playoff.entries()) {
				expect(d.expected).toBe(league[i]?.expected);
				expect(d.score).toBe(league[i]?.score);
				expect(d.delta).toBeCloseTo(1.25 * (league[i]?.delta ?? 0), 10);
			}
		}
	});

	it("penalties: 0.75 for the shootout winner, 0.25 for the loser, whatever the goals", () => {
		for (const [homeGoals, awayGoals, penalties, score] of [
			[1, 1, { home: 5, away: 4 }, 0.75],
			[1, 1, { home: 2, away: 4 }, 0.25],
			// A second leg: level on aggregate, not in this match.
			[0, 1, { home: 4, away: 3 }, 0.75],
		] as const) {
			const [home, away] = write(
				match({ homeGoals, awayGoals, penalties, playoff: true }),
			);
			expect(home?.score).toBe(score);
			expect(away?.score).toBe(1 - score);
			expect(home?.delta).toBeCloseTo(
				COACH_POINTS.base *
					matchWeight(2) *
					1.25 *
					(score - (home?.expected ?? 0)),
				10,
			);
			expect((home?.delta ?? 0) + (away?.delta ?? 0)).toBeCloseTo(0, 10);
		}
	});
});
