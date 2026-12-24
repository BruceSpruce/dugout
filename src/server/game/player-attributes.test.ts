import { describe, expect, it } from "vitest";

import type { PlayerInput, Position } from "~/engine/attributes";
import { aggregateAttributes, round1 } from "~/engine/attributes";
import { computeTierAttributes, type Tier } from "~/engine/tier-strength";
import {
	attributeRow,
	bySquadOrder,
	compareWorldAttributes,
	playerFromRow,
	STORED_VALUE_IDS,
	type StoredAttributesRow,
	withPotentials,
} from "./player-attributes";

const POSITIONS: Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];

const input: PlayerInput[] = Array.from({ length: 40 }, (_, i) => ({
	playerId: i + 1,
	name: `Player ${i + 1}`,
	clubId: 1 + (i % 2),
	position: POSITIONS[i % 4] ?? "Midfielder",
	minutes: 300 + i * 80,
	ratingMinutes: i % 7 === 0 ? null : 6 + i * 0.03,
	clubPlayedMinutes: 38 * 90,
	heightCm: i % 5 === 0 ? null : 170 + (i % 20),
	counters: {
		goals: i % 9,
		penaltyScored: i % 2,
		shotsTotal: i * 3,
		shotsOn: i,
		assists: i % 6,
		passesKey: i * 2,
		passesTotal: 200 + i * 37,
		dribblesSuccess: i % 11,
		tackles: (i * 7) % 23,
		interceptions: (i * 5) % 17,
		blocks: i % 4,
		duels: 80 + i,
		duelsWon: 30 + ((i * 3) % 40),
		dribblesPast: (i * 3) % 13,
		saves: i % 4 === 0 ? 40 + i : 0,
		goalsConceded: i % 4 === 0 ? 30 + (i % 9) : 0,
		penaltySaved: 0,
		foulsCommitted: (i * 2) % 19,
		yellowCards: i % 5,
		yellowRedCards: 0,
		redCards: i % 13 === 0 ? 1 : 0,
	},
}));

/** A row as PostgreSQL gives it back: every value through float4 (real). */
const readBack = (
	p: ReturnType<typeof computeTierAttributes>[number],
): StoredAttributesRow => {
	const row = attributeRow(7, p);
	return {
		playerId: row.playerId,
		name: p.name,
		clubId: row.clubId,
		position: row.position,
		minutes: row.minutes,
		heightCm: p.heightCm,
		...Object.fromEntries(
			STORED_VALUE_IDS.map((id) => [id, Math.fround(row[id])]),
		),
	} as StoredAttributesRow;
};

describe("float4 storage", () => {
	it("round1 gives back every one-decimal value 1-99.9 after float4", () => {
		for (let k = 10; k <= 999; k++) {
			const x = round1(k / 10);
			expect(round1(Math.fround(x))).toBe(x);
		}
	});
});

describe("attributeRow / playerFromRow", () => {
	it("stores the 18 attributes and class, one column each", () => {
		const [p] = computeTierAttributes(input, 1);
		if (!p) throw new Error("no player");
		const row = attributeRow(7, p);
		expect(row.gameId).toBe(7);
		for (const id of STORED_VALUE_IDS) expect(row[id]).toBe(p.values[id]);
	});

	it.each([1, 3, 5] as Tier[])(
		"gives back the computed attributes and aggregates after float4 (tier %i)",
		(tier) => {
			for (const p of computeTierAttributes(input, tier)) {
				expect(playerFromRow(readBack(p))).toEqual(p);
			}
		},
	);
});

describe("potential", () => {
	const [p] = computeTierAttributes(input, 1);
	if (!p) throw new Error("no player");

	it("is stored and read back on the 0.1 grid, null when unknown", () => {
		expect(attributeRow(7, p).potential).toBeNull();
		expect(attributeRow(7, { ...p, potential: 61.3 }).potential).toBe(61.3);
		const read = (potential: number | null) =>
			playerFromRow({ ...readBack(p), potential }).potential;
		expect(read(Math.fround(61.3))).toBe(61.3);
		expect(read(null)).toBeNull();
	});

	const players = computeTierAttributes(input, 2);
	const birthDates = new Map(
		players.map((x, i) => [x.playerId, i % 2 === 0 ? "2005-01-01" : null]),
	);
	const draw = (list: typeof players, seasonNo = 1) =>
		new Map(
			withPotentials({ gameId: 7, seasonNo, players: list, birthDates }).map(
				(x) => [x.playerId, x.potential],
			),
		);

	it("is drawn for the young, equals the overall of the others and ignores the order", () => {
		const drawn = draw(players);
		for (const [i, x] of players.entries()) {
			const potential = drawn.get(x.playerId) ?? 0;
			if (i % 2 === 0) expect(potential).toBeGreaterThan(x.overall);
			else expect(potential).toBe(x.overall);
		}
		expect(draw([...players].reverse())).toEqual(new Map([...drawn].reverse()));
		expect(draw(players, 2)).not.toEqual(drawn);
	});

	it("keeps a known potential", () => {
		const known = players.map((x) => ({ ...x, potential: 12.3 }));
		expect(new Set(draw(known).values())).toEqual(new Set([12.3]));
	});
});

describe("compareWorldAttributes", () => {
	const computed = computeTierAttributes(input, 2);
	const stored = computed.map((p) => playerFromRow(readBack(p)));

	it("finds no difference for stored = computed", () => {
		expect(compareWorldAttributes(stored, computed)).toEqual({
			onlyStored: 0,
			onlyComputed: 0,
			differing: 0,
			example: null,
		});
	});

	it("counts missing players and differing fields", () => {
		const [first, second, ...rest] = stored;
		if (!first || !second) throw new Error("no players");
		const changed = {
			...second,
			values: { ...second.values, pace: second.values.pace + 0.1 },
		};
		const result = compareWorldAttributes([changed, ...rest], computed);
		expect(result.onlyStored).toBe(0);
		expect(result.onlyComputed).toBe(1);
		expect(result.differing).toBe(1);
		expect(result.example).toContain(`player ${second.playerId} pace`);
		expect(first.playerId).not.toBe(second.playerId);
	});

	/** A stored player after development: values + deltas (tenths), aggregates rebuilt. */
	const developed = (
		p: (typeof stored)[number],
		d: Partial<Record<"pace" | "finishing" | "passing", number>>,
	) => {
		const values = { ...p.values };
		for (const [id, t] of Object.entries(d) as [keyof typeof d, number][]) {
			values[id] = (Math.round(values[id] * 10) + t) / 10;
		}
		return { ...p, ...aggregateAttributes(values, p.position), values };
	};

	it("adds the development deltas (tenths) to the recomputed values", () => {
		const [first, ...rest] = stored;
		if (!first) throw new Error("no players");
		const d = { pace: -23, finishing: 17, passing: 4 };
		const result = compareWorldAttributes(
			[developed(first, d), ...rest],
			computed,
			new Map([[first.playerId, d]]),
		);
		expect(result).toEqual({
			onlyStored: 0,
			onlyComputed: 0,
			differing: 0,
			example: null,
		});
	});

	it("finds a developed value without its delta, or a delta never applied", () => {
		const [first, second, ...rest] = stored;
		if (!first || !second) throw new Error("no players");
		const d = { pace: 12 };
		const missing = compareWorldAttributes(
			[developed(first, d), second, ...rest],
			computed,
		);
		expect(missing.differing).toBe(1);
		expect(missing.example).toContain(`player ${first.playerId} pace`);
		const unapplied = compareWorldAttributes(
			stored,
			computed,
			new Map([[second.playerId, { passing: -5 }]]),
		);
		expect(unapplied.differing).toBe(1);
		expect(unapplied.example).toContain(`player ${second.playerId} passing`);
	});

	it("compares the aggregates with the ones of the expected values", () => {
		const [first, ...rest] = stored;
		if (!first) throw new Error("no players");
		const d = { finishing: 30 };
		// Values developed, aggregates left as before: the stored aggregates are stale.
		const stale = {
			...first,
			values: developed(first, d).values,
		};
		const result = compareWorldAttributes(
			[stale, ...rest],
			computed,
			new Map([[first.playerId, d]]),
		);
		expect(result.differing).toBe(1);
		expect(result.example).toMatch(/attack|overall/);
	});
});

describe("bySquadOrder", () => {
	it("sorts by overall descending, then player id", () => {
		const a = computeTierAttributes(input, 1);
		const sorted = [...a].sort(bySquadOrder);
		for (let i = 1; i < sorted.length; i++) {
			const prev = sorted[i - 1];
			const cur = sorted[i];
			if (!prev || !cur) throw new Error("gap");
			expect(
				prev.overall > cur.overall ||
					(prev.overall === cur.overall && prev.playerId < cur.playerId),
			).toBe(true);
		}
	});
});
