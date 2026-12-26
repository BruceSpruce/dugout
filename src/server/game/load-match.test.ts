import { getTableColumns, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { describe, expect, it } from "vitest";

import type { Db } from "~/import/api-football/load";
import { AppError, isAppError } from "~/server/app-error";
import { gamePlayerMatch, gamePlayerState } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import {
	insertAppearances,
	insertLiveRow,
	loadLiveRow,
	lockGamePosition,
	saveOtherBackground,
	upsertPlayerStates,
} from "./load-match";
import type {
	LiveMatchRow,
	RoundAppearance,
	RoundFinish,
	StoredOtherBackground,
} from "./match-flow";

type Row = { season_no: number; current_round: number };

/** A fake transaction whose execute returns `rows` and records the statements it got. */
function fakeTx(rows: Row[]) {
	const statements: SQL[] = [];
	const tx = {
		execute: async (q: SQL) => {
			statements.push(q);
			return rows;
		},
	} as unknown as DbOrTx;
	return { tx, statements };
}

const sqlOf = (q: SQL) => new PgDialect().sqlToQuery(q).sql;

async function codeOf(p: Promise<unknown>): Promise<string | null> {
	try {
		await p;
		return null;
	} catch (e) {
		expect(e).toBeInstanceOf(AppError);
		return isAppError(e, "roundMoved")
			? "roundMoved"
			: isAppError(e, "gameNotFound")
				? "gameNotFound"
				: "other";
	}
}

describe("lockGamePosition", () => {
	it("passes at the expected position with one locking select", async () => {
		const { tx, statements } = fakeTx([{ season_no: 2, current_round: 14 }]);
		await expect(
			lockGamePosition(tx, 7, { seasonNo: 2, round: 14 }),
		).resolves.toBeUndefined();
		expect(statements).toHaveLength(1);
		const [q] = statements;
		if (!q) throw new Error("no statement");
		const text = sqlOf(q);
		expect(text).toMatch(/from dugout_game where id = \$1 for update/);
	});

	it("throws roundMoved when the round moved", async () => {
		const { tx } = fakeTx([{ season_no: 2, current_round: 15 }]);
		expect(
			await codeOf(lockGamePosition(tx, 7, { seasonNo: 2, round: 14 })),
		).toBe("roundMoved");
	});

	it("throws roundMoved when the season moved", async () => {
		const { tx } = fakeTx([{ season_no: 3, current_round: 14 }]);
		expect(
			await codeOf(lockGamePosition(tx, 7, { seasonNo: 2, round: 14 })),
		).toBe("roundMoved");
	});

	it("throws gameNotFound without a game row", async () => {
		const { tx } = fakeTx([]);
		expect(
			await codeOf(lockGamePosition(tx, 7, { seasonNo: 2, round: 14 })),
		).toBe("gameNotFound");
	});
});

describe("insertAppearances", () => {
	const columns = Object.values(getTableColumns(gamePlayerMatch));

	// Every statistic has its own number, so a value under the wrong column shows.
	const appearance = (
		playerId: number,
		over: Partial<RoundAppearance> = {},
	): RoundAppearance => ({
		playerId,
		fixtureId: 101,
		clubId: 102,
		step: 103,
		minutes: 104,
		yellow: true,
		red: "none",
		injured: 105,
		goals: 201,
		assists: 202,
		shots: 203,
		shotsOn: 204,
		keyPasses: 205,
		passes: 206,
		passesOk: 207,
		tackles: 208,
		interceptions: 209,
		blocks: 210,
		duels: 211,
		duelsWon: 212,
		dribbles: 213,
		dribblesOk: 214,
		fouls: 215,
		fouled: 216,
		saves: 217,
		conceded: 218,
		errors: 219,
		penaltiesMissed: 220,
		rating: 68,
		...over,
	});

	async function write(appearances: RoundAppearance[]) {
		const { tx, statements } = fakeTx([]);
		await insertAppearances(tx, 7, 2, appearances);
		return statements.map((q) => new PgDialect().sqlToQuery(q));
	}

	/** The array parameter of every column, by column name, split into elements. */
	async function arraysOf(appearances: RoundAppearance[]) {
		const [q] = await write(appearances);
		if (!q) throw new Error("no statement");
		return Object.fromEntries(
			columns.map((c, i) => [
				c.name,
				String(q.params[i]).slice(1, -1).split(","),
			]),
		);
	}

	it("writes more than 1000 rows with one statement, one parameter per column", async () => {
		const queries = await write(
			Array.from({ length: 1500 }, (_, i) => appearance(i + 1)),
		);
		expect(queries).toHaveLength(1);
		expect(queries[0]?.params).toHaveLength(columns.length);
		for (const p of queries[0]?.params ?? []) {
			expect(String(p).slice(1, -1).split(",")).toHaveLength(1500);
		}
	});

	it("names the columns, casts each array and skips rows already stored", async () => {
		const [q] = await write([appearance(1)]);
		const names = columns.map((c) => `"${c.name}"`).join(", ");
		const arrays = columns
			.map((c, i) => `$${i + 1}::${c.getSQLType()}[]`)
			.join(", ");
		expect(q?.sql.replace(/\s+/g, " ")).toBe(
			`insert into "dugout_game_player_match" (${names}) select * from unnest(${arrays}) on conflict ("game_id", "season_no", "fixture_id", "player_id") do nothing`,
		);
	});

	it("puts every value under its own column", async () => {
		expect(await arraysOf([appearance(11), appearance(12)])).toEqual({
			game_id: ["7", "7"],
			season_no: ["2", "2"],
			fixture_id: ["101", "101"],
			player_id: ["11", "12"],
			club_id: ["102", "102"],
			step: ["103", "103"],
			minutes: ["104", "104"],
			yellow: ["t", "t"],
			red: ["NULL", "NULL"],
			injured: ["105", "105"],
			goals: ["201", "201"],
			assists: ["202", "202"],
			shots: ["203", "203"],
			shots_on: ["204", "204"],
			key_passes: ["205", "205"],
			passes: ["206", "206"],
			passes_ok: ["207", "207"],
			tackles: ["208", "208"],
			interceptions: ["209", "209"],
			blocks: ["210", "210"],
			duels: ["211", "211"],
			duels_won: ["212", "212"],
			dribbles: ["213", "213"],
			dribbles_ok: ["214", "214"],
			fouls: ["215", "215"],
			fouled: ["216", "216"],
			saves: ["217", "217"],
			conceded: ["218", "218"],
			errors: ["219", "219"],
			penalties_missed: ["220", "220"],
			rating: ["68", "68"],
		});
	});

	it("keeps red cards and writes missing values as NULL", async () => {
		const arrays = await arraysOf([
			appearance(1, { red: "second-yellow", yellow: false }),
			appearance(2, { red: "straight", goals: undefined, rating: null }),
		]);
		expect(arrays.red).toEqual(['"second-yellow"', '"straight"']);
		expect(arrays.yellow).toEqual(["f", "t"]);
		expect(arrays.goals).toEqual(["201", "NULL"]);
		expect(arrays.rating).toEqual(["68", "NULL"]);
	});

	it("executes nothing for an empty list", async () => {
		expect(await write([])).toHaveLength(0);
	});
});

describe("upsertPlayerStates", () => {
	const columns = Object.values(getTableColumns(gamePlayerState));

	// A different number in every column, so a value under the wrong column shows.
	const state = (
		playerId: number,
		over: Partial<RoundFinish["states"][number]["state"]> = {},
	): RoundFinish["states"][number] => ({
		playerId,
		state: {
			fitness: 87.625,
			form: -1.375,
			yellowCount: 3,
			suspendedFor: 4,
			injuredFor: 5,
			...over,
		},
	});

	async function write(states: RoundFinish["states"]) {
		const { tx, statements } = fakeTx([]);
		await upsertPlayerStates(tx, 7, states);
		return statements.map((q) => new PgDialect().sqlToQuery(q));
	}

	it("writes more than 1000 states with one statement of 7 parameters", async () => {
		const queries = await write(
			Array.from({ length: 1500 }, (_, i) => state(i + 1)),
		);
		expect(queries).toHaveLength(1);
		expect(queries[0]?.params).toHaveLength(7);
		for (const p of queries[0]?.params ?? []) {
			expect(String(p).slice(1, -1).split(",")).toHaveLength(1500);
		}
	});

	it("casts each array and overwrites every column outside the key", async () => {
		const [q] = await write([state(1)]);
		expect(q?.sql.replace(/\s+/g, " ")).toBe(
			'insert into "dugout_game_player_state" ("game_id", "player_id", "fitness", "form", "yellow_count", "suspended_for", "injured_for") select * from unnest($1::integer[], $2::integer[], $3::real[], $4::real[], $5::integer[], $6::integer[], $7::integer[]) on conflict ("game_id", "player_id") do update set "fitness" = excluded."fitness", "form" = excluded."form", "yellow_count" = excluded."yellow_count", "suspended_for" = excluded."suspended_for", "injured_for" = excluded."injured_for"',
		);
	});

	it("puts every value under its own column, without rounding", async () => {
		const [q] = await write([
			state(11),
			state(12, { fitness: 99.5, form: 0.25, injuredFor: 6 }),
		]);
		expect(
			Object.fromEntries(columns.map((c, i) => [c.name, q?.params[i]])),
		).toEqual({
			game_id: "{7,7}",
			player_id: "{11,12}",
			fitness: "{87.625,99.5}",
			form: "{-1.375,0.25}",
			yellow_count: "{3,3}",
			suspended_for: "{4,4}",
			injured_for: "{5,6}",
		});
	});

	it("executes nothing for an empty list", async () => {
		expect(await write([])).toHaveLength(0);
	});
});

/** Drizzle over a fake connection that answers every query with `rows` and records it. */
function fakeDb(rows: unknown[][]) {
	const queries: { sql: string; params: unknown[] }[] = [];
	const client = {
		options: { parsers: {}, serializers: {} },
		unsafe: (text: string, params: unknown[]) => {
			queries.push({ sql: text, params });
			return { values: async () => rows };
		},
	} as unknown as postgres.Sql;
	return { db: drizzle(client) as unknown as Db, queries };
}

describe("other_background of the live row", () => {
	const other: StoredOtherBackground = {
		matches: [],
		appearances: {},
		states: [],
	};
	const row: LiveMatchRow = {
		gameId: 7,
		fixtureId: 101,
		seasonNo: 2,
		round: 14,
		seed: 99,
		setup: {} as LiveMatchRow["setup"],
		background: { ...other, fromStep: 13, otherCountries: ["Testland"] },
		otherBackground: other,
		changes: [],
		minute: 0,
		status: "live",
	};

	it("saveOtherBackground writes only the column, only to the live row it was played for", async () => {
		const { db, queries } = fakeDb([[7]]);
		expect(await saveOtherBackground(db, row, other)).toBe(true);
		expect(queries).toHaveLength(1);
		const t = '"dugout_game_live_match"';
		// No updated_at in the set: the abandon rule counts from it.
		expect(queries[0]?.sql).toBe(
			`update ${t} set "other_background" = $1 where (${t}."game_id" = $2 and ${t}."status" = $3 and ${t}."season_no" = $4 and ${t}."round" = $5 and ${t}."seed" = $6 and ${t}."other_background" is null) returning "game_id"`,
		);
		expect(queries[0]?.params).toEqual([
			JSON.stringify(other),
			7,
			"live",
			2,
			14,
			99,
		]);
	});

	it("saveOtherBackground is false when no row matches", async () => {
		const { db } = fakeDb([]);
		expect(await saveOtherBackground(db, row, other)).toBe(false);
	});

	it("insertLiveRow empties the column of a new and of an overwritten row", async () => {
		const { db, queries } = fakeDb([[7]]);
		expect(await insertLiveRow(db, row)).toBe(true);
		const [q] = queries;
		if (!q) throw new Error("no query");
		const names = (/\(([^)]*)\) values/.exec(q.sql)?.[1] ?? "").split(", ");
		const values = (/values \(([^)]*)\)/.exec(q.sql)?.[1] ?? "").split(", ");
		const paramOf = (placeholder: string | undefined) =>
			q.params[Number(placeholder?.slice(1)) - 1];
		expect(paramOf(values[names.indexOf('"other_background"')])).toBeNull();
		const update = /do update set .*?"other_background" = (\$\d+)/.exec(q.sql);
		expect(update).not.toBeNull();
		expect(paramOf(update?.[1])).toBeNull();
	});

	it("the light read leaves the column out", async () => {
		const { db, queries } = fakeDb([]);
		expect(await loadLiveRow(db, 7)).toBeNull();
		expect(queries[0]?.sql).not.toContain("other_background");
	});
});
