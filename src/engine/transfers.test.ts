import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import pinnedMoves from "./__fixtures__/transfer-moves-pin.json";
import type { PlayerAttributes, Position } from "./attributes";
import { bonusStake } from "./board-goal";
import { createRng, type Rng } from "./rng";
import { bestElevenFor } from "./tactics";
import {
	ageFactor,
	arrivalsOf,
	attracts,
	buyersFor,
	CAREER_START,
	type ClubSquad,
	canJoin,
	canLeave,
	keepShare,
	leagueFloors,
	leaveRequests,
	marketFor,
	marketOverall,
	marketValue,
	type PlannedTransfer,
	planTransferWindow,
	progressOf,
	requestSeeds,
	STREAM_TRANSFER_REQUEST,
	STREAM_TRANSFERS,
	seasonsAtClub,
	TRANSFERS,
	type TransferClub,
	type TransferInput,
	transferIncome,
	transferPrice,
	type WindowTime,
	wantsAwayOf,
	wantsToLeave,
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

/** `world` with potentials for the young, injured players and other formations. */
function variedWorld(seed: number, window: "summer" | "winter"): TransferInput {
	const base = world(seed, { window });
	const formations = ["4-4-2", "4-3-3", "3-5-2"] as const;
	return {
		...base,
		clubs: base.clubs.map((c, i) => ({
			...c,
			formation: formations[i % formations.length] ?? "4-4-2",
		})),
		squads: new Map(
			[...base.squads].map(([clubId, squad]) => [
				clubId,
				squad.map((p) => ({
					...p,
					potential: p.overall + (p.playerId % 7) * 4 - 4,
				})),
			]),
		),
		injuredIds: new Set(
			[...base.ages.keys()].filter((playerId) => playerId % 11 === 0),
		),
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

describe("the plan without requests to leave", () => {
	it("has moves in every pinned window", () => {
		for (const window of ["summer", "winter"] as const) {
			const counts = Object.values(pinnedMoves[window]).map((m) => m.length);
			expect(counts).toHaveLength(4);
			expect(Math.min(...counts)).toBeGreaterThan(0);
		}
	});

	// Rows of the pin: player, from, to, price, income; written by the code before the requests.
	it("returns the pinned moves", () => {
		for (const window of ["summer", "winter"] as const) {
			for (const [seed, moves] of Object.entries(pinnedMoves[window])) {
				const planned = plan(variedWorld(Number(seed), window), Number(seed));
				expect(
					planned.map((m) => [
						m.playerId,
						m.fromClubId,
						m.toClubId,
						Number(m.price.toFixed(6)),
						Number(m.income.toFixed(6)),
					]),
				).toEqual(moves);
			}
		}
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

const at = (seasonNo: number, window: WindowTime["window"]): WindowTime => ({
	seasonNo,
	window,
});

describe("requests to leave", () => {
	it("has its own rng stream", () => {
		expect(STREAM_TRANSFER_REQUEST).toBe(26);
	});

	it("counts the seasons at the club, the winter as a half", () => {
		expect(seasonsAtClub(CAREER_START, at(1, "winter"))).toBe(0.5);
		expect(seasonsAtClub(CAREER_START, at(4, "summer"))).toBe(3);
		expect(seasonsAtClub(CAREER_START, at(4, "winter"))).toBe(3.5);
		expect(seasonsAtClub(at(2, "winter"), at(5, "summer"))).toBe(2.5);
		expect(seasonsAtClub(at(2, "winter"), at(5, "winter"))).toBe(3);
	});

	/** Whether some seed makes a player with this stay ask. */
	const everAsks = (seasons: number, injured = false) =>
		Array.from({ length: 200 }, (_, i) =>
			wantsToLeave({ seasons, injured }, i),
		).some(Boolean);

	it("starts after more than three seasons and spares the injured", () => {
		expect([2.5, 3, 3.5, 10].map((s) => everAsks(s))).toEqual([
			false,
			false,
			true,
			true,
		]);
		expect(everAsks(10, true)).toBe(false);
	});

	it("asks with a chance of 10% and draws the share evenly from 15 to 40%", () => {
		const seedOf = requestSeeds(5, at(4, "winter"));
		const ids = Array.from({ length: 40_000 }, (_, i) => i);
		const asking = ids.filter((id) =>
			wantsToLeave({ seasons: 4, injured: false }, seedOf(id)),
		);
		expect(asking.length / ids.length).toBeCloseTo(0.1, 2);
		// The share of those who ask, not of everybody: the first draw must not bend the second.
		const shares = asking.map((id) => keepShare(seedOf(id)));
		expect(Math.min(...shares)).toBeGreaterThanOrEqual(0.15);
		expect(Math.min(...shares)).toBeLessThan(0.16);
		expect(Math.max(...shares)).toBeLessThanOrEqual(0.4);
		expect(Math.max(...shares)).toBeGreaterThan(0.39);
		const mean = shares.reduce((n, x) => n + x, 0) / shares.length;
		expect(mean).toBeCloseTo(0.275, 2);
	});

	it("draws apart per season, window and key", () => {
		const seeds = [
			requestSeeds(5, at(4, "summer"))(1),
			requestSeeds(5, at(4, "winter"))(1),
			requestSeeds(5, at(5, "summer"))(1),
			requestSeeds(6, at(4, "summer"))(1),
			requestSeeds(5, at(4, "summer"))(2),
		];
		expect(new Set(seeds).size).toBe(5);
		expect(requestSeeds(5, at(4, "summer"), () => 2)(1)).toBe(seeds[4]);
	});

	it("takes the latest arrival of the ledger rows in any order", () => {
		const rows = [
			{ playerId: 1, ...at(2, "winter") },
			{ playerId: 1, ...at(3, "summer") },
			{ playerId: 1, ...at(2, "summer") },
			{ playerId: 2, ...at(1, "winter") },
		];
		const expected = new Map([
			[1, at(3, "summer")],
			[2, at(1, "winter")],
		]);
		expect(arrivalsOf(rows)).toEqual(expected);
		expect(arrivalsOf([...rows].reverse())).toEqual(expected);
	});

	it("finds the players of a window: long enough at the club and not injured", () => {
		const { squads, injuredIds } = variedWorld(1, "winter");
		const all = [...squads.values()].flat().map((p) => p.playerId);
		const arrivals = new Map(
			all.filter((id) => id % 2 === 0).map((id) => [id, at(2, "summer")]),
		);
		const asking = (now: WindowTime) =>
			wantsAwayOf({
				now,
				squads,
				arrivals,
				injuredIds,
				seedOf: requestSeeds(3, now),
			});
		expect(asking(at(4, "summer")).size).toBe(0);
		const winter = asking(at(4, "winter"));
		expect(winter.size).toBeGreaterThan(0);
		for (const id of winter) {
			expect(id % 2).toBe(1);
			expect(injuredIds.has(id)).toBe(false);
		}
		expect([...asking(at(5, "winter"))].some((id) => id % 2 === 0)).toBe(true);
	});

	it("values a player in the league of his club", () => {
		const terms = { overall: 60, potential: null, age: 27 };
		expect(marketValue(terms, 3, FLOORS)).toBeCloseTo(0.3 * 31.5 * 20, 9);
		expect(marketValue({ ...terms, overall: 10 }, 3, FLOORS)).toBe(10);
	});
});

const squadOf = (clubId: number, overall: number, firstId: number) => {
	let id = firstId;
	return SHAPE.flatMap(([position, n]) =>
		Array.from({ length: n }, () => player(id++, clubId, position, overall)),
	);
};

describe("attracts", () => {
	const club = (tier: number, overall: number, own = 0): ClubSquad => ({
		tier,
		formation: "4-4-2",
		squad: [
			...squadOf(tier, overall, 1000 * tier + overall),
			...(own > 0 ? [star(own)] : []),
		],
	});
	const star = (overall: number) => player(1, 9, "Attacker", overall);

	it("a club of a higher league, however weak", () => {
		expect(attracts(club(2, 10), club(3, 50, 60), star(60))).toBe(true);
	});

	it("in the same league a stronger best eleven, not an equal one", () => {
		const seller = club(3, 50, 50.5);
		expect(attracts(club(3, 51), seller, star(50.5))).toBe(true);
		expect(attracts(club(3, 40), seller, star(50.5))).toBe(false);
		expect(attracts(club(3, 50), club(3, 50), star(40))).toBe(false);
	});

	it("a starting place only for a player without one", () => {
		const reserve = club(3, 50, 45);
		const starter = club(3, 50, 55);
		for (const tier of [3, 4]) {
			expect(attracts(club(tier, 44), reserve, star(45))).toBe(true);
			expect(attracts(club(tier, 46), reserve, star(45))).toBe(false);
			expect(attracts(club(tier, 44), starter, star(55))).toBe(false);
		}
	});
});

describe("the market with requests", () => {
	const SELLER = 1;
	const BUYER = 2;
	const STAR = 5000;

	/**
	 * A seller of `sellerTier` with one attacker far better than the rest, so that no income covers
	 * his loss, and a rich buyer whose eleven is worse than that attacker.
	 */
	function duel(
		sellerTier: number,
		buyerTier: number,
		options: { star?: number; sellers?: number; buyers?: number } = {},
	): TransferInput {
		const sellers = squadOf(SELLER, options.sellers ?? 10, 1).slice(0, -1);
		const squads = new Map([
			[
				SELLER,
				[...sellers, player(STAR, SELLER, "Attacker", options.star ?? 60)],
			],
			[BUYER, squadOf(BUYER, options.buyers ?? 45, 1001)],
		]);
		return {
			window: "winter",
			clubs: [
				[SELLER, sellerTier],
				[BUYER, buyerTier],
			].map(([clubId, tier]) => ({
				clubId: clubId as number,
				coachId: (clubId as number) + 1000,
				tier: tier as number,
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
	const asking = (input: TransferInput): TransferInput => ({
		...input,
		wantsAway: new Set([STAR]),
	});
	/** The input without the club `clubId`, and that club as the user's. */
	const asUser = (input: TransferInput, clubId: number) => ({
		input: {
			...input,
			clubs: input.clubs.filter((c) => c.clubId !== clubId),
		},
		user: input.clubs.find((c) => c.clubId === clubId) as TransferClub,
	});

	it("waives the AI seller's refusal of a player who asks to leave", () => {
		const input = duel(4, 3);
		expect(planTransferWindow(input, eager)).toEqual([]);
		const terms = { overall: 60, age: 27, buyerTier: 3, sellerTier: 4 };
		expect(planTransferWindow(asking(input), eager)).toEqual([
			expect.objectContaining({
				playerId: STAR,
				price: transferPrice({ ...terms, floors: FLOORS }),
				income: transferIncome({ ...terms, floors: FLOORS }),
				onRequest: true,
			}),
		]);
	});

	it("waives the refusal of a player without an income too", () => {
		// 28 is below the floor of tier 3; he is a reserve and would start for the buyer.
		const input = duel(3, 4, { star: 28, buyers: 20, sellers: 40 });
		expect(planTransferWindow(input, eager)).toEqual([]);
		expect(planTransferWindow(asking(input), eager)).toMatchObject([
			{ playerId: STAR, income: 0, onRequest: true },
		]);
	});

	it("does not waive it for a club that does not attract him", () => {
		// A starter: neither a lower league nor a weaker eleven of his own.
		const lower = duel(3, 4, { star: 29, buyers: 20 });
		expect(planTransferWindow(asking(lower), eager)).toEqual([]);
		const weaker = duel(3, 3, { sellers: 35, buyers: 34, star: 90 });
		expect(planTransferWindow(weaker, eager)).toEqual([]);
		expect(planTransferWindow(asking(weaker), eager)).toEqual([]);
		const stronger = duel(3, 3, { sellers: 35, buyers: 41, star: 90 });
		expect(planTransferWindow(stronger, eager)).toEqual([]);
		expect(planTransferWindow(asking(stronger), eager)[0]).toMatchObject({
			playerId: STAR,
			onRequest: true,
		});
	});

	it("keeps the squad bounds, the limits and the buyer's own conditions", () => {
		const input = asking(duel(4, 3));
		const plan = (change: Partial<TransferInput>) =>
			planTransferWindow({ ...input, ...change }, eager);
		const own = input.squads.get(SELLER) as PlayerAttributes[];
		const attackers = own.filter((p) => p.position === "Attacker").slice(-3);
		const others = own.filter((p) => p.position !== "Attacker");
		const squads = new Map(input.squads).set(SELLER, [...others, ...attackers]);
		expect(plan({ squads })).toEqual([]);
		expect(plan({ injuredIds: new Set([STAR]) })).toEqual([]);
		expect(plan({ ages: new Map(input.ages).set(STAR, 32) })).toEqual([]);
		const progress = (moves: Parameters<typeof progressOf>[0]) =>
			plan({ progress: progressOf(moves) });
		const move = { playerId: 9000, fromClubId: 90, toClubId: 91 };
		expect(progress([move])).toHaveLength(1);
		expect(progress([{ ...move, fromClubId: SELLER }])).toEqual([]);
		expect(progress([{ ...move, toClubId: BUYER }])).toEqual([]);
		expect(progress([{ ...move, playerId: STAR }])).toEqual([]);
	});

	it("does not mark a sale the seller agreed to", () => {
		const input = asking(duel(4, 3, { sellers: 55 }));
		const moves = planTransferWindow(input, eager);
		expect(moves.map((m) => m.playerId)).toContain(STAR);
		expect(moves.some((m) => "onRequest" in m)).toBe(false);
	});

	it("moves nobody out of the rules in a whole world of requests", () => {
		let waived = 0;
		for (const window of ["summer", "winter"] as const) {
			for (let seed = 1; seed <= 4; seed++) {
				const varied = variedWorld(seed, window);
				// Some players far better than their squads: their clubs would not sell them.
				const isStar = (id: number) => id % 17 === 0;
				const squads = new Map(
					[...varied.squads].map(([clubId, squad]) => [
						clubId,
						squad.map((p) =>
							isStar(p.playerId)
								? player(p.playerId, clubId, p.position, p.overall + 30)
								: p,
						),
					]),
				);
				const input = { ...varied, squads };
				const wantsAway = new Set([...input.ages.keys()].filter(isStar));
				const moves = plan({ ...input, wantsAway }, seed);
				replay(input, moves);
				const limit = TRANSFERS.limits[window];
				expect(countBy(moves, "toClubId")).toBeLessThanOrEqual(limit);
				expect(countBy(moves, "fromClubId")).toBeLessThanOrEqual(limit);
				for (const m of moves) {
					if (!m.onRequest) continue;
					waived++;
					expect(wantsAway.has(m.playerId)).toBe(true);
				}
			}
		}
		expect(waived).toBeGreaterThan(0);
	});

	it("offers the user what the AI clubs would sell, whatever his balance", () => {
		const plain = asUser(duel(4, 3), BUYER);
		const offered = (input: TransferInput) =>
			marketFor(input, { ...plain.user, points: 0 }).map((o) => o.playerId);
		expect(offered(plain.input)).not.toContain(STAR);
		const offers = marketFor(asking(plain.input), plain.user);
		const star = offers.find((o) => o.playerId === STAR);
		expect(star).toMatchObject({
			fromClubId: SELLER,
			toClubId: BUYER,
			buyerCoachId: BUYER + 1000,
			wantsAway: true,
			onRequest: true,
		});
		expect(offered(asking(plain.input))).toContain(STAR);
	});

	it("agrees with the AI window about every seller", () => {
		const input = variedWorld(3, "summer");
		const wantsAway = new Set(
			[...input.ages.keys()].filter((id) => id % 9 === 0),
		);
		const { input: ai, user } = asUser({ ...input, wantsAway }, 203);
		const offers = new Map(
			marketFor(ai, user).map((o) => [o.playerId, o] as const),
		);
		const rich = { ...user, points: 1e6 };
		// The rich coach as an AI buyer picks only players the market offers, on the same terms.
		const moves = planTransferWindow(
			{ ...ai, clubs: [...ai.clubs, rich] },
			createRng(1),
		);
		const first = planTransferWindow(
			{ ...ai, clubs: [...ai.clubs.map((c) => ({ ...c, points: 0 })), rich] },
			eager,
		);
		expect(moves.length).toBeGreaterThan(0);
		expect(first.length).toBeGreaterThan(0);
		const [move] = first;
		const offer = offers.get(move?.playerId as number);
		expect(offer).toMatchObject({ ...move });
	});

	it("closes the user's market at his limit or a full squad", () => {
		const { input, user } = asUser(asking(duel(4, 3)), BUYER);
		const move = { playerId: 9000, fromClubId: 90, toClubId: BUYER };
		const progress = progressOf([move]);
		expect(marketFor(input, user)).not.toEqual([]);
		expect(marketFor({ ...input, progress }, user)).toEqual([]);
		const full = new Map(input.squads).set(BUYER, [
			...squadOf(BUYER, 45, 1001),
			...squadOf(BUYER, 1, 2001),
			...squadOf(BUYER, 1, 3001).slice(0, 6),
		]);
		expect(marketFor({ ...input, squads: full }, user)).toEqual([]);
	});

	it("refuses the user's club among the AI clubs", () => {
		const input = duel(4, 3);
		const user = input.clubs[0] as TransferClub;
		expect(() => marketFor(input, user)).toThrow("is an AI club");
	});

	it("finds the AI clubs that would buy, also a player with an income of 0", () => {
		const { input, user } = asUser(duel(4, 3), SELLER);
		const buyers = (playerId: number, change: Partial<TransferInput> = {}) =>
			buyersFor({ ...input, ...change }, user, playerId, { onRequest: false });
		expect(buyers(STAR)).toMatchObject([
			{ fromClubId: SELLER, toClubId: BUYER, sellerCoachId: SELLER + 1000 },
		]);
		expect(buyers(STAR)[0]).not.toHaveProperty("onRequest");
		// Not better than the buyer's starters, and a player of another club.
		expect(buyers(1)).toEqual([]);
		expect(buyers(1001)).toEqual([]);
		// The buyer keeps his reserve.
		const [club] = input.clubs as [TransferClub];
		const price = buyers(STAR)[0]?.price as number;
		const reserve = TRANSFERS.aiReserveStakes * bonusStake(3);
		const withPoints = (points: number) =>
			buyers(STAR, { clubs: [{ ...club, points }] });
		expect(withPoints(price + reserve)).toHaveLength(1);
		expect(withPoints(price + reserve - 0.01)).toEqual([]);

		const cheap = asUser(
			duel(3, 4, { star: 28, buyers: 20, sellers: 40 }),
			SELLER,
		);
		expect(
			buyersFor(cheap.input, cheap.user, STAR, { onRequest: false }),
		).toMatchObject([{ income: 0 }]);
	});

	it("on request sells past the user's limit, only to a club that attracts", () => {
		const sold = [{ playerId: 9000, fromClubId: SELLER, toClubId: 91 }];
		const buyers = (
			{ input, user }: ReturnType<typeof asUser>,
			onRequest: boolean,
			exempt?: ReadonlySet<number>,
		) =>
			buyersFor({ ...input, progress: progressOf(sold, exempt) }, user, STAR, {
				onRequest,
			});
		const up = asUser(duel(4, 3), SELLER);
		expect(buyers(up, false)).toEqual([]);
		expect(buyers(up, true)).toMatchObject([{ onRequest: true }]);
		// An earlier sale on request leaves the limit untouched.
		expect(buyers(up, false, new Set([9000]))).toHaveLength(1);
		const down = asUser(duel(3, 4, { star: 29, buyers: 20 }), SELLER);
		expect(buyers(down, false, new Set([9000]))).toHaveLength(1);
		expect(buyers(down, true)).toEqual([]);
	});

	it("lists the requests by market value with the cost to keep the player", () => {
		const base = duel(4, 3);
		const own = base.squads.get(SELLER) as PlayerAttributes[];
		const [first, second] = own.filter((p) => p.position === "Attacker");
		const ids = [first?.playerId as number, second?.playerId as number];
		// Two equal ones, better than the buyer's starters, and one nobody wants.
		const squads = new Map(base.squads).set(
			SELLER,
			own.map((p) =>
				ids.includes(p.playerId)
					? player(p.playerId, SELLER, p.position, 55)
					: p,
			),
		);
		const wantsAway = new Set([...ids, STAR, 1, 1001]);
		const { input, user } = asUser({ ...base, squads, wantsAway }, SELLER);
		const seedOf = requestSeeds(7, at(5, "winter"));
		const requests = leaveRequests(input, user, seedOf);
		expect(requests.map((r) => r.playerId)).toEqual([
			STAR,
			...ids.sort((a, b) => a - b),
		]);
		for (const r of requests) {
			const overall = r.playerId === STAR ? 60 : 55;
			expect(r.marketValue).toBe(marketValue({ overall, age: 27 }, 4, FLOORS));
			expect(r.share).toBe(keepShare(seedOf(r.playerId)));
			expect(r.cost).toBe(r.share * r.marketValue);
		}
		// His own sales limit does not hide a request, a buyer at his limit does.
		const listedAfter = (fromClubId: number, toClubId: number) =>
			leaveRequests(
				{
					...input,
					progress: progressOf([{ playerId: 9000, fromClubId, toClubId }]),
				},
				user,
				seedOf,
			);
		expect(listedAfter(SELLER, 91)).toEqual(requests);
		expect(listedAfter(90, BUYER)).toEqual([]);
	});
});
