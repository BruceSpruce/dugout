import { describe, expect, it } from "vitest";

import { CUP_RULES } from "~/engine/cups";
import {
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";
import {
	buildCupRecords,
	CUP_RECORDS_LIMIT,
	type CupTie,
	coachCupRecords,
	cupRuns,
	cupUpsets,
	type TieSide,
} from "./cup-records";

let nextFixture = 1;

function side(
	clubId: number,
	tier: number | null,
	coachId: number | null = null,
	expected: number | null = null,
): TieSide {
	return {
		clubId,
		name: `Club ${clubId}`,
		tier,
		leagueApiId: tier === null ? null : 38 + tier,
		coach: coachId === null ? null : { coachId, name: `Coach ${coachId}` },
		expected,
	};
}

function tie(
	home: TieSide,
	away: TieSide,
	score: [number, number],
	o: Partial<CupTie> = {},
): CupTie {
	return {
		seasonNo: 1,
		cup: FA_CUP_ID,
		round: 3,
		fixtureId: nextFixture++,
		home,
		away,
		homeGoals: score[0],
		awayGoals: score[1],
		extraTime: false,
		...o,
	};
}

describe("cupUpsets", () => {
	it("skips a level score without a shootout", () => {
		expect(cupUpsets([tie(side(1, 4), side(2, 1), [1, 1])])).toEqual([]);
	});

	it("counts a shootout win of the lower-ranked club", () => {
		const [u] = cupUpsets([
			tie(side(1, 1), side(2, 3), [1, 1], {
				extraTime: true,
				penalties: { home: 3, away: 4 },
			}),
		]);
		expect(u?.winner.clubId).toBe(2);
		expect(u?.loser.clubId).toBe(1);
		expect(u?.tierGap).toBe(2);
		expect(u?.score).toEqual({ winner: 1, loser: 1 });
		expect(u?.penalties).toEqual({ winner: 4, loser: 3 });
	});

	it("ignores the higher club winning, the same tier and an unknown tier", () => {
		expect(
			cupUpsets([
				tie(side(1, 1), side(2, 3), [2, 0]),
				tie(side(3, 2), side(4, 2), [0, 1]),
				tie(side(5, null), side(6, 1), [1, 0]),
				tie(side(7, 3), side(8, null), [1, 0]),
			]),
		).toEqual([]);
	});

	it("orders by gap, then expected (null last), round, season, fixture", () => {
		const a = tie(side(1, 4, 10, 0.3), side(2, 1), [1, 0]); // gap 3
		const b = tie(side(3, 3, 10, 0.1), side(4, 2), [1, 0]); // gap 1, exp .1
		const c = tie(side(5, 3, 10, 0.2), side(6, 2), [1, 0]); // gap 1, exp .2
		const d = tie(side(7, 3, 10), side(8, 2), [1, 0], { round: 9 }); // gap 1, null
		const e = tie(side(9, 3, 10), side(11, 2), [1, 0], { round: 5 }); // gap 1, null
		const ids = cupUpsets([e, d, c, b, a]).map((u) => u.fixtureId);
		expect(ids).toEqual([a, b, c, d, e].map((t) => t.fixtureId));
	});

	it("is not limited itself but buildCupRecords limits to 20", () => {
		const ties = Array.from({ length: 25 }, (_, i) =>
			tie(side(100 + i, 4), side(200 + i, 1), [1, 0]),
		);
		expect(cupUpsets(ties)).toHaveLength(25);
		expect(buildCupRecords(ties, null).upsets).toHaveLength(
			CUP_RECORDS_LIMIT.upsets,
		);
	});

	it("marks the upsets of the human coach", () => {
		const ties = [
			tie(side(1, 3, 7), side(2, 1, 8), [1, 0]),
			tie(side(3, 3, 9), side(4, 1), [1, 0]),
		];
		const { upsets } = buildCupRecords(ties, 7);
		expect(upsets.map((u) => u.mine).sort()).toEqual([false, true]);
		expect(buildCupRecords(ties, null).upsets.some((u) => u.mine)).toBe(false);
	});
});

describe("cupRuns", () => {
	const final = CUP_RULES[FA_CUP_ID].rounds;

	it("rates the winner above the finalist", () => {
		const ties = [
			tie(side(1, 2, 5), side(2, 2, 6), [1, 0], { round: final }),
			tie(side(1, 2, 5), side(3, 2), [1, 0], { round: final - 1 }),
		];
		const [run] = cupRuns(ties);
		expect(run?.stage).toBe(final + 1);
		expect(run?.club.clubId).toBe(1);
		expect(run?.coach?.coachId).toBe(5);
	});

	it("takes the furthest stage of the tier, the earliest holder and counts times", () => {
		const ties = [
			// season 2: club 9 reaches round 5; season 1: clubs 7 and 8 both reach round 5
			tie(side(9, 3), side(10, 3), [1, 0], { seasonNo: 2, round: 5 }),
			tie(side(8, 3), side(20, 1), [1, 0], { seasonNo: 1, round: 4 }),
			tie(side(7, 3), side(21, 1), [1, 0], { seasonNo: 1, round: 4 }),
			tie(side(8, 3), side(7, 3), [1, 0], { seasonNo: 1, round: 5 }),
		];
		const run = cupRuns(ties).find((r) => r.tier === 3);
		expect(run?.stage).toBe(5);
		expect(run?.seasonNo).toBe(1);
		expect(run?.club.clubId).toBe(7);
		expect(run?.times).toBe(4);
	});

	it("takes the coach of the last match and orders FA Cup first, tier ascending", () => {
		const ties = [
			tie(side(1, 4, 1), side(2, 4, 2), [1, 0], { round: 1 }),
			tie(side(1, 4, 3), side(5, 4, 4), [1, 0], { round: 2 }),
			tie(side(6, 1), side(7, 1), [1, 0], { cup: LEAGUE_CUP_ID, round: 1 }),
			tie(side(8, 2), side(9, 2), [1, 0], { round: 1 }),
		];
		const runs = cupRuns(ties);
		expect(runs.map((r) => `${r.cup}:${r.tier}`)).toEqual([
			"45:2",
			"45:4",
			"48:1",
		]);
		expect(runs.find((r) => r.tier === 4)?.coach?.coachId).toBe(3);
	});

	it("marks the runs of the human coach and skips clubs without a tier", () => {
		const ties = [tie(side(1, 2, 5), side(2, null), [1, 0], { round: 1 })];
		const { runs } = buildCupRecords(ties, 5);
		expect(runs).toHaveLength(1);
		expect(runs[0]?.mine).toBe(true);
	});
});

describe("coachCupRecords", () => {
	it("keeps his upset wins and his best run per cup", () => {
		const ties = [
			tie(side(1, 3, 7), side(2, 1, 8), [1, 0], { round: 2 }),
			tie(side(1, 3, 7), side(3, 2, 9), [1, 0], { round: 3 }),
			tie(side(4, 2, 8), side(5, 3, 7), [1, 0], {
				cup: LEAGUE_CUP_ID,
				round: 1,
			}),
			tie(side(10, 3, 11), side(12, 1, 13), [1, 0], { round: 6 }),
		];
		const r = coachCupRecords(ties, 7);
		expect(r.upsets.map((u) => u.round)).toEqual([2, 3]); // gap 2 before gap 1
		expect(r.runs.map((x) => [x.cup, x.stage])).toEqual([
			[FA_CUP_ID, 3],
			[LEAGUE_CUP_ID, 1],
		]);
		expect(coachCupRecords(ties, 99)).toEqual({ upsets: [], runs: [] });
	});

	it("counts times only in the tier of the best run", () => {
		const ties = [
			tie(side(1, 3, 7), side(2, 3, 8), [1, 0], { round: 3, seasonNo: 1 }),
			tie(side(1, 3, 7), side(2, 3, 8), [1, 0], { round: 3, seasonNo: 2 }),
			tie(side(4, 2, 7), side(5, 2, 8), [1, 0], { round: 3, seasonNo: 3 }),
		];
		const r = coachCupRecords(ties, 7);
		expect(r.runs).toHaveLength(1);
		expect(r.runs[0]?.tier).toBe(3);
		expect(r.runs[0]?.times).toBe(2);
	});
});

describe("a tie of two legs (copa-del-rey p2)", () => {
	const copa = { cup: COPA_DEL_REY_ID } as const;
	/** Low (tier 3) at home first; the score of each leg is home : away of that leg. */
	const semi = (
		leg1: [number, number],
		leg2: [number, number],
		o: Partial<CupTie> = {},
	) => {
		const low = side(1, 3, 10);
		const high = side(2, 1, 20);
		return [
			tie(low, high, leg1, { ...copa, round: 7 }),
			tie(high, low, leg2, {
				...copa,
				round: 8,
				firstLeg: { home: leg1[1], away: leg1[0] },
				...o,
			}),
		];
	};

	it("the lower club wins one leg but not the tie: no upset", () => {
		expect(cupUpsets(semi([2, 1], [3, 0]))).toEqual([]);
		expect(cupUpsets(semi([0, 3], [0, 1]))).toEqual([]);
	});

	it("the lower club goes through: one upset with the goals of both legs", () => {
		// 3:1 at home, 0:1 away.
		const upsets = cupUpsets(semi([3, 1], [1, 0]));
		expect(upsets).toHaveLength(1);
		expect(upsets[0]).toMatchObject({
			round: 8,
			score: { winner: 3, loser: 2 },
			twoLegs: true,
			winner: { clubId: 1 },
			loser: { clubId: 2 },
		});
	});

	it("level on aggregate: the shootout decides, whatever the score of the second leg", () => {
		const o = { extraTime: true, penalties: { home: 2, away: 4 } };
		const [u] = cupUpsets(semi([1, 0], [1, 0], o));
		expect(u).toMatchObject({
			winner: { clubId: 1 },
			score: { winner: 1, loser: 1 },
			penalties: { winner: 4, loser: 2 },
		});
		expect(
			cupUpsets(
				semi([1, 0], [1, 0], { ...o, penalties: { home: 4, away: 2 } }),
			),
		).toEqual([]);
	});

	it("a first leg alone decides nothing", () => {
		expect(cupUpsets(semi([3, 0], [0, 0]).slice(0, 1))).toEqual([]);
	});

	it("both legs are one stage, after the first one too", () => {
		const [leg1, leg2] = semi([2, 1], [3, 0]) as [CupTie, CupTie];
		for (const ties of [[leg1], [leg1, leg2]]) {
			expect(cupRuns(ties).map((r) => [r.tier, r.stage, r.times])).toEqual([
				[1, 8, 1],
				[3, 8, 1],
			]);
		}
		// A season stopped between the legs counts beside a whole one.
		expect(
			cupRuns([leg1, leg2, { ...leg1, seasonNo: 2, fixtureId: 999 }]).map(
				(r) => r.times,
			),
		).toEqual([2, 2]);
	});

	it("runs of every cup, the Copa del Rey after the English ones", () => {
		const cups = [COPA_DEL_REY_ID, LEAGUE_CUP_ID, FA_CUP_ID] as const;
		const ties = cups.map((cup) =>
			tie(side(1, 1, 10), side(2, 1), [1, 0], { cup, round: 1 }),
		);
		const order = [FA_CUP_ID, LEAGUE_CUP_ID, COPA_DEL_REY_ID];
		expect(cupRuns(ties).map((r) => r.cup)).toEqual(order);
		expect(coachCupRecords(ties, 10).runs.map((r) => r.cup)).toEqual(order);
	});
});

describe("super cups (super-cups p1)", () => {
	const ties = [
		tie(side(1, 2, 10), side(2, 1), [1, 0], {
			cup: COMMUNITY_SHIELD_ID,
			round: 1,
		}),
		tie(side(1, 2, 10), side(3, 1), [2, 0], { cup: SUPERCOPA_ID, round: 2 }),
	];

	it("are no furthest run but count as upsets", () => {
		expect(cupRuns(ties)).toEqual([]);
		expect(coachCupRecords(ties, 10).runs).toEqual([]);
		expect(
			cupUpsets(ties)
				.map((u) => u.cup)
				.sort(),
		).toEqual([COMMUNITY_SHIELD_ID, SUPERCOPA_ID]);
	});
});
