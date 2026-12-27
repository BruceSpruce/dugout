import { describe, expect, it } from "vitest";

import {
	COACH_MARKET,
	hiringChain,
	humanOffers,
	longestLossRun,
	type MarketSeat,
	median,
	newCoachPoints,
	sackings,
} from "./coach-market";
import { seedPoints } from "./coach-points";
import { createRng, type Rng } from "./rng";

const seat = (over: Partial<MarketSeat> & { clubId: number }): MarketSeat => ({
	coachId: over.clubId + 1000,
	tier: 1,
	isHuman: false,
	lossRunSinceLastWindow: 0,
	cupUpsetSinceLastWindow: false,
	relegated: false,
	...over,
});

/** Every draw is `value`. */
const constant =
	(value: number): Rng =>
	() =>
		value;

describe("sackings", () => {
	it("never sacks a tier-5 coach, and skips the human without humanRng", () => {
		const bad = {
			lossRunSinceLastWindow: 20,
			cupUpsetSinceLastWindow: true,
			relegated: true,
		};
		const out = sackings({
			window: "summer",
			seats: [
				seat({ clubId: 1, isHuman: true, ...bad }),
				seat({ clubId: 2, tier: 5, ...bad }),
				seat({ clubId: 3, tier: 4, ...bad }),
			],
			rng: constant(0),
		});
		expect(out).toEqual([{ coachId: 1003, reason: "losses" }]);
	});

	it("sacks the human by the same criteria with humanRng, tier 5 never", () => {
		const bad = { lossRunSinceLastWindow: 20 };
		const seats = [
			seat({ clubId: 1, isHuman: true, ...bad }),
			seat({ clubId: 2, tier: 5, isHuman: true, ...bad }),
		];
		// The AI rng never fires, the human's does: the human stream decides.
		expect(
			sackings({
				window: "winter",
				seats,
				rng: constant(0.99),
				humanRng: constant(0),
			}),
		).toEqual([{ coachId: 1001, reason: "losses" }]);
		expect(
			sackings({
				window: "winter",
				seats,
				rng: constant(0),
				humanRng: constant(0.99),
			}),
		).toEqual([]);
	});

	it("AI draws are identical with and without a human seat", () => {
		const ai = Array.from({ length: 40 }, (_, i) =>
			seat({
				clubId: i * 2 + 2,
				tier: 1 + (i % 4),
				lossRunSinceLastWindow: i % 7,
				cupUpsetSinceLastWindow: i % 5 === 0,
				relegated: i % 9 === 0,
			}),
		);
		const human = seat({
			clubId: 5,
			isHuman: true,
			coachId: 9999,
			lossRunSinceLastWindow: 9,
		});
		const without = sackings({
			window: "summer",
			seats: ai,
			rng: createRng(7),
		});
		const withHuman = sackings({
			window: "summer",
			seats: [...ai, human],
			rng: createRng(7),
			humanRng: createRng(8),
		}).filter((s) => s.coachId !== 9999);
		expect(withHuman).toEqual(without);
	});

	it("sacks a club relegated into the pool by its previous tier", () => {
		const relegated = seat({
			clubId: 1,
			tier: 5,
			previousTier: 4,
			relegated: true,
		});
		const out = (window: "summer" | "winter", s: MarketSeat) =>
			sackings({ window, seats: [s], rng: constant(0) });
		expect(out("summer", relegated)).toEqual([
			{ coachId: 1001, reason: "relegation" },
		]);
		// A pool club that was in the pool before stays untouchable.
		expect(out("summer", { ...relegated, previousTier: 5 })).toEqual([]);
		// A club promoted from the pool is judged by its new tier.
		expect(
			out("summer", seat({ clubId: 2, tier: 4, previousTier: 5 })),
		).toEqual([{ coachId: 1002, reason: "random" }]);
	});

	it("applies each criterion at its threshold", () => {
		const below = (p: number) => constant(p - 1e-9);
		const at = (p: number) => constant(p);
		const run = COACH_MARKET.lossRun;
		const losses = (rng: Rng, lossRun: number) =>
			sackings({
				window: "winter",
				seats: [seat({ clubId: 1, lossRunSinceLastWindow: lossRun })],
				rng,
			});
		// The random chance is smaller than the loss chance, so `at` the loss chance fires nothing.
		expect(losses(below(COACH_MARKET.lossRunSackChance), run)).toEqual([
			{ coachId: 1001, reason: "losses" },
		]);
		expect(losses(at(COACH_MARKET.lossRunSackChance), run)).toEqual([]);
		expect(
			losses(below(COACH_MARKET.lossRunSackChance), run - 1).map(
				(s) => s.reason,
			),
		).not.toContain("losses");

		const relegated = (window: "summer" | "winter") =>
			sackings({
				window,
				seats: [seat({ clubId: 1, relegated: true })],
				rng: below(COACH_MARKET.relegationSackChance),
			});
		expect(relegated("summer")).toEqual([
			{ coachId: 1001, reason: "relegation" },
		]);
		expect(relegated("winter").map((s) => s.reason)).not.toContain(
			"relegation",
		);

		expect(
			sackings({
				window: "winter",
				seats: [seat({ clubId: 1, cupUpsetSinceLastWindow: true })],
				rng: below(COACH_MARKET.cupUpsetSackChance),
			}),
		).toEqual([{ coachId: 1001, reason: "cupUpset" }]);

		expect(
			sackings({
				window: "winter",
				seats: [seat({ clubId: 1 })],
				rng: below(COACH_MARKET.randomSackChance),
			}),
		).toEqual([{ coachId: 1001, reason: "random" }]);
		expect(
			sackings({
				window: "winter",
				seats: [seat({ clubId: 1 })],
				rng: at(COACH_MARKET.randomSackChance),
			}),
		).toEqual([]);
	});

	it("is deterministic for a seed and independent of the seat order", () => {
		const seats = Array.from({ length: 92 }, (_, i) =>
			seat({
				clubId: i + 1,
				tier: 1 + (i % 4),
				lossRunSinceLastWindow: i % 7,
				cupUpsetSinceLastWindow: i % 5 === 0,
				relegated: i % 9 === 0,
			}),
		);
		const a = sackings({ window: "summer", seats, rng: createRng(42) });
		const b = sackings({
			window: "summer",
			seats: [...seats].reverse(),
			rng: createRng(42),
		});
		expect(b).toEqual(a);
		const c = sackings({ window: "summer", seats, rng: createRng(43) });
		expect(c).not.toEqual(a);
	});
});

describe("newCoachPoints", () => {
	it("gives the seed points of the lower half of the tier", () => {
		expect(newCoachPoints(1)).toBe(
			seedPoints({ tier: 1, position: 15, clubs: 20 }),
		);
		expect(newCoachPoints(4)).toBe(
			seedPoints({ tier: 4, position: 18, clubs: 24 }),
		);
		expect(newCoachPoints(1)).toBeLessThan(
			seedPoints({ tier: 1, position: 10, clubs: 20 }),
		);
		expect(() => newCoachPoints(6)).toThrow();
	});
});

describe("hiringChain", () => {
	const employed = [
		{ coachId: 11, clubId: 1, tier: 1, points: 2000, isHuman: false },
		{ coachId: 12, clubId: 2, tier: 1, points: 1000, isHuman: false },
		{ coachId: 21, clubId: 3, tier: 2, points: 900, isHuman: false },
		{ coachId: 22, clubId: 4, tier: 2, points: 300, isHuman: false },
		{ coachId: 23, clubId: 5, tier: 2, points: 5000, isHuman: true },
		{ coachId: 31, clubId: 6, tier: 3, points: 350, isHuman: false },
	];
	const tierMedians = { 1: 1500, 2: 600, 3: 200 };
	const fresh = (tier: number) => tier * 7;

	const check = (hires: ReturnType<typeof hiringChain>, vacant: number[]) => {
		// Every vacancy (original and opened by a poach) is filled exactly once.
		const filled = hires.map((h) => h.clubId);
		expect(new Set(filled).size).toBe(filled.length);
		const opened = hires.flatMap((h) =>
			typeof h.from === "object" ? [h.from.clubId] : [],
		);
		expect(new Set(filled)).toEqual(new Set([...vacant, ...opened]));
		// Each coach moves at most once; never the human.
		const moved = hires.flatMap((h) =>
			typeof h.coachId === "number" ? [h.coachId] : [],
		);
		expect(new Set(moved).size).toBe(moved.length);
		expect(moved).not.toContain(23);
	};

	it("fills a vacancy with the best unemployed coach", () => {
		const hires = hiringChain({
			vacancies: [{ clubId: 6, tier: 3 }],
			unemployed: [
				{ coachId: 90, points: 50 },
				{ coachId: 91, points: 80 },
			],
			employed: employed.filter((e) => e.clubId !== 6),
			tierMedians,
			newCoachPoints: fresh,
		});
		expect(hires).toEqual([{ clubId: 6, coachId: 91, from: "unemployed" }]);
	});

	it("poaches a good lower-tier coach (never the human) and fills the chain", () => {
		const hires = hiringChain({
			vacancies: [{ clubId: 2, tier: 1 }],
			unemployed: [{ coachId: 90, points: 100 }],
			employed: employed.filter((e) => e.clubId !== 2),
			tierMedians,
			newCoachPoints: fresh,
		});
		// 21 (900 >= 0.5 x 1500) beats the unemployed 90; the human 23 (5000) is untouchable.
		expect(COACH_MARKET.poachMinShare * tierMedians[1]).toBeLessThanOrEqual(
			900,
		);
		expect(hires[0]).toEqual({ clubId: 2, coachId: 21, from: { clubId: 3 } });
		// Club 3 (tier 2) then takes the best of 90 (100) and 31 (350 >= 0.5 x 600): a second poach.
		expect(hires[1]).toEqual({ clubId: 3, coachId: 31, from: { clubId: 6 } });
		expect(hires[2]).toEqual({ clubId: 6, coachId: 90, from: "unemployed" });
		expect(hires).toHaveLength(3);
		check(hires, [2]);
	});

	it("takes a new coach when nobody qualifies, and never moves a coach twice", () => {
		const hires = hiringChain({
			vacancies: [
				{ clubId: 1, tier: 1 },
				{ clubId: 6, tier: 3 },
			],
			unemployed: [{ coachId: 11, points: 2000 }],
			employed: employed.filter((e) => e.clubId !== 1 && e.clubId !== 6),
			tierMedians: { 1: 1e6, 2: 1e6, 3: 1e6 },
			newCoachPoints: fresh,
			moved: [11],
		});
		expect(hires).toEqual([
			{ clubId: 1, coachId: { new: true, points: 7 }, from: "new" },
			{ clubId: 6, coachId: { new: true, points: 21 }, from: "new" },
		]);
		check(hires, [1, 6]);
	});

	it("fills every vacancy of a large random market, each coach moving at most once", () => {
		const rng = createRng(5);
		const big = Array.from({ length: 116 }, (_, i) => ({
			coachId: 100 + i,
			clubId: i + 1,
			tier: 1 + Math.floor(i / 24),
			points: Math.round(rng() * 1000),
			isHuman: i === 50,
		}));
		const vacant = [3, 30, 31, 60, 90, 99];
		const hires = hiringChain({
			vacancies: vacant.map((clubId) => ({
				clubId,
				tier: 1 + Math.floor((clubId - 1) / 24),
			})),
			unemployed: [{ coachId: 1, points: 10 }],
			employed: big.filter((e) => !vacant.includes(e.clubId)),
			tierMedians: { 1: 400, 2: 400, 3: 400, 4: 400, 5: 400 },
			newCoachPoints: fresh,
		});
		check(hires, vacant);
		expect(hires.some((h) => typeof h.from === "object")).toBe(true);
	});
});

describe("humanOffers", () => {
	const tierMedians = { 1: 1000, 2: 600, 3: 400, 4: 200, 5: 100 };
	const base = {
		humanTier: 2,
		points: 500,
		tierMedians,
		replaceable: [],
	};
	const v = (clubId: number, tier: number) => ({ clubId, tier });

	it("employed: exactly poachMinShare x median qualifies, below does not", () => {
		const at = COACH_MARKET.poachMinShare * tierMedians[1];
		const offer = (points: number) =>
			humanOffers({
				...base,
				status: "employed",
				points,
				vacancies: [v(1, 1)],
			});
		expect(offer(at)).toHaveLength(1);
		expect(offer(at - 1)).toEqual([]);
	});

	it("employed: no lower tier, none without a median or a vacancy, max 3 in order", () => {
		const offers = humanOffers({
			...base,
			status: "employed",
			points: 5000,
			vacancies: [
				v(9, 2),
				v(8, 3),
				v(7, 1),
				v(3, 2),
				v(2, 1),
				v(1, 2),
				v(6, 9),
			],
		});
		expect(offers.map((o) => [o.tier, o.clubId])).toEqual([
			[1, 2],
			[1, 7],
			[2, 1],
		]);
		expect(offers.every((o) => o.kind === "vacancy")).toBe(true);
		expect(humanOffers({ ...base, status: "employed", vacancies: [] })).toEqual(
			[],
		);
		expect(
			humanOffers({
				...base,
				status: "employed",
				points: 5000,
				tierMedians: { 1: 1000 },
				vacancies: [v(1, 2)],
			}),
		).toEqual([]);
	});

	it("unemployed: target tier from points, vacancies of that tier and lower", () => {
		const offers = humanOffers({
			...base,
			status: "unemployed",
			humanTier: null,
			points: 300,
			vacancies: [v(1, 1), v(2, 2), v(4, 3), v(3, 3), v(5, 4), v(6, 4)],
		});
		// 300 >= 0.5 x 600 (tier 2) but < 0.5 x 1000: target tier 2.
		expect(offers.map((o) => [o.tier, o.clubId])).toEqual([
			[2, 2],
			[3, 3],
			[3, 4],
		]);
	});

	it("unemployed: below every median falls back to tier 5", () => {
		const offers = humanOffers({
			...base,
			status: "unemployed",
			humanTier: null,
			points: 1,
			vacancies: [v(1, 4), v(2, 5)],
		});
		expect(offers.map((o) => [o.tier, o.clubId])).toEqual([[5, 2]]);
	});

	it("unemployed: replace offer only without a vacancy, lowest points, next tier down", () => {
		const replaceable = [
			{ coachId: 31, clubId: 11, tier: 2, points: 400 },
			{ coachId: 30, clubId: 12, tier: 2, points: 400 },
			{ coachId: 32, clubId: 13, tier: 2, points: 700 },
			{ coachId: 41, clubId: 14, tier: 3, points: 10 },
		];
		const input = {
			...base,
			status: "unemployed" as const,
			humanTier: null,
			points: 300,
			replaceable,
		};
		expect(humanOffers({ ...input, vacancies: [] })).toEqual([
			{ clubId: 12, tier: 2, kind: "replace", replacedCoachId: 30 },
		]);
		// A qualifying vacancy suppresses the replace offer.
		expect(
			humanOffers({ ...input, vacancies: [v(20, 4)] }).map((o) => o.kind),
		).toEqual(["vacancy"]);
		// Nobody replaceable in the target tier (moved coaches are not passed): next lower tier.
		expect(
			humanOffers({
				...input,
				vacancies: [],
				replaceable: replaceable.filter((r) => r.tier !== 2),
			}),
		).toEqual([{ clubId: 14, tier: 3, kind: "replace", replacedCoachId: 41 }]);
		expect(humanOffers({ ...input, vacancies: [], replaceable: [] })).toEqual(
			[],
		);
	});
});

describe("humanOffers of several countries", () => {
	const tierMedians = { 1: 1000, 2: 600, 3: 400, 4: 200, 5: 100 };
	const en = (clubId: number, tier: number) => ({
		clubId,
		tier,
		country: "England" as const,
	});
	const es = (clubId: number, tier: number) => ({
		clubId,
		tier,
		country: "Spain" as const,
	});
	const offers = (over: Partial<Parameters<typeof humanOffers>[0]>) =>
		humanOffers({
			status: "employed",
			humanTier: 4,
			points: 5000,
			vacancies: [],
			tierMedians,
			replaceable: [],
			homeCountry: "England",
			...over,
		}).map((o) => [o.clubId, o.kind]);
	const clubs = (over: Partial<Parameters<typeof humanOffers>[0]>) =>
		offers(over).map(([clubId]) => clubId);

	it("one country or none given: tier, then club id", () => {
		const vacancies = [en(9, 2), en(7, 1), en(3, 2), en(2, 1)];
		expect(clubs({ vacancies })).toEqual([2, 7, 3]);
		expect(clubs({ vacancies, homeCountry: "Spain" })).toEqual([2, 7, 3]);
		expect(
			clubs({
				vacancies: vacancies.map(({ clubId, tier }) => ({ clubId, tier })),
				homeCountry: undefined,
			}),
		).toEqual([2, 7, 3]);
	});

	it("countries take turns within a tier, the home country first", () => {
		const vacancies = [es(102, 2), es(101, 2), en(3, 2), en(2, 2), en(1, 2)];
		expect(clubs({ vacancies })).toEqual([1, 101, 2]);
		expect(clubs({ vacancies, homeCountry: "Spain" })).toEqual([101, 1, 102]);
	});

	it("every tier starts anew with the home country, a better tier goes first", () => {
		expect(
			clubs({ vacancies: [en(1, 1), es(101, 2), en(2, 2), en(3, 2)] }),
		).toEqual([1, 2, 101]);
		expect(
			clubs({
				vacancies: [en(1, 3), es(101, 1), es(102, 1), es(103, 2)],
			}),
		).toEqual([101, 102, 103]);
	});

	it("unemployed: without a home vacancy in the first 3, the last place is kept for home", () => {
		const abroad = [es(101, 1), es(102, 1), es(103, 2)];
		const replaceable = [
			{ coachId: 11, clubId: 1, tier: 3, points: 50, country: "England" },
			{ coachId: 12, clubId: 2, tier: 3, points: 40, country: "England" },
			{ coachId: 13, clubId: 104, tier: 1, points: 1, country: "Spain" },
		] as const;
		const idle = {
			status: "unemployed" as const,
			humanTier: null,
			replaceable: [...replaceable],
		};
		// A home vacancy further down.
		expect(
			offers({ ...idle, vacancies: [...abroad, en(6, 4), en(5, 4)] }),
		).toEqual([
			[101, "vacancy"],
			[102, "vacancy"],
			[5, "vacancy"],
		]);
		// None: the home replace offer; the same vacancies before anybody replaceable is known.
		expect(offers({ ...idle, vacancies: abroad })).toEqual([
			[101, "vacancy"],
			[102, "vacancy"],
			[2, "replace"],
		]);
		expect(clubs({ ...idle, vacancies: abroad, replaceable: [] })).toEqual([
			101, 102,
		]);
		// A human from Spain needs nothing kept.
		expect(clubs({ ...idle, vacancies: abroad, homeCountry: "Spain" })).toEqual(
			[101, 102, 103],
		);
		// A home vacancy above his target tier does not qualify.
		expect(
			offers({ ...idle, points: 200, vacancies: [en(1, 1), es(101, 4)] }),
		).toEqual([
			[101, "vacancy"],
			[2, "replace"],
		]);
	});

	it("unemployed: a replace offer alone comes from home, from abroad only without one", () => {
		const replaceable = [
			{ coachId: 13, clubId: 104, tier: 1, points: 1, country: "Spain" },
			{ coachId: 11, clubId: 1, tier: 4, points: 50, country: "England" },
		] as const;
		const of = (r: readonly (typeof replaceable)[number][]) =>
			offers({ status: "unemployed", humanTier: null, replaceable: [...r] });
		expect(of(replaceable)).toEqual([[1, "replace"]]);
		expect(of(replaceable.slice(0, 1))).toEqual([[104, "replace"]]);
	});
});

describe("helpers", () => {
	it("median and longest loss run", () => {
		expect(median([])).toBe(0);
		expect(median([3, 1, 2])).toBe(2);
		expect(median([4, 1, 2, 3])).toBe(2.5);
		expect(longestLossRun([])).toBe(0);
		expect(longestLossRun([true, true, false, true, true, true, false])).toBe(
			3,
		);
	});
});
