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
import type { LeagueClub, LeagueClubs } from "./coach-market";
import {
	ledgerRow,
	type TransferSeat,
	transferWindowInput,
	transferWindowSeed,
	userClubOf,
} from "./transfers";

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
	country: "England" as const,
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
				createRng(transferWindowSeed(game, 2, "summer", "England")),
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
	it("differs by game, season, window and country", () => {
		const seeds = [
			transferWindowSeed(1, 1, "winter", "England"),
			transferWindowSeed(1, 2, "summer", "England"),
			transferWindowSeed(1, 2, "winter", "England"),
			transferWindowSeed(2, 2, "winter", "England"),
			transferWindowSeed(1, 1, "winter", "Spain"),
		];
		expect(new Set(seeds).size).toBe(seeds.length);
	});

	it("keeps the seed of careers with England alone", () => {
		// Written down from the code before the countries: a change would change every career.
		expect(transferWindowSeed(1, 2, "summer", "England")).toBe(2948238864);
	});
});

describe("a world of two countries", () => {
	// Clubs 11-16 as 1-6 in Spain, 20 overall points better and with rich coaches.
	const both: LeagueClubs = new Map<number, LeagueClub>([
		...[...clubs].map(
			([id, { tier }]) =>
				[id + 10, { tier, country: "Spain" as const }] as const,
		),
		...clubs,
	]);
	const world = {
		...base,
		clubs: both,
		squads: new Map([
			...squads,
			...[...clubs.keys()].map(
				(id) => [id + 10, squadOf(id + 10, 70 + id * 2)] as const,
			),
		]),
		seats: [11, 12, 13, 15, 16]
			.map((id) => seat(id, { points: 50_000 }))
			.concat(seats),
	};
	const spanish = (clubId: number) => clubId > 10;

	it("gives England the same clubs, floors and moves with and without Spain", () => {
		const alone = transferWindowInput(base);
		const input = transferWindowInput(world);
		expect(input.floors).toEqual(alone.floors);
		expect(input.clubs).toEqual(alone.clubs);
		expect([...input.squads.keys()].some(spanish)).toBe(false);
		let moves = 0;
		for (let game = 1; game <= 10; game++) {
			const rng = () =>
				createRng(transferWindowSeed(game, 2, "summer", "England"));
			const planned = planTransferWindow(input, rng());
			expect(planned).toEqual(planTransferWindow(alone, rng()));
			moves += planned.length;
		}
		expect(moves).toBeGreaterThan(0);
	});

	it("gives Spain a market and floors of its own", () => {
		const input = transferWindowInput({ ...world, country: "Spain" });
		expect(input.clubs.map((c) => c.clubId)).toEqual([11, 12, 13, 15, 16]);
		expect(input.floors[1]).toBeGreaterThan(
			transferWindowInput(world).floors[1] ?? 100,
		);
		const planned = Array.from({ length: 10 }, (_, game) =>
			planTransferWindow(input, createRng(game)),
		).flat();
		expect(planned.length).toBeGreaterThan(0);
		expect(
			planned.every((m) => spanish(m.fromClubId) && spanish(m.toClubId)),
		).toBe(true);
	});

	it("the user in England sees no Spanish seller or buyer", () => {
		const user = userClubOf(world.seats, both);
		if (!user) throw new Error("no user");
		const alone = transferWindowInput(base);
		const input = transferWindowInput(world);
		const offers = marketFor(input, user);
		expect(offers.length).toBeGreaterThan(0);
		expect(offers).toEqual(marketFor(alone, user));
		expect(offers.some((o) => spanish(o.fromClubId))).toBe(false);
		// Everybody asks to leave: the clubs that want them are English too.
		const buyers = (squads.get(1) ?? []).flatMap((p) =>
			[true, false].flatMap((onRequest) =>
				buyersFor(input, user, p.playerId, { onRequest }),
			),
		);
		expect(buyers.length).toBeGreaterThan(0);
		expect(buyers.some((b) => spanish(b.toClubId))).toBe(false);
	});
});
