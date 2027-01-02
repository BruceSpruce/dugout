import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { PlayerAttributes, Position } from "./attributes";
import {
	COACH_POINTS,
	expectedScore,
	matchPoints,
	matchWeight,
	PLAYOFF_WEIGHT_FACTOR,
	type PointsMatch,
	pointsOfWrite,
	rankCoaches,
	rankMarketCoaches,
	SHOOTOUT_RESULT,
	seasonSquadResults,
	seasonSquadResultsByClub,
	seedPoints,
	settleDelta,
	squadExpected,
} from "./coach-points";
import {
	aiLiveTeam,
	deriveSeed,
	kickoffRatings,
	type LiveSetup,
	type LiveTeam,
	playLive,
} from "./live-match";
import { MATCH_MODEL, outcomeProbabilities } from "./match";
import { DEFAULT_TACTIC } from "./tactics";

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
		expect(pts(1, 1, 0).home).toBeCloseTo(100, 9);
		expect(pts(1, 1, 0).away).toBeCloseTo(-100, 9);
		expect(pts(2, 1, 0).home).toBeCloseTo(30, 9);
		expect(pts(2, 0, 1).home).toBeCloseTo(-30, 9);
		expect(pts(4, 1, 0).home).toBeCloseTo(1, 9);
		expect(pts(5, 1, 0).home).toBeCloseTo(0.1, 9);
		expect(pts(5, 0, 1).away).toBeCloseTo(0.1, 9);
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

describe("settleDelta", () => {
	// Championship: a stake is 200 x 0.3 = 60 points, the protection zone 180.
	const settle = (raw: number, points: number, rolls: [number, number]) =>
		settleDelta({ raw, points, tier: 2, rolls });

	it("parameters", () => {
		expect(COACH_POINTS).toMatchObject({
			base: 200,
			luck: 0.1,
			protection: 3,
		});
	});

	it("far from zero only the luck of 90..110% applies, to gains and losses", () => {
		for (const raw of [40, -40]) {
			expect(settle(raw, 180, [0, 0.9])).toBeCloseTo(0.9 * raw, 10);
			expect(settle(raw, 5000, [0.5, 0.9])).toBeCloseTo(raw, 10);
			expect(settle(raw, 5000, [1, 0.9])).toBeCloseTo(1.1 * raw, 10);
		}
	});

	it("near zero a loss shrinks and a gain grows by a random share", () => {
		// half way into the zone
		expect(settle(-40, 90, [0.5, 0.8])).toBeCloseTo(-20, 10);
		expect(settle(40, 90, [0.5, 0.8])).toBeCloseTo(40 * 1.4, 10);
		expect(settle(40, 90, [0.5, 0])).toBeCloseTo(40, 10);
	});

	it("at zero a loss costs nothing and a gain can double", () => {
		expect(settle(-40, 0, [1, 1])).toBeCloseTo(0, 10);
		expect(settle(40, 0, [0.5, 1])).toBeCloseTo(80, 10);
		// points stored below zero before this rule: the same as zero
		expect(settle(-40, -500, [1, 1])).toBeCloseTo(0, 10);
		expect(settle(40, -500, [0.5, 1])).toBeCloseTo(80, 10);
	});

	it("the worst loss of every tier leaves a coach with points above zero", () => {
		for (const tier of [1, 2, 3, 4, 5]) {
			const stake = COACH_POINTS.base * matchWeight(tier);
			const raw = -stake * PLAYOFF_WEIGHT_FACTOR;
			for (let i = 1; i <= 600; i++) {
				const points = (stake * i) / 100;
				const delta = settleDelta({ raw, points, tier, rolls: [1, 1] });
				expect(points + delta).toBeGreaterThan(0);
			}
		}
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

describe("rankMarketCoaches", () => {
	const coach = (
		coachId: number,
		points: number,
		leagueApiId: number | null,
		tier = 1,
	) => ({ coachId, points, leagueApiId, tier, clubName: `Club ${coachId}` });

	it("gives places 1..N to the market coaches and the unemployed, none to the background leagues", () => {
		const ranks = rankMarketCoaches([
			coach(1, 4000, 135),
			coach(2, 3000, 140),
			coach(3, 2500, 78),
			coach(4, 2000, 39),
			coach(5, 1500, null, 6),
			coach(6, 1000, 88),
			coach(7, 5, 900011, 5),
			coach(8, 0, 94),
			coach(9, 0, 61),
		]);
		expect(Object.fromEntries(ranks)).toEqual({
			1: null,
			2: 1,
			3: null,
			4: 2,
			5: 3,
			6: null,
			7: 4,
			8: null,
			9: null,
		});
	});

	it("ranks a world of the market alone as rankCoaches", () => {
		const rows = [39, 140, 42, 875, null, 900001].map((league, i) =>
			coach(i + 1, (i * 7) % 4, league),
		);
		expect(rankMarketCoaches(rows)).toEqual(rankCoaches(rows));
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

	it("each delta carries the club its coach played for", () => {
		const out = pointsOfWrite({
			matches: [m(1, 1, 10, 20, 1, 0)],
			seats,
			models,
			tiers,
			seed: 5,
		});
		expect(out.deltas.map((d) => [d.coachId, d.clubId])).toEqual([
			[1, 10],
			[2, 20],
		]);
	});

	it("the second step starts from the points after the first", () => {
		// club 10 plays in steps 1 and 2; its second match must see the points won in the first
		const matches = [m(2, 2, 10, 30, 0, 0), m(1, 1, 10, 20, 1, 0)];
		const out = pointsOfWrite({ matches, seats, models, tiers, seed: 5 });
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

	it("skips matches of seatless clubs", () => {
		const out = pointsOfWrite({
			matches: [m(1, 1, 10, 20, 3, 1), m(2, 1, 30, 99, 1, 1)],
			seats,
			models,
			tiers,
			seed: 5,
		});
		expect(out.deltas.map((d) => d.fixtureId)).toEqual([1, 1]);
	});

	it("the same seed repeats the deltas, another seed changes them within the luck", () => {
		const run = (seed: number) =>
			pointsOfWrite({
				matches: [m(1, 1, 10, 20, 1, 0)],
				seats: new Map([
					[10, { coachId: 1, points: 2000 }],
					[20, { coachId: 2, points: 2000 }],
				]),
				models,
				tiers,
				seed,
			}).deltas;
		expect(run(5)).toEqual(run(5));
		const [home, away] = run(5);
		const raw = COACH_POINTS.base * (1 - (home?.expected ?? 0));
		expect(run(6)[0]?.delta).not.toBe(home?.delta);
		for (const d of [home?.delta ?? 0, -(away?.delta ?? 0)]) {
			expect(d).toBeGreaterThanOrEqual(0.9 * raw);
			expect(d).toBeLessThanOrEqual(1.1 * raw);
		}
		// each coach rolls his own luck
		expect(home?.delta).not.toBeCloseTo(-(away?.delta ?? 0), 6);
	});

	it("a long losing run never takes a coach to zero or below", () => {
		const matches = Array.from({ length: 300 }, (_, i) =>
			m(i + 1, i + 1, 10, 20, 0, 5),
		);
		const out = pointsOfWrite({
			matches,
			seats: new Map([
				[10, { coachId: 1, points: 900 }],
				[20, { coachId: 2, points: 900 }],
			]),
			models,
			tiers,
			seed: 5,
		});
		let points = 900;
		for (const d of out.deltas.filter((d) => d.coachId === 1)) {
			points += d.delta;
			expect(points).toBeGreaterThan(0);
		}
		expect(out.points.get(1)).toBeCloseTo(points, 9);
	});

	it("throws on a competition without a tier", () => {
		expect(() =>
			pointsOfWrite({
				matches: [m(1, 1, 10, 20, 1, 0)],
				seats,
				models,
				tiers: new Map(),
				seed: 5,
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
			seed: 5,
		}).deltas;

	it("constants", () => {
		expect(PLAYOFF_WEIGHT_FACTOR).toBe(1.25);
		expect(SHOOTOUT_RESULT).toEqual({ winner: 0.75, loser: 0.25 });
	});

	/** A delta far from zero: the formula x a luck of 90..110%. */
	const withinLuck = (delta: number, raw: number) => {
		expect(delta / raw).toBeGreaterThanOrEqual(0.9);
		expect(delta / raw).toBeLessThanOrEqual(1.1);
	};

	it("a league match: base x tier weight x (result - expected), up to the luck", () => {
		const [home, away] = write(match());
		expect(home?.score).toBe(1);
		expect(away?.score).toBe(0);
		withinLuck(
			home?.delta ?? 0,
			COACH_POINTS.base * matchWeight(2) * (1 - (home?.expected ?? 0)),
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
			withinLuck(
				home?.delta ?? 0,
				COACH_POINTS.base *
					matchWeight(2) *
					1.25 *
					(score - (home?.expected ?? 0)),
			);
		}
	});
});

describe("mecz pucharu (league-cup p1)", () => {
	const seats = new Map([
		[10, { coachId: 1, points: 500 }],
		[20, { coachId: 2, points: 200 }],
	]);
	// L2 (tier 4) at home to a PL club (tier 1): the cup competition's own tier is irrelevant.
	const cupMatch = (over: Partial<PointsMatch> = {}): PointsMatch => ({
		fixtureId: 1,
		competitionSeasonId: 8,
		step: 3,
		homeClubId: 10,
		awayClubId: 20,
		homeGoals: 1,
		awayGoals: 0,
		playoff: false,
		ratings: { home: weak, away: strong },
		tier: 1,
		...over,
	});
	const write = (m: PointsMatch, cupTier: number) =>
		pointsOfWrite({
			matches: [m],
			seats,
			models: new Map([[8, MATCH_MODEL]]),
			tiers: new Map([[8, cupTier]]),
			seed: 5,
		}).deltas;

	it("L2 vs PL: waga tieru 1 (expected, punkty i strefa ochrony jak w meczu tieru 1)", () => {
		const { tier: _t, ...plain } = cupMatch();
		for (const [homeGoals, awayGoals] of [
			[1, 0],
			[0, 0],
			[0, 2],
		] as const) {
			const override = write(cupMatch({ homeGoals, awayGoals }), 4);
			const tier1 = write({ ...plain, homeGoals, awayGoals }, 1);
			expect(override).toEqual(tier1);
			expect(override).not.toEqual(
				write({ ...plain, homeGoals, awayGoals }, 4),
			);
		}
		const [home] = write(cupMatch(), 4);
		expect(home?.expected).toBe(
			expectedScore({
				homeRatings: weak,
				awayRatings: strong,
				model: MATCH_MODEL,
				homePoints: 500,
				awayPoints: 200,
				tier: 1,
			}),
		);
		expect(matchWeight(1)).toBe(1);
		const d = home?.delta ?? 0;
		const raw = COACH_POINTS.base * 1 * (1 - (home?.expected ?? 0));
		expect(d / raw).toBeGreaterThanOrEqual(0.9);
		// Points 500 lie inside the protection zone of tier 1 (600): a gain may grow.
		expect(d / raw).toBeLessThanOrEqual(1.1 * 2);
	});

	it("bez tieru w meczu i w mapie: blad jak dotad", () => {
		const { tier: _t, ...plain } = cupMatch();
		expect(() =>
			pointsOfWrite({
				matches: [plain],
				seats,
				models: new Map(),
				tiers: new Map(),
				seed: 5,
			}),
		).toThrow();
		expect(() =>
			pointsOfWrite({
				matches: [cupMatch()],
				seats,
				models: new Map(),
				tiers: new Map(),
				seed: 5,
			}),
		).not.toThrow();
	});

	it("karne: 0.75 / 0.25, waga bez czynnika barazy", () => {
		const shootout = cupMatch({
			homeGoals: 1,
			awayGoals: 1,
			penalties: { home: 4, away: 3 },
		});
		const [home, away] = write(shootout, 1);
		expect(home?.score).toBe(0.75);
		expect(away?.score).toBe(0.25);
		const { tier: _t, ...plain } = shootout;
		const league = write(plain, 1);
		expect(write(shootout, 4)).toEqual(league);
		const raw = matchPoints({
			expected: home?.expected ?? 0,
			homeGoals: 1,
			awayGoals: 1,
			penalties: { home: 4, away: 3 },
			tier: 1,
		});
		expect(raw.home).toBeCloseTo(
			COACH_POINTS.base * (0.75 - (home?.expected ?? 0)),
			10,
		);
	});
});

describe("squadExpected / seasonSquadResults (release-v0-1-0 #24)", () => {
	// Four clubs (coach = club id x 10) of one tier-2 league, different ratings and start points.
	const ratingsOf = new Map([
		[1, { attack: 78, defense: 74 }],
		[2, { attack: 70, defense: 70 }],
		[3, { attack: 63, defense: 66 }],
		[4, { attack: 58, defense: 60 }],
	]);
	const startPoints = new Map([
		[10, 1100],
		[20, 0],
		[30, 640],
		[40, 35],
	]);
	const seats = new Map(
		[...startPoints].map(([coachId, points]) => [
			coachId / 10,
			{ coachId, points },
		]),
	);
	const rounds: [number, number][][] = [
		[
			[1, 2],
			[3, 4],
		],
		[
			[1, 3],
			[4, 2],
		],
		[
			[4, 1],
			[2, 3],
		],
		[
			[2, 1],
			[4, 3],
		],
	];
	const scores: [number, number][] = [
		[2, 0],
		[1, 1],
		[0, 1],
		[3, 2],
		[1, 0],
		[0, 0],
		[2, 2],
		[0, 3],
	];
	let fixtureId = 0;
	const matches: PointsMatch[] = rounds.flatMap((round, r) =>
		round.map(([h, a]) => {
			fixtureId++;
			const [homeGoals, awayGoals] = scores[
				(fixtureId - 1) % scores.length
			] ?? [0, 0];
			return {
				fixtureId,
				competitionSeasonId: 7,
				step: r + 1,
				homeClubId: h,
				awayClubId: a,
				homeGoals,
				awayGoals,
				playoff: false,
				ratings: {
					home: ratingsOf.get(h) ?? eq,
					away: ratingsOf.get(a) ?? eq,
				},
			};
		}),
	);
	// A play-off match after the league steps (not in the sum).
	const playoff: PointsMatch = {
		fixtureId: 99,
		competitionSeasonId: 7,
		step: 47,
		homeClubId: 1,
		awayClubId: 3,
		homeGoals: 4,
		awayGoals: 0,
		playoff: true,
		ratings: { home: weak, away: strong },
	};
	// A cup match between league steps (step 3 < 46: not told apart by the step), own tier.
	const cup: PointsMatch = {
		fixtureId: 98,
		competitionSeasonId: 9,
		step: 3,
		homeClubId: 4,
		awayClubId: 1,
		homeGoals: 2,
		awayGoals: 0,
		playoff: false,
		tier: 1,
		ratings: { home: weak, away: strong },
	};
	const notLeague = new Set([playoff.fixtureId, cup.fixtureId]);
	const tiers = new Map([...startPoints.keys()].map((c) => [c, 2]));
	/** Register rows of the matches, flagged league like the loader does. */
	const write = (ms: PointsMatch[]) =>
		pointsOfWrite({
			matches: ms,
			seats,
			models: new Map(),
			tiers: new Map([[7, 2]]),
			seed: 5,
		}).deltas.map((d) => ({ ...d, league: !notLeague.has(d.fixtureId) }));
	/** Σ (score - squad part) straight from outcomeProbabilities, per coach. */
	const direct = (ms: PointsMatch[], withRatings = true) => {
		const out = new Map([...startPoints.keys()].map((c) => [c, 0]));
		for (const m of ms) {
			if (notLeague.has(m.fixtureId)) continue;
			let squadHome = 0.5;
			if (withRatings && m.ratings) {
				const p = outcomeProbabilities(
					m.ratings.home,
					m.ratings.away,
					MATCH_MODEL,
				);
				squadHome = p.home + 0.5 * p.draw;
			}
			const score =
				m.homeGoals > m.awayGoals ? 1 : m.homeGoals === m.awayGoals ? 0.5 : 0;
			const h = m.homeClubId * 10;
			const a = m.awayClubId * 10;
			out.set(h, (out.get(h) ?? 0) + score - squadHome);
			out.set(a, (out.get(a) ?? 0) + 1 - score - (1 - squadHome));
		}
		return out;
	};

	it("seasonSquadResults = Σ(score − (p.home + 0.5·p.draw)) from outcomeProbabilities", () => {
		const deltas = write(matches);
		// The register really moved the points (otherwise the Elo part would be trivial).
		expect(deltas.some((d) => d.delta !== 0)).toBe(true);
		const got = seasonSquadResults({ rows: deltas, startPoints, tiers });
		const want = direct(matches);
		for (const [coachId, r] of want) {
			expect(Math.abs((got.get(coachId) ?? Number.NaN) - r)).toBeLessThan(1e-9);
		}
	});

	it("without ratings the squad part is 0.5", () => {
		const bare = matches.map(({ ratings: _r, ...m }) => m);
		const got = seasonSquadResults({ rows: write(bare), startPoints, tiers });
		const want = direct(bare, false);
		for (const [coachId, r] of want) {
			expect(Math.abs((got.get(coachId) ?? Number.NaN) - r)).toBeLessThan(1e-9);
		}
	});

	it("play-off rows (league false) are not summed and do not disturb the points", () => {
		const league = write(matches);
		const all = write([...matches, playoff]);
		const got = seasonSquadResults({ rows: all, startPoints, tiers });
		const want = seasonSquadResults({ rows: league, startPoints, tiers });
		expect(all.length).toBe(league.length + 2);
		expect(got).toEqual(want);
	});

	it("cup rows (league false) are not summed, their deltas move the points (league-cup p1)", () => {
		const all = write([...matches, cup]);
		const cupRows = all.filter((r) => r.fixtureId === cup.fixtureId);
		expect(cupRows).toHaveLength(2);
		expect(cupRows.every((r) => !r.league && r.step <= 46)).toBe(true);
		expect(cupRows.some((r) => r.delta !== 0)).toBe(true);
		const got = seasonSquadResults({ rows: all, startPoints, tiers });
		// Summed as league rows the cup match would change the result of both coaches.
		const counted = seasonSquadResults({
			rows: all.map((r) => ({ ...r, league: true })),
			startPoints,
			tiers,
		});
		for (const coachId of [10, 40]) {
			expect(got.get(coachId)).not.toBeCloseTo(counted.get(coachId) ?? 0, 6);
		}
		// The cup deltas moved the points before step 4, so the stored expected results of later
		// league rows; replaying those deltas gives back the same squad parts as without the cup.
		const want = direct(matches);
		for (const [coachId, r] of want) {
			expect(Math.abs((got.get(coachId) ?? Number.NaN) - r)).toBeLessThan(1e-9);
		}
		// Ignoring the cup deltas would not.
		const skipped = seasonSquadResults({
			rows: all.map((r) =>
				notLeague.has(r.fixtureId) ? { ...r, delta: 0 } : r,
			),
			startPoints,
			tiers,
		});
		expect(
			[10, 40].some(
				(c) => Math.abs((skipped.get(c) ?? 0) - (want.get(c) ?? 0)) > 1e-9,
			),
		).toBe(true);
	});

	it("a row without its opponent row is skipped; a coach without rows gets 0", () => {
		const rows = write(matches.slice(0, 1)).slice(0, 1);
		const got = seasonSquadResults({ rows, startPoints, tiers });
		expect([...got.values()]).toEqual([0, 0, 0, 0]);
	});

	it("squadExpected inverts expectedScore", () => {
		for (const [h, a, hp, ap, tier] of [
			[strong, weak, 1200, 300, 1],
			[weak, strong, 0, 900, 2],
			[eq, eq, 40, 0, 4],
		] as const) {
			const e = expectedScore({
				homeRatings: h,
				awayRatings: a,
				model: MATCH_MODEL,
				homePoints: hp,
				awayPoints: ap,
				tier,
			});
			const p = outcomeProbabilities(h, a, MATCH_MODEL);
			expect(
				squadExpected({ expected: e, points: hp, opponentPoints: ap, tier }),
			).toBeCloseTo(p.home + 0.5 * p.draw, 12);
			// The away coach: 1 - expected with the points swapped.
			expect(
				squadExpected({
					expected: 1 - e,
					points: ap,
					opponentPoints: hp,
					tier,
				}),
			).toBeCloseTo(p.away + 0.5 * p.draw, 12);
		}
	});
});

describe("siatka punktow trenerow vs silnik zdarzen (match-simulation p3)", () => {
	let nextId = 1;
	const player = (
		clubId: number,
		position: Position,
		overall: number,
	): PlayerAttributes => ({
		playerId: nextId++,
		name: `P${nextId}`,
		clubId,
		position,
		minutes: 2000,
		attack: position === "Attacker" ? 70 : position === "Midfielder" ? 50 : 20,
		creativity: 50,
		defense: 50,
		goalkeeping: position === "Goalkeeper" ? 70 : 0,
		discipline: 50,
		overall,
		values: flatValues(),
		heightCm: null,
	});
	/** PL-like squad: starters around `base`, a bench of 9 seven points lower. */
	const team = (clubId: number, base: number): LiveTeam => {
		const spec: [Position, number, number, number][] = [
			["Goalkeeper", 1, 1, -2],
			["Defender", 4, 3, -2],
			["Midfielder", 4, 3, 0],
			["Attacker", 2, 2, 4],
		];
		return aiLiveTeam(
			clubId,
			spec.flatMap(([pos, starters, bench, offset]) => [
				...Array.from({ length: starters }, () =>
					player(clubId, pos, base + offset),
				),
				...Array.from({ length: bench }, () =>
					player(clubId, pos, base + offset - 7),
				),
			]),
			DEFAULT_TACTIC,
		);
	};

	// Three of the pairs of the full sweep (-20..+20 in steps of 5, 20000 matches each, in the
	// change's measure/phase3-drawrho.ts): the home side weaker, equal, stronger. ~20 s.
	it("W/D/L z outcomeProbabilities w 2,5 pp od 20000 meczow silnika (roznica sily -15, 0, +15)", () => {
		const N = 20_000;
		for (const [k, d] of [-15, 0, 15].entries()) {
			const setup: LiveSetup = {
				round: 1,
				userSide: null,
				home: team(2 * k + 1, 66 + d / 2),
				away: team(2 * k + 2, 66 - d / 2),
				states: {},
			};
			let win = 0;
			let draw = 0;
			for (let i = 0; i < N; i++) {
				const { score } = playLive(setup, deriveSeed(9, k, i), [], 90);
				if (score.home > score.away) win++;
				else if (score.home === score.away) draw++;
			}
			const r = kickoffRatings(setup);
			const p = outcomeProbabilities(r.home, r.away, MATCH_MODEL);
			expect(Math.abs(win / N - p.home)).toBeLessThan(0.025);
			expect(Math.abs(draw / N - p.draw)).toBeLessThan(0.025);
			expect(Math.abs((N - win - draw) / N - p.away)).toBeLessThan(0.025);
		}
	}, 120_000);
});

describe("seasonSquadResults with spends (paid training)", () => {
	// Coaches 10 (club 1) and 20 (club 2), tier 2, league rows at steps 1 and 3 (one match each).
	const tiers = new Map([
		[10, 2],
		[20, 2],
	]);
	const clubTiers = new Map([
		[1, 2],
		[2, 2],
	]);
	const startPoints = new Map([
		[10, 500],
		[20, 300],
	]);
	const row = (
		fixtureId: number,
		coachId: number,
		step: number,
		expected: number,
		score: number,
		delta: number,
	) => ({
		fixtureId,
		coachId,
		clubId: coachId / 10,
		step,
		expected,
		score,
		delta,
		league: true,
	});
	const rows = [
		row(1, 10, 1, 0.6, 1, 25),
		row(1, 20, 1, 0.4, 0, -25),
		row(2, 10, 3, 0.55, 0.5, -3),
		row(2, 20, 3, 0.45, 0.5, 3),
	];
	const squadPart = (
		r: ReturnType<typeof row>,
		points: number,
		opponentPoints: number,
	) =>
		r.score -
		squadExpected({ expected: r.expected, points, opponentPoints, tier: 2 });
	const [a1, b1, a3, b3] = rows as [
		ReturnType<typeof row>,
		ReturnType<typeof row>,
		ReturnType<typeof row>,
		ReturnType<typeof row>,
	];

	it("without spends (missing or empty) the results are unchanged", () => {
		const plain = seasonSquadResults({ rows, startPoints, tiers });
		expect(
			seasonSquadResults({ rows, startPoints, tiers, spends: [] }),
		).toEqual(plain);
		const manual = new Map([
			[10, squadPart(a1, 500, 300) + squadPart(a3, 525, 275)],
			[20, squadPart(b1, 300, 500) + squadPart(b3, 275, 525)],
		]);
		for (const [c, v] of manual) {
			expect(plain.get(c)).toBeCloseTo(v, 12);
		}
	});

	it("a negative spend (a player sold) adds points from its step on", () => {
		const got = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [{ coachId: 10, step: 3, amount: -100 }],
		});
		expect(got.get(10)).toBeCloseTo(
			squadPart(a1, 500, 300) + squadPart(a3, 625, 275),
			12,
		);
	});

	it("a spend changes the Elo part only from its step on", () => {
		const base = seasonSquadResults({ rows, startPoints, tiers });
		// Paid at step 2 (before the matches of position 2): step 1 is untouched, step 3 sees -100.
		const got = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [{ coachId: 10, step: 2, amount: 100 }],
		});
		const want10 = squadPart(a1, 500, 300) + squadPart(a3, 425, 275);
		expect(got.get(10)).toBeCloseTo(want10, 12);
		expect(got.get(10)).not.toBeCloseTo(base.get(10) ?? 0, 6);
		// The opponent sees it through the Elo of the gap too, his step 1 is the same.
		expect(got.get(20)).toBeCloseTo(
			squadPart(b1, 300, 500) + squadPart(b3, 275, 425),
			12,
		);
	});

	it("a spend at the step of a match is applied before it; one after the last step is not", () => {
		const atStep = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [{ coachId: 10, step: 3, amount: 100 }],
		});
		const between = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [{ coachId: 10, step: 2, amount: 100 }],
		});
		expect(atStep).toEqual(between);
		const first = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [{ coachId: 10, step: 1, amount: 100 }],
		});
		expect(first.get(10)).toBeCloseTo(
			squadPart(a1, 400, 300) + squadPart(a3, 425, 275),
			12,
		);
		const after = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [{ coachId: 10, step: 4, amount: 100 }],
		});
		expect(after).toEqual(seasonSquadResults({ rows, startPoints, tiers }));
	});

	it("several spends add up, in any input order; the points are floored only when read", () => {
		const spends = [
			{ coachId: 10, step: 3, amount: 40 },
			{ coachId: 10, step: 1, amount: 60 },
			{ coachId: 20, step: 2, amount: 1000 },
		];
		const got = seasonSquadResults({ rows, startPoints, tiers, spends });
		const sorted = seasonSquadResults({
			rows,
			startPoints,
			tiers,
			spends: [...spends].reverse(),
		});
		expect(got).toEqual(sorted);
		// Coach 20 is far below zero at step 3: read as 0.
		expect(got.get(10)).toBeCloseTo(
			squadPart(a1, 440, 300) + squadPart(a3, 465 - 40, 0),
			12,
		);
	});

	it("seasonSquadResultsByClub takes the same spends", () => {
		const spends = [{ coachId: 10, step: 2, amount: 100 }];
		const byCoach = seasonSquadResults({ rows, startPoints, tiers, spends });
		const byClub = seasonSquadResultsByClub({
			rows,
			startPoints,
			tiers: clubTiers,
			spends,
		});
		expect(byClub.get(1)).toBeCloseTo(byCoach.get(10) ?? Number.NaN, 12);
		expect(byClub.get(2)).toBeCloseTo(byCoach.get(20) ?? Number.NaN, 12);
		const none = seasonSquadResultsByClub({
			rows,
			startPoints,
			tiers: clubTiers,
		});
		expect(none.get(1)).not.toBeCloseTo(byClub.get(1) ?? 0, 6);
	});
});
