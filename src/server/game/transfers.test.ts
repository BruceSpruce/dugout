import { describe, expect, it } from "vitest";

import {
	ATTRIBUTE_IDS,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type Position,
} from "~/engine/attributes";
import { createRng } from "~/engine/rng";
import {
	buyersFor,
	leagueFloors,
	marketFor,
	planTransferWindow,
} from "~/engine/transfers";
import { type LeagueClub, type LeagueClubs, marketOf } from "./coach-market";
import {
	ledgerRow,
	type TransferSeat,
	transferWindowInput,
	transferWindowSeed,
	userClubOf,
} from "./transfers";
import { requestQueue } from "./user-transfers";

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
	minutes: 0,
	attack: overall,
	creativity: overall,
	defense: overall,
	goalkeeping: overall,
	discipline: overall,
	overall,
	heightCm: null,
	values: Object.fromEntries(
		[...ATTRIBUTE_IDS, "class"].map((id) => [id, overall]),
	) as PlayerAttributeValues,
});

const POSITIONS: [Position, number][] = [
	["Goalkeeper", 3],
	["Defender", 9],
	["Midfielder", 9],
	["Attacker", 6],
];

/** 27 players with ids from clubId x 100, overalls spread upwards from `base`. */
const squadOf = (clubId: number, base: number): PlayerAttributes[] =>
	POSITIONS.flatMap(([position, n]) =>
		Array.from({ length: n }, () => position),
	).map((position, i) =>
		player(clubId * 100 + i, clubId, position, base + ((i * 7) % 13)),
	);

const seat = (
	clubId: number,
	over: Partial<TransferSeat> = {},
): TransferSeat => ({
	coachId: clubId + 1000,
	clubId,
	isHuman: false,
	points: 5000,
	formation: "4-4-2",
	...over,
});

// Tier 1: clubs 1-4 (1 = the human's, 4 = without a coach); tier 2: clubs 5 and 6.
const inEngland = (tier: number) => ({ tier, country: "England" as const });
const clubs = new Map([
	[1, inEngland(1)],
	[2, inEngland(1)],
	[3, inEngland(1)],
	[4, inEngland(1)],
	[5, inEngland(2)],
	[6, inEngland(2)],
]);
const squads = new Map(
	[...clubs.keys()].map((id) => [id, squadOf(id, 50 + id * 2)]),
);
const seats = [
	seat(1, { isHuman: true, formation: "4-3-3" }),
	seat(2),
	seat(3, { formation: "no such formation" }),
	seat(5),
	seat(6),
];
const base = {
	window: "summer" as const,
	seasonYear: 2025,
	seats,
	clubs,
	squads,
	birthDates: new Map<number, string | null>([
		[200, "2000-07-01"],
		[201, "2000-07-02"],
		[202, null],
	]),
	states: new Map([
		[200, { injuredFor: 2 }],
		[201, { injuredFor: 0 }],
	]),
};

describe("transferWindowInput", () => {
	it("trades only the clubs of AI coaches, with their tier, points and formation", () => {
		const { clubs } = transferWindowInput(base);
		expect(clubs.map((c) => c.clubId)).toEqual([2, 3, 5, 6]);
		expect(clubs[0]).toEqual({
			clubId: 2,
			coachId: 1002,
			tier: 1,
			points: 5000,
			formation: "4-4-2",
		});
		expect(clubs[1]?.formation).toBe("4-4-2");
		expect(clubs[2]?.tier).toBe(2);
	});

	it("takes the floors from every club of the tier, the human's and a vacant one included", () => {
		const { floors } = transferWindowInput(base);
		const tierOne = new Map(
			[1, 2, 3, 4].map((id) => [id, squadOf(id, 50 + id * 2)]),
		);
		expect(floors[1]).toBe(
			leagueFloors(new Map([[1, tierOne]]), new Map([[1, "4-3-3"]]))[1],
		);
		const weak = new Map(squads).set(1, squadOf(1, 10));
		expect(
			transferWindowInput({ ...base, squads: weak }).floors[1],
		).toBeLessThan(floors[1] ?? 0);
	});

	it("gives ages in the season's year and only the players with matches to miss as injured", () => {
		const { ages, injuredIds } = transferWindowInput(base);
		expect(ages.get(200)).toBe(25);
		expect(ages.get(201)).toBe(24);
		expect(ages.get(202)).toBeNull();
		expect(ages.get(203)).toBeNull();
		expect([...injuredIds]).toEqual([200]);
	});

	it("rejects an AI club that plays in no league", () => {
		expect(() => transferWindowInput({ ...base, seats: [seat(9)] })).toThrow(
			"club 9",
		);
	});

	it("plans moves that never touch the human's or a vacant club, nor an injured player", () => {
		let moves = 0;
		for (let game = 1; game <= 30; game++) {
			const plan = planTransferWindow(
				transferWindowInput(base),
				createRng(transferWindowSeed(game, 2, "summer")),
			);
			moves += plan.length;
			for (const m of plan) {
				expect([1, 4]).not.toContain(m.fromClubId);
				expect([1, 4]).not.toContain(m.toClubId);
				expect(m.playerId).not.toBe(200);
				expect(m.income).toBeLessThanOrEqual(m.price);
			}
		}
		expect(moves).toBeGreaterThan(0);
	});
});

describe("a world of England alone", () => {
	it("plans the moves written down from the code with a market per country", () => {
		const plan = planTransferWindow(
			transferWindowInput(base),
			createRng(transferWindowSeed(2, 2, "summer")),
		);
		expect(
			plan.map((m) => [m.playerId, m.fromClubId, m.toClubId, m.price]),
		).toEqual([
			[607, 6, 2, 660],
			[614, 6, 3, 480],
		]);
	});
});

describe("userClubOf", () => {
	it("is the human's club, null while he holds none", () => {
		expect(userClubOf(seats, clubs)).toEqual({
			clubId: 1,
			coachId: 1001,
			tier: 1,
			points: 5000,
			formation: "4-3-3",
		});
		expect(userClubOf([seat(2)], clubs)).toBeNull();
	});
});

describe("ledgerRow", () => {
	it("leaves out onRequest, which has no column", () => {
		const input = transferWindowInput(base);
		const move = Array.from({ length: 30 }, (_, game) =>
			planTransferWindow(input, createRng(game)),
		).flat()[0];
		if (!move) throw new Error("nobody moves");
		expect(ledgerRow({ ...move, onRequest: true })).toEqual(ledgerRow(move));
		expect(ledgerRow({ ...move, onRequest: true })).not.toHaveProperty(
			"onRequest",
		);
	});
});

describe("transferWindowSeed", () => {
	it("differs by game, season and window", () => {
		const seeds = [
			transferWindowSeed(1, 1, "winter"),
			transferWindowSeed(1, 2, "summer"),
			transferWindowSeed(1, 2, "winter"),
			transferWindowSeed(2, 2, "winter"),
		];
		expect(new Set(seeds).size).toBe(seeds.length);
	});

	it("keeps the seed of careers with England alone", () => {
		// Written down from the code before the countries: a change would change every career.
		expect(transferWindowSeed(1, 2, "summer")).toBe(2948238864);
	});
});

describe("a world of two countries", () => {
	// Clubs 11-16 as 1-6 in Spain, one overall point better.
	const both: LeagueClubs = new Map<number, LeagueClub>([
		...[...clubs].map(
			([id, { tier }]) =>
				[id + 10, { tier, country: "Spain" as const }] as const,
		),
		...clubs,
	]);
	const spanishSquads = [...clubs.keys()].map(
		(id) => [id + 10, squadOf(id + 10, 51 + id * 2)] as const,
	);
	const world = {
		...base,
		clubs: both,
		squads: new Map([...squads, ...spanishSquads]),
		seats: [11, 12, 13, 15, 16].map((id) => seat(id)).concat(seats),
	};
	const spanish = (clubId: number) => clubId > 10;
	const floorsOf = (clubIds: number[]) =>
		leagueFloors(
			new Map([
				[1, new Map(clubIds.map((id) => [id, world.squads.get(id) ?? []]))],
			]),
			new Map([[1, "4-3-3"]]),
		)[1];

	it("the AI coaches trade across the border in both directions", () => {
		const input = transferWindowInput(world);
		expect(input.clubs.map((c) => c.clubId)).toEqual([
			11, 12, 13, 15, 16, 2, 3, 5, 6,
		]);
		const moves = Array.from({ length: 30 }, (_, game) =>
			planTransferWindow(
				input,
				createRng(transferWindowSeed(game, 2, "summer")),
			),
		).flat();
		const ways = new Set(
			moves.map((m) => `${spanish(m.fromClubId)} -> ${spanish(m.toClubId)}`),
		);
		expect(ways).toContain("true -> false");
		expect(ways).toContain("false -> true");
	});

	it("is the same input and plan with and without the leagues of the background", () => {
		const italian = Array.from({ length: 6 }, (_, i) => 31 + i);
		const wideClubs = new Map<number, LeagueClub>([
			...italian.map((id) => [id, { tier: 1, country: "Italy" }] as const),
			...both,
		]);
		const wideSeats = [...italian.map((id) => seat(id)), ...world.seats];
		const wide = {
			...world,
			squads: new Map([
				...world.squads,
				...italian.map((id) => [id, squadOf(id, 85)] as const),
			]),
		};
		const market = marketOf(wideClubs, wideSeats);
		const input = transferWindowInput({
			...wide,
			clubs: market.clubs,
			seats: market.coaches,
		});
		expect(input).toEqual(transferWindowInput(world));
		const plan = (from: typeof input) =>
			planTransferWindow(from, createRng(transferWindowSeed(1, 2, "summer")));
		expect(plan(input)).toEqual(plan(transferWindowInput(world)));
		// Without the filter they would raise the floor of the tier.
		const mixed = transferWindowInput({
			...wide,
			clubs: wideClubs,
			seats: wideSeats,
		});
		expect(mixed.floors[1]).toBeGreaterThan(input.floors[1] ?? 0);
	});

	it("a tier has one floor, from the clubs of both countries", () => {
		const { floors } = transferWindowInput(world);
		expect(floors[1]).toBe(floorsOf([1, 2, 3, 4, 11, 12, 13, 14]));
		// With a much stronger Spain it lies between the floors of the two countries alone.
		const strongSpain = new Map(
			spanishSquads.map(([id]) => [id, squadOf(id, 80)]),
		);
		const spain = new Map([...both].filter(([id]) => spanish(id)));
		const floorIn = (over: Partial<typeof world>) =>
			transferWindowInput({ ...world, ...over }).floors[1] ?? Number.NaN;
		const mixed = floorIn({ squads: new Map([...squads, ...strongSpain]) });
		expect(mixed).toBeGreaterThan(floorIn({ clubs, seats }));
		expect(mixed).toBeLessThan(
			floorIn({ clubs: spain, squads: strongSpain, seats: [] }),
		);
		// The same floors in every row, whichever country the club is of.
		const moves = Array.from({ length: 30 }, (_, game) =>
			planTransferWindow(transferWindowInput(world), createRng(game)),
		).flat();
		expect(moves.length).toBeGreaterThan(0);
		for (const m of moves) {
			expect(m.buyerFloor).toBe(floors[m.buyerTier]);
			expect(m.sellerFloor).toBe(floors[m.sellerTier]);
		}
	});

	it.each([
		["England", 1, spanish],
		["Spain", 11, (clubId: number) => !spanish(clubId)],
	] as const)(
		"the user in %s sees the sellers and buyers of the other country, on request too",
		(_, clubId, isAbroad) => {
			const seatsNow = world.seats
				.filter((s) => s.clubId !== 1 && s.clubId !== clubId)
				.concat(seat(clubId, { isHuman: true }));
			const user = userClubOf(seatsNow, both);
			if (!user) throw new Error("no user");
			const input = transferWindowInput({ ...world, seats: seatsNow });
			const abroad = (ids: number[]) => new Set(ids.map(isAbroad));
			const sellers = marketFor(input, user).map((o) => o.fromClubId);
			expect(abroad(sellers)).toEqual(new Set([true, false]));
			const squad = input.squads.get(clubId) ?? [];
			const buyers = squad.flatMap((p) =>
				buyersFor(input, user, p.playerId, { onRequest: false }),
			);
			expect(abroad(buyers.map((b) => b.toClubId)).has(true)).toBe(true);
			const { waiting } = requestQueue(
				squad.map((p) => ({ playerId: p.playerId, marketValue: 1, cost: 1 })),
				input,
				user,
			);
			const interested = waiting.flatMap((r) => r.buyers);
			expect(abroad(interested.map((b) => b.toClubId)).has(true)).toBe(true);
		},
	);
});
