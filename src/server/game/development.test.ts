import { describe, expect, it } from "vitest";

import {
	ATTRIBUTE_IDS,
	type AttributeId,
	aggregateAttributes,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type Position,
} from "~/engine/attributes";
import { deriveSeed } from "~/engine/live-match";
import { developPlayer, STREAM_DEVELOPMENT } from "~/engine/player-development";
import { createRng } from "~/engine/rng";
import { POOL_SEASON } from "~/import/world/england";
import {
	type DevelopmentSourceRow,
	type DevelopWorldInput,
	developedWriteValues,
	developmentCoachOffsets,
	developPlayers,
	seasonYearOf,
	shapeDevelopment,
	sumTenths,
	toTenths,
	transferSpends,
} from "./development";

const POSITIONS: Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];

function playerOf(i: number, clubId: number): PlayerAttributes {
	const values = Object.fromEntries(
		[...ATTRIBUTE_IDS, "class"].map((id, k) => [
			id,
			Math.round((20 + ((i * 7 + k * 13) % 70) + 0.1 * (k % 10)) * 10) / 10,
		]),
	) as PlayerAttributeValues;
	values.finishing = 99.5; // near the top: the clamp to 99.9 cuts the delta
	const position = POSITIONS[i % 4] ?? "Midfielder";
	return {
		playerId: 100 + i,
		name: `P${i}`,
		clubId,
		position,
		minutes: 1000,
		...aggregateAttributes(values, position),
		values,
		heightCm: null,
	};
}

const players = Array.from({ length: 12 }, (_, i) =>
	playerOf(i, i < 6 ? 1 : 2),
);

const base: DevelopWorldInput = {
	gameId: 9,
	seasonNo: 2,
	players,
	birthDates: new Map([
		[100, "2005-03-01"],
		[101, "1990-12-31"],
		[102, null],
	]),
	ratings: new Map([
		[100, { apps: 20, avgTenths: 71.5 }],
		[106, { apps: 3, avgTenths: 80 }],
	]),
	coachOffsets: new Map([
		[1, 0.5],
		[2, -1],
	]),
	humanClubId: 2,
	humanShares: { attack: 1, balanced: 0 },
};

describe("toTenths / sumTenths", () => {
	it("turns 0.1-grid deltas into exact integers", () => {
		const d = Object.fromEntries(
			ATTRIBUTE_IDS.map((id, k) => [id, (k - 8) / 10 + 0.1 * 0.0000001]),
		) as Record<AttributeId, number>;
		const t = toTenths(d);
		ATTRIBUTE_IDS.forEach((id, k) => {
			expect(t[id]).toBe(k - 8);
		});
	});

	it("sums history rows per attribute, missing = 0", () => {
		const s = sumTenths([{ pace: 3, finishing: -2 }, { pace: -10 }, {}]);
		expect(s.pace).toBe(-7);
		expect(s.finishing).toBe(-2);
		expect(s.passing).toBe(0);
		expect(Object.keys(s).length).toBe(ATTRIBUTE_IDS.length);
	});
});

describe("seasonYearOf", () => {
	it("season 1 is the pool season", () => {
		expect(seasonYearOf(1)).toBe(POOL_SEASON);
		expect(seasonYearOf(3)).toBe(POOL_SEASON + 2);
	});
});

describe("developPlayers", () => {
	const out = developPlayers(base);
	const byId = new Map(out.map((d) => [d.playerId, d]));

	it("develops every player once, with the inputs of his club and season", () => {
		expect(out.map((d) => d.playerId)).toEqual(players.map((p) => p.playerId));
		const young = byId.get(100);
		expect(young?.history.age).toBe(seasonYearOf(2) - 2005);
		expect(young?.history.ratedApps).toBe(20);
		expect(young?.history.avgRating).toBe(72);
		expect(young?.history.coachOffset).toBe(0.5);
		expect(byId.get(101)?.history.age).toBe(seasonYearOf(2) - 1991);
		expect(byId.get(102)?.history.age).toBeNull();
		expect(byId.get(103)?.history.ratedApps).toBe(0);
		expect(byId.get(103)?.history.avgRating).toBeNull();
		expect(byId.get(107)?.history.coachOffset).toBe(-1);
	});

	it("grows a player with a potential towards it", () => {
		const develop = (potential: number | null) =>
			developPlayers({
				...base,
				players: players.map((p) => ({ ...p, potential })),
			}).find((d) => d.playerId === 100)?.history.overallAfter ?? 0;
		expect(develop(99)).toBeGreaterThan(develop(1));
		expect(develop(null)).toBe(byId.get(100)?.history.overallAfter);
	});

	it("draws a player of the game by his seed key, the others by their id", () => {
		const again = developPlayers({ ...base, seedKeys: new Map([[103, 555]]) });
		for (const d of again) {
			const before = byId.get(d.playerId)?.values;
			if (d.playerId === 103) expect(d.values).not.toEqual(before);
			else expect(d.values).toEqual(before);
		}
		// Another id with the same key and club: the same development.
		const renumbered = developPlayers({
			...base,
			players: players.map((p) =>
				p.playerId === 103 ? { ...p, playerId: 9103 } : p,
			),
			seedKeys: new Map([[9103, 555]]),
		});
		expect(renumbered.find((d) => d.playerId === 9103)?.values).toEqual(
			again.find((d) => d.playerId === 103)?.values,
		);
	});

	it("equals developPlayer with the derived seed; only the human club trains", () => {
		for (const p of players) {
			const rng = createRng(
				deriveSeed(base.gameId, STREAM_DEVELOPMENT, base.seasonNo, p.playerId),
			);
			const rating = base.ratings.get(p.playerId);
			const expected = developPlayer(
				{
					values: p.values,
					position: p.position,
					age:
						p.playerId === 100
							? seasonYearOf(2) - 2005
							: p.playerId === 101
								? seasonYearOf(2) - 1991
								: null,
					ratedApps: rating?.apps ?? 0,
					avgRating: rating?.avgTenths != null ? rating.avgTenths / 10 : null,
					coachOffset: p.clubId === 1 ? 0.5 : -1,
					focusShares: p.clubId === 2 ? { attack: 1, balanced: 0 } : {},
				},
				rng,
			);
			const got = byId.get(p.playerId);
			expect(got?.values).toEqual(expected.values);
			expect(got?.history.deltas).toEqual(toTenths(expected.deltas));
		}
	});

	it("stores the applied delta in integer tenths: before + delta = after", () => {
		for (const p of players) {
			const d = byId.get(p.playerId);
			if (!d) throw new Error("missing");
			const deltas = d.history.deltas as Record<AttributeId, number>;
			for (const id of ATTRIBUTE_IDS) {
				expect(Number.isInteger(deltas[id])).toBe(true);
				expect(Math.abs(deltas[id])).toBeLessThanOrEqual(40);
				expect(Math.round(p.values[id] * 10) + deltas[id]).toBe(
					Math.round(d.values[id] * 10),
				);
			}
			expect(deltas.injuryProneness).toBe(0);
			expect(d.values.class).toBe(p.values.class);
			expect(d.values.finishing).toBeLessThanOrEqual(99.9);
			expect(d.history.overallBefore).toBe(p.overall);
			expect(d.history.overallAfter).toBe(
				aggregateAttributes(d.values, p.position).overall,
			);
		}
	});

	it("is deterministic and differs between seasons", () => {
		expect(developPlayers(base)).toEqual(out);
		const next = developPlayers({ ...base, seasonNo: 3 });
		expect(next.map((d) => d.values)).not.toEqual(out.map((d) => d.values));
	});

	it("gives no coach shift without offsets (career without start points)", () => {
		const none = developPlayers({ ...base, coachOffsets: undefined });
		for (const d of none) expect(d.history.coachOffset).toBe(0);
	});
});

describe("shapeDevelopment", () => {
	const row = (
		playerId: number,
		name: string,
		before: number,
		after: number,
		deltas: Partial<Record<AttributeId, number>>,
		avgRating: number | null = 68,
	): DevelopmentSourceRow => ({
		playerId,
		name,
		position: "Midfielder",
		age: 24,
		avgRating,
		ratedApps: 10,
		overallBefore: before,
		overallAfter: after,
		deltas,
	});

	it("sorts by overall change descending, keeps the three largest deltas, tenths to numbers", () => {
		const out = shapeDevelopment([
			row(1, "A", 60, 59, { pace: -12 }),
			row(3, "C", 60, 60, {}),
			row(2, "Z", 60, 63, {
				finishing: 5,
				passing: -30,
				pace: 12,
				stamina: 1,
				duels: 0,
			}),
		]);
		expect(out.map((r) => r.playerId)).toEqual([2, 3, 1]);
		expect(out[0]?.topDeltas).toEqual([
			{ id: "passing", delta: -3 },
			{ id: "pace", delta: 1.2 },
			{ id: "finishing", delta: 0.5 },
		]);
		expect(out[0]?.avgRating).toBe(6.8);
	});

	it("keeps a missing rating as null and returns an empty list for no rows", () => {
		expect(
			shapeDevelopment([row(1, "A", 60, 60, {}, null)])[0]?.avgRating,
		).toBeNull();
		expect(shapeDevelopment([])).toEqual([]);
	});
});

describe("developmentCoachOffsets", () => {
	const seat = (coachId: number, league: number | null, seeded = true) => ({
		coach_id: coachId,
		club_id: 100 + coachId,
		competition_season_id: league,
		tier: league === null ? null : 4,
		seeded,
	});
	// Equal points before every step (deltas 0): Elo 0.5, so squad = (expected - 0.1) / 0.8.
	const row = (
		fixtureId: number,
		coachId: number,
		squad: number,
		score: number,
		clubId = 100 + coachId,
		step = 1,
	) => ({
		fixtureId,
		coachId,
		clubId,
		step,
		expected: 0.8 * squad + 0.1,
		score,
		delta: 0,
		league: true,
	});

	it("ranks the season result over the squad part within each league, median 0", () => {
		const offsets = developmentCoachOffsets({
			seats: [
				seat(1, 10),
				seat(2, 10),
				seat(3, 10),
				seat(4, 20),
				seat(5, null),
			],
			rows: [row(1, 1, 0.5, 1), row(1, 2, 0.5, 0)],
			startPoints: new Map([
				[1, 0],
				[2, 0],
				[3, 0],
			]),
		});
		expect(offsets?.get(101)).toBeCloseTo(1, 12);
		expect(offsets?.get(102)).toBeCloseTo(-1, 12);
		expect(offsets?.get(103)).toBeCloseTo(0, 12);
		expect(offsets?.get(104)).toBe(0);
		expect(offsets?.has(105)).toBe(false);
	});

	it("counts a club's rows of every coach it had in the season, not the coach's other club", () => {
		// Coach 6 led club 101 at step 1 and is unemployed now (no seat); coach 1 leads it at
		// step 2. Coach 2 won at step 1 for club 103, then led club 102 at step 2.
		const offsets = developmentCoachOffsets({
			seats: [seat(1, 10), seat(2, 10), seat(3, 10)],
			rows: [
				row(1, 6, 0.5, 1, 101, 1),
				row(1, 2, 0.5, 0, 103, 1),
				row(2, 1, 0.5, 1, 101, 2),
				row(2, 2, 0.5, 0, 102, 2),
			],
			startPoints: new Map([
				[1, 0],
				[2, 0],
				[3, 0],
				[6, 0],
			]),
		});
		// Club 101: +0.5 +0.5 = 1; 102: -0.5; 103: -0.5 (coach 2's earlier row) -> 101 first.
		expect(offsets?.get(101)).toBeCloseTo(1, 12);
		expect(offsets?.get(102)).toBeLessThan(0);
		expect(offsets?.get(103)).toBeLessThan(0);
	});

	it("a spend counts from its step on: the coach who paid was expected to do worse", () => {
		// Two identical draws; coach 1 paid before step 2, so the rest of his expected result there
		// is a larger squad part and his season result drops below the others'.
		const input = {
			seats: [seat(1, 10), seat(2, 10), seat(3, 10)],
			rows: [row(1, 1, 0.5, 0.5), row(1, 2, 0.5, 0.5)].map((r) => ({
				...r,
				step: 2,
			})),
			startPoints: new Map([
				[1, 20],
				[2, 20],
			]),
		};
		expect(developmentCoachOffsets(input)?.get(101)).toBeCloseTo(0, 12);
		const paid = (step: number) =>
			developmentCoachOffsets({
				...input,
				spends: [{ coachId: 1, step, amount: 10 }],
			});
		expect(paid(2)?.get(101)).toBeCloseTo(-1, 12);
		expect(paid(2)?.get(102)).toBeCloseTo(1, 12);
		expect(paid(3)?.get(101)).toBeCloseTo(0, 12);
	});

	it("a career without start points: no map", () => {
		expect(
			developmentCoachOffsets({
				seats: [seat(1, 10, false), seat(2, 10, false)],
				rows: [],
				startPoints: new Map(),
			}),
		).toBeUndefined();
	});
});

describe("transferSpends", () => {
	const sale = {
		buyerCoachId: 1,
		sellerCoachId: 2,
		price: 10,
		income: 9.5,
		position: 2,
	};

	it("the buyer spends the price, the seller a negative amount, at the position paid", () => {
		expect(transferSpends([sale])).toEqual([
			{ coachId: 1, step: 2, amount: 10 },
			{ coachId: 2, step: 2, amount: -9.5 },
		]);
	});

	it("a sale without income leaves only the buyer's spend", () => {
		expect(transferSpends([{ ...sale, income: 0 }])).toEqual([
			{ coachId: 1, step: 2, amount: 10 },
		]);
	});
});

describe("developedWriteValues", () => {
	const developed = developPlayers(base);

	it("passes finite values on the 0.1 grid, unchanged otherwise", () => {
		const written = developedWriteValues(developed);
		expect(written.map((w) => w.playerId)).toEqual(
			developed.map((d) => d.playerId),
		);
		for (const [k, w] of written.entries()) {
			const d = developed[k];
			if (!d) throw new Error("missing player");
			for (const id of ATTRIBUTE_IDS) {
				const expected =
					id === "injuryProneness"
						? d.values[id]
						: Math.round(d.values[id] * 10) / 10;
				expect(w.values[id]).toBe(expected);
			}
			expect(w.history).toBe(d.history);
		}
	});

	const broken = (
		k: number,
		patch: (d: (typeof developed)[number]) => (typeof developed)[number],
	) => developed.map((d, i) => (i === k ? patch(d) : d));

	it("throws on NaN in an attribute, naming it and the player", () => {
		const input = broken(3, (d) => ({
			...d,
			values: { ...d.values, passing: Number.NaN },
		}));
		expect(() => developedWriteValues(input)).toThrow(
			/non-finite passing for player 103/,
		);
	});

	it("throws on Infinity in an attribute", () => {
		const input = broken(5, (d) => ({
			...d,
			values: { ...d.values, pace: Number.POSITIVE_INFINITY },
		}));
		expect(() => developedWriteValues(input)).toThrow(
			/non-finite pace for player 105/,
		);
	});

	it("throws on a NaN player id", () => {
		const input = broken(0, (d) => ({ ...d, playerId: Number.NaN }));
		expect(() => developedWriteValues(input)).toThrow(
			/non-finite id for player NaN/,
		);
	});
});
