import { describe, expect, it } from "vitest";

import type { Db } from "~/import/api-football/load";

import {
	clubTransfers,
	groupTransferWindows,
	loadTransfers,
	pickTier,
	pickWindow,
	type TransferRow,
	transfersOfTier,
	windowKey,
} from "./transfer-history";

const move = (over: Partial<TransferRow> = {}): TransferRow => ({
	seasonNo: 1,
	window: "winter",
	seq: 1,
	playerId: 1,
	playerName: "Smith",
	position: "Midfielder",
	age: 25,
	overall: 60,
	fromClubId: 10,
	fromClubName: "From",
	fromTier: 2,
	fromCountry: "England",
	toClubId: 20,
	toClubName: "To",
	toTier: 1,
	toCountry: "England",
	price: 10,
	income: 8,
	...over,
});

const windows = groupTransferWindows([
	move({ seq: 1, price: 5 }),
	move({ seq: 2, price: 30 }),
	move({ seasonNo: 2, window: "summer", seq: 1 }),
	move({ seasonNo: 2, window: "winter", seq: 1 }),
]);

describe("groupTransferWindows", () => {
	it("puts the newest window first and the highest price first", () => {
		expect(windows.map(windowKey)).toEqual([
			"2-winter",
			"2-summer",
			"1-winter",
		]);
		expect(windows[2]?.rows.map((r) => r.price)).toEqual([30, 5]);
		expect(groupTransferWindows([])).toEqual([]);
	});
});

describe("search params", () => {
	it("picks the window, the latest for anything else", () => {
		expect(pickWindow(windows, "1-winter")?.seasonNo).toBe(1);
		for (const bad of [undefined, "9-summer", "x", ["1-winter"]]) {
			expect(pickWindow(windows, bad)).toBe(windows[0]);
		}
		expect(pickWindow([], "1-winter")).toBeNull();
	});

	it("picks a tier 1-5, else all", () => {
		expect(pickTier("5")).toBe(5);
		for (const bad of [undefined, "0", "6", "1.0", ["1"]]) {
			expect(pickTier(bad)).toBeNull();
		}
	});
});

describe("filters", () => {
	it("counts a move for the leagues of both clubs", () => {
		const rows = [move()];
		expect(transfersOfTier(rows, 1)).toEqual(rows);
		expect(transfersOfTier(rows, 2)).toEqual(rows);
		expect(transfersOfTier(rows, 3)).toEqual([]);
		expect(transfersOfTier(rows, null)).toEqual(rows);
	});

	it("splits a club's moves", () => {
		const rows = [move(), move({ seq: 2, fromClubId: 20, toClubId: 30 })];
		const t = clubTransfers(rows, 20);
		expect(t.arrivals.map((r) => r.seq)).toEqual([1]);
		expect(t.departures.map((r) => r.seq)).toEqual([2]);
	});
});

describe("loadTransfers", () => {
	/** Answers the queries in turn and counts them. */
	const fakeDb = (...answers: unknown[][]) => {
		const calls = { n: 0 };
		const db = {
			execute: async () => answers[calls.n++] ?? [],
		} as unknown as Db;
		return { db, calls };
	};
	const stored = {
		season_no: 1,
		window: "summer",
		seq: 1,
		player_id: 1,
		from_club_id: 10,
		to_club_id: 20,
	};

	it("gives each club the country of its league, null for a club in none", async () => {
		const { db, calls } = fakeDb(
			[stored, { ...stored, seq: 2, from_club_id: 20, to_club_id: 30 }],
			[
				{ club_id: 10, tier: 1, league_api_id: 39 },
				{ club_id: 20, tier: 1, league_api_id: 140 },
			],
		);
		const rows = await loadTransfers(db, 1);
		expect(rows.map((r) => [r.fromCountry, r.toCountry])).toEqual([
			["England", "Spain"],
			["Spain", null],
		]);
		expect(calls.n).toBe(2);
	});

	it("reads no countries without a move", async () => {
		const { db, calls } = fakeDb([]);
		expect(await loadTransfers(db, 1)).toEqual([]);
		expect(calls.n).toBe(1);
	});
});
