import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { PlayerAttributes, Position } from "./attributes";
import { bonusStake } from "./board-goal";
import { createRng, type Rng } from "./rng";
import { bestElevenFor } from "./tactics";
import {
	ageFactor,
	canJoin,
	canLeave,
	leagueFloors,
	marketOverall,
	type PlannedTransfer,
	planTransferWindow,
	STREAM_TRANSFERS,
	TRANSFERS,
	type TransferClub,
	type TransferInput,
	transferIncome,
	transferPrice,
} from "./transfers";

const TIERS = [1, 2, 3, 4, 5];
/** FR-032 measurement of 2026-12-23; the pool floor is made up. */
const FLOORS = { 1: 44, 2: 40.2, 3: 28.5, 4: 26.2, 5: 20 };
/** One age per band, plus unknown. */
const AGES = [18, 23, 24, 29, 30, 31, 32, 33, 34, 40, null];

const player = (
	playerId: number,
	clubId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId,
	position,
	minutes: 900,
	attack: overall,
	creativity: overall,
	defense: overall,
	goalkeeping: overall,
	discipline: overall,
	overall,
	values: flatValues(overall),
	heightCm: null,
});

const SHAPE: [Position, number][] = [
	["Goalkeeper", 3],
	["Defender", 9],
	["Midfielder", 9],
	["Attacker", 6],
];

/** A random world of `clubs` clubs per tier with 27 players each. */
function world(
	seed: number,
	options: { clubs?: number; points?: number; window?: "summer" | "winter" },
): TransferInput {
	const rng = createRng(seed);
	const clubs: TransferClub[] = [];
	const squads = new Map<number, PlayerAttributes[]>();
	const ages = new Map<number, number | null>();
	let nextId = 1;
	for (const tier of TIERS) {
		for (let c = 0; c < (options.clubs ?? 8); c++) {
			const clubId = tier * 100 + c;
			const level = (FLOORS[tier as 1] ?? 0) + rng() * 15;
			clubs.push({
				clubId,
				coachId: clubId + 1000,
				tier,
				points: options.points ?? rng() * 30 * bonusStake(tier),
				formation: "4-4-2",
			});
			const squad: PlayerAttributes[] = [];
			for (const [position, n] of SHAPE) {
				for (let i = 0; i < n; i++) {
					const id = nextId++;
					squad.push(player(id, clubId, position, level + rng() * 14 - 7));
					ages.set(id, 17 + Math.floor(rng() * 19));
				}
			}
			squads.set(clubId, squad);
		}
	}
	return {
		window: options.window ?? "summer",
		clubs,
		squads,
		ages,
		injuredIds: new Set(),
		floors: FLOORS,
	};
}

const plan = (input: TransferInput, seed = 7) =>
	planTransferWindow(input, createRng(seed));

/** Every coach looks for a purchase as long as the limit allows. */
const eager: Rng = () => 0;

/** The squads and balances after the moves, applied one by one with the rules checked. */
function replay(input: TransferInput, moves: PlannedTransfer[]) {
	const squads = new Map(
		[...input.squads].map(([id, s]) => [id, [...s]] as const),
	);
	const points = new Map(input.clubs.map((c) => [c.clubId, c.points]));
	for (const m of moves) {
		const from = squads.get(m.fromClubId) as PlayerAttributes[];
		const to = squads.get(m.toClubId) as PlayerAttributes[];
		const p = from.find((x) => x.playerId === m.playerId) as PlayerAttributes;
		expect(canLeave(from, p)).toBe(true);
		expect(canJoin(to)).toBe(true);
		squads.set(
			m.fromClubId,
			from.filter((x) => x !== p),
		);
		to.push(p);
		const left = (points.get(m.toClubId) as number) - m.price;
		expect(left).toBeGreaterThanOrEqual(
			TRANSFERS.aiReserveStakes * bonusStake(m.buyerTier) - 1e-9,
		);
		points.set(m.toClubId, left);
		points.set(m.fromClubId, (points.get(m.fromClubId) as number) + m.income);
	}
	return { squads, points };
}

const countBy = (moves: PlannedTransfer[], key: "fromClubId" | "toClubId") => {
	const counts = new Map<number, number>();
	for (const m of moves) counts.set(m[key], (counts.get(m[key]) ?? 0) + 1);
	return Math.max(0, ...counts.values());
};

describe("transfer prices", () => {
	it("has its own rng stream", () => {
		expect(STREAM_TRANSFERS).toBe(22);
	});

	it("scales by age band, unknown age as 27", () => {
		expect(AGES.map(ageFactor)).toEqual([
			1.2, 1.2, 1, 1, 0.75, 0.75, 0.5, 0.5, 0.3, 0.3, 1,
		]);
	});

	it("is priced in the higher of the two leagues", () => {
		for (const buyerTier of TIERS) {
			for (const sellerTier of TIERS) {
				const high = Math.min(buyerTier, sellerTier) as 1;
				for (const age of AGES) {
					const price = transferPrice({
						overall: 60,
						age,
						buyerTier,
						sellerTier,
						floors: FLOORS,
					});
					expect(price).toBeCloseTo(
						0.3 * (60 - FLOORS[high]) * ageFactor(age) * bonusStake(high),
						9,
					);
				}
			}
		}
		const at = (age: number) =>
			transferPrice({
				overall: 54,
				age,
				buyerTier: 1,
				sellerTier: 2,
				floors: FLOORS,
			});
		// 0.3 x (54 - 44) x factor x 200
		expect([20, 27, 31, 33, 36].map((age) => Math.round(at(age)))).toEqual([
			720, 600, 450, 300, 180,
		]);
	});

	it("never goes below half a stake", () => {
		for (const overall of [1, 44, 44.5]) {
			expect(
				transferPrice({
					overall,
					age: 36,
					buyerTier: 1,
					sellerTier: 3,
					floors: FLOORS,
				}),
			).toBe(0.5 * bonusStake(1));
		}
	});

	it("pays nothing at or below the seller's floor", () => {
		for (const sellerTier of TIERS) {
			const floor = FLOORS[sellerTier as 1];
			const terms = { age: 25, buyerTier: 1, sellerTier, floors: FLOORS };
			expect(transferIncome({ ...terms, overall: floor })).toBe(0);
			expect(transferIncome({ ...terms, overall: floor - 5 })).toBe(0);
			expect(
				transferIncome({ ...terms, overall: floor + 0.1 }),
			).toBeGreaterThan(0);
		}
	});

	it("pays 95% of the value in the seller's league", () => {
		// 0.95 x 0.3 x (60 - 28.5) x 20, buyer from tier 1 or 3
		for (const buyerTier of [3, 4]) {
			expect(
				transferIncome({
					overall: 60,
					age: 27,
					buyerTier,
					sellerTier: 3,
					floors: FLOORS,
				}),
			).toBeCloseTo(179.55, 9);
		}
	});

	it("never pays more than 95% of the price", () => {
		for (const buyerTier of TIERS) {
			for (const sellerTier of TIERS) {
				for (const age of AGES) {
					for (let tenths = 10; tenths <= 999; tenths++) {
						const terms = {
							overall: tenths / 10,
							age,
							buyerTier,
							sellerTier,
							floors: FLOORS,
						};
						const income = transferIncome(terms);
						expect(income).toBeGreaterThanOrEqual(0);
						if (income > TRANSFERS.sellerShare * transferPrice(terms)) {
							expect.fail(JSON.stringify(terms));
						}
					}
				}
			}
		}
	});

	it("counts half of what a prospect misses to his potential", () => {
		const at = (potential: number | null, age: number | null) =>
			marketOverall({ overall: 50, potential, age });
		expect([at(70, 18), at(70, 23), at(70, 24), at(70, null)]).toEqual([
			60, 60, 50, 50,
		]);
		expect([at(null, 18), at(50, 18), at(40, 18)]).toEqual([50, 50, 50]);

		const terms = { overall: 50, buyerTier: 1, sellerTier: 2, floors: FLOORS };
		const price = (potential: number | null, age: number) =>
			transferPrice({ ...terms, potential, age });
		// 0.3 x (overall - 44) x factor x 200, by the market overall 50 / 55 / 60 / 50
		expect(
			[price(null, 20), price(60, 20), price(70, 20), price(70, 27)].map(
				Math.round,
			),
		).toEqual([432, 792, 1152, 360]);
		// Below the floor of tier 2 (40.2) by his overall, above it by his potential.
		const raw = { ...terms, overall: 35, age: 18 };
		expect(transferIncome(raw)).toBe(0);
		expect(transferIncome({ ...raw, potential: 45 })).toBe(0);
		expect(transferIncome({ ...raw, potential: 60 })).toBeCloseTo(
			0.95 * 0.3 * (47.5 - 40.2) * 1.2 * 60,
			9,
		);
	});

	it("never pays more than 95% of the price of a prospect", () => {
		for (const buyerTier of TIERS) {
			for (const sellerTier of TIERS) {
				for (let overall = 5; overall <= 95; overall += 1.7) {
					for (let potential = overall; potential <= 99; potential += 2.3) {
						const terms = {
							overall,
							potential,
							age: 19,
							buyerTier,
							sellerTier,
							floors: FLOORS,
						};
						expect(transferIncome(terms)).toBeLessThanOrEqual(
							TRANSFERS.sellerShare * transferPrice(terms),
						);
					}
				}
			}
		}
	});

	it("refuses a tier without a floor", () => {
		expect(() =>
			transferPrice({
				overall: 50,
				age: 20,
				buyerTier: 1,
				sellerTier: 2,
				floors: {},
			}),
		).toThrow("no floor");
	});
});

describe("leagueFloors", () => {
	it("takes the 10th percentile of the best elevens of a tier", () => {
		const { squads } = world(3, { clubs: 3 });
		const tier = new Map([...squads].filter(([id]) => id >= 500));
		const overalls = [...tier.values()]
			.flatMap((s) => bestElevenFor([...s], "4-4-2"))
			.map((s) => s.player?.overall as number)
			.sort((a, b) => a - b);
		expect(overalls).toHaveLength(33);
		expect(leagueFloors(new Map([[5, tier]]), new Map())).toEqual({
			5: overalls[3],
		});
	});
});

describe("squad bounds", () => {
	const squad = (counts: number[]) =>
		SHAPE.flatMap(([position], i) =>
			Array.from({ length: counts[i] ?? 0 }, () => ({ position })),
		);

	it("keeps the size and the position minimum of a seller", () => {
		const s = squad([2, 7, 7, 5]);
		expect(canLeave(s, { position: "Goalkeeper" })).toBe(false);
		expect(canLeave(s, { position: "Defender" })).toBe(true);
		expect(canLeave(squad([3, 6, 7, 5]), { position: "Defender" })).toBe(false);
		expect(canLeave(squad([3, 7, 7, 3]), { position: "Attacker" })).toBe(false);
		expect(canLeave(squad([3, 7, 6, 4]), { position: "Defender" })).toBe(false);
	});

	it("keeps the size of a buyer within the maximum", () => {
		expect(canJoin(new Array(59))).toBe(true);
		expect(canJoin(new Array(60))).toBe(false);
	});
});

describe("planTransferWindow", () => {
	it("moves players within the rules", () => {
		for (const window of ["summer", "winter"] as const) {
			for (let seed = 1; seed <= 5; seed++) {
				const input = world(seed, { window });
				const moves = plan(input, seed);
				expect(moves.length).toBeGreaterThan(0);
				replay(input, moves);
				const limit = TRANSFERS.limits[window];
				expect(countBy(moves, "toClubId")).toBeLessThanOrEqual(limit);
				expect(countBy(moves, "fromClubId")).toBeLessThanOrEqual(limit);
				expect(new Set(moves.map((m) => m.playerId)).size).toBe(moves.length);
				for (const m of moves) {
					const terms = { ...m, floors: input.floors };
					expect(m.price).toBe(transferPrice(terms));
					expect(m.income).toBe(transferIncome(terms));
					expect(m.income).toBeGreaterThan(0);
					expect(m.age).toBeLessThanOrEqual(TRANSFERS.aiMaxAge);
					expect(m.fromClubId).not.toBe(m.toClubId);
					expect(m.buyerCoachId).toBe(m.toClubId + 1000);
					expect(m.sellerCoachId).toBe(m.fromClubId + 1000);
					expect(m.buyerFloor).toBe(FLOORS[m.buyerTier as 1]);
					expect(m.sellerFloor).toBe(FLOORS[m.sellerTier as 1]);
				}
			}
		}
	});

	it("reaches but never passes the limits of eager coaches", () => {
		for (const window of ["summer", "winter"] as const) {
			const input = world(2, { window, points: 1e6 });
			const moves = planTransferWindow(input, eager);
			const limit = TRANSFERS.limits[window];
			expect(countBy(moves, "toClubId")).toBe(limit);
			expect(countBy(moves, "fromClubId")).toBeLessThanOrEqual(limit);
			replay(input, moves);
		}
	});

	it("keeps the reserve: nobody with only that buys", () => {
		const input = world(4, {});
		const poor = {
			...input,
			clubs: input.clubs.map((c) => ({
				...c,
				points: TRANSFERS.aiReserveStakes * bonusStake(c.tier),
			})),
		};
		// Income of a sale may be spent, the reserve may not.
		replay(poor, plan(poor));
		expect(planTransferWindow(poor, eager)).toEqual([]);
	});

	it("never buys an injured player", () => {
		const input = world(5, { points: 1e6 });
		const first = plan(input);
		const injured = new Set(first.map((m) => m.playerId));
		const second = plan({ ...input, injuredIds: injured });
		expect(second.some((m) => injured.has(m.playerId))).toBe(false);
	});

	it("does not let a squad at the minimum sell", () => {
		const input = world(6, { points: 1e6 });
		const squads = new Map(
			[...input.squads].map(([id, s]) => {
				const left = { ...TRANSFERS.squad.positions };
				return [id, s.filter((p) => left[p.position]-- > 0)] as const;
			}),
		);
		expect(planTransferWindow({ ...input, squads }, eager)).toEqual([]);
	});

	it("does not depend on the order of the input and leaves it unchanged", () => {
		const input = world(8, {});
		const before = structuredClone(input);
		const moves = plan(input);
		expect(input).toEqual(before);
		const shuffled: TransferInput = {
			...input,
			clubs: [...input.clubs].reverse(),
			squads: new Map(
				[...input.squads]
					.reverse()
					.map(([id, s]) => [id, [...s].reverse()] as const),
			),
		};
		expect(plan(shuffled)).toEqual(moves);
	});
});

describe("the choice of an AI coach", () => {
	const BUYER = 1;
	const SELLER = 2;

	/**
	 * Two clubs of tier 4 (floor 26.2): a rich buyer whose players are all `level`, and a seller
	 * without points whose `attackers` are the only players better than that.
	 */
	function market(
		level: number,
		attackers: number[],
		buyerSize = 27,
	): TransferInput {
		let nextId = 1;
		const squadOf = (clubId: number, value: number, own?: number[]) =>
			SHAPE.flatMap(([position, n]) =>
				position === "Attacker" && own
					? own.map((v) => player(nextId++, clubId, position, v))
					: Array.from({ length: n }, () =>
							player(nextId++, clubId, position, value),
						),
			);
		const buyer = squadOf(BUYER, level);
		while (buyer.length < buyerSize) {
			buyer.push(player(nextId++, BUYER, "Defender", 1));
		}
		const squads = new Map([
			[BUYER, buyer],
			[SELLER, squadOf(SELLER, 10, attackers)],
		]);
		return {
			window: "summer",
			clubs: [BUYER, SELLER].map((clubId) => ({
				clubId,
				coachId: clubId + 1000,
				tier: 4,
				points: clubId === BUYER ? 1e6 : 0,
				formation: "4-4-2",
			})),
			squads,
			ages: new Map(
				[...squads.values()].flat().map((p) => [p.playerId, 27] as const),
			),
			injuredIds: new Set(),
			floors: FLOORS,
		};
	}
	const bought = (input: TransferInput, rng: Rng = eager) =>
		planTransferWindow(input, rng).map((m) => m.overall);

	it("sells a starter only when the income covers what the eleven loses", () => {
		expect(bought(market(40, [60, 38, 38, 38, 38, 38]))).toEqual([60]);
		expect(bought(market(40, [60, 30, 30, 30, 30, 30]))).toEqual([]);
	});

	it("buys only from the least gain up", () => {
		expect(bought(market(26, [27.5, 26.9, 26.9, 26.9, 26.9]))).toEqual([27.5]);
		expect(bought(market(26, [26.9, 26.5, 26.5, 26.5, 26.5]))).toEqual([]);
	});

	it("does not pay more than the gain is worth", () => {
		// Gain 10 x 0.9 stakes against a price of 0.3 x 33.8.
		expect(bought(market(50, [60, 58, 58, 58, 58]))).toEqual([]);
	});

	it("buys a prospect for his potential and stores it", () => {
		const input = market(40, [38, 38, 38, 38, 38, 38]);
		expect(bought(input)).toEqual([]);
		const squad = input.squads.get(SELLER) as PlayerAttributes[];
		const talent = squad.at(-1) as PlayerAttributes;
		const squads = new Map(input.squads).set(
			SELLER,
			squad.map((p) => (p === talent ? { ...p, potential: 64 } : p)),
		);
		const aged = (age: number) => ({
			...input,
			squads,
			ages: new Map(input.ages).set(talent.playerId, age),
		});
		expect(planTransferWindow(aged(24), eager)).toEqual([]);
		const moves = planTransferWindow(aged(19), eager);
		expect(moves).toHaveLength(1);
		expect(moves[0]).toMatchObject({
			playerId: talent.playerId,
			overall: 38,
			potential: 64,
			age: 19,
		});
		// 0.3 x (51 - 26.2) x 1.2 stakes
		expect(moves[0]?.price).toBeCloseTo(8.928 * bonusStake(4), 9);
	});

	it("weighs what the seller's eleven loses by the real overall", () => {
		const input = market(40, [40, 10, 10, 10, 10, 10]);
		const squad = input.squads.get(SELLER) as PlayerAttributes[];
		const talent = squad.find((p) => p.overall === 40) as PlayerAttributes;
		const squads = new Map(input.squads).set(
			SELLER,
			squad.map((p) => (p === talent ? { ...p, potential: 72 } : p)),
		);
		const ages = new Map(input.ages).set(talent.playerId, 19);
		// Income 0.95 x 0.3 x (56 - 26.2) x 1.2 = 10.19 stakes: below 0.35 x 30 = 10.5.
		expect(bought({ ...input, squads, ages })).toEqual([]);
		const richer = new Map(squads).set(
			SELLER,
			squad.map((p) => (p === talent ? { ...p, potential: 76 } : p)),
		);
		// 0.95 x 0.3 x (58 - 26.2) x 1.2 = 10.88 stakes; a drop of 48 would ask for 16.8.
		expect(bought({ ...input, squads: richer, ages })).toEqual([40]);
	});

	it("stops at the largest squad", () => {
		const attackers = [60, 59, 58, 57, 56, 55];
		expect(bought(market(40, attackers, 60))).toEqual([]);
		expect(bought(market(40, attackers, 59))).toHaveLength(1);
	});

	it("draws among the best candidates of the shortlist only", () => {
		// Worst first: every better one has to push another off the list.
		const attackers = [54, 55, 56, 57, 58, 59, 60];
		// Draws: order of the clubs, the seller's look, the buyer's look, the pick, no more looks.
		const picking = (pick: number): Rng => {
			const draws = [0, 0, 0, pick];
			return () => draws.shift() ?? 0.999;
		};
		expect(bought(market(40, attackers), picking(0))).toEqual([60]);
		expect(bought(market(40, attackers), picking(0.999))).toEqual([
			60 - (TRANSFERS.aiShortlist - 1),
		]);
	});
});
