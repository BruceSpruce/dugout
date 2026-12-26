import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { describe, expect, it, vi } from "vitest";

import type { Db } from "~/import/api-football/load";
import { gameLiveMatch } from "~/server/db/schema";
import type { LiveRowLite } from "./match-flow";
import { finishInTx, playOthersInDb } from "./round-tx";

// The match itself is not played here: only the queries around it count.
vi.mock("./match-flow", async (original) => ({
	...(await original<typeof import("./match-flow")>()),
	finishRound: () => ({ ok: true, from: { seasonNo: 1, round: 4 } }),
}));

/**
 * Drizzle over a fake connection: the first query answers with a live-match row of the given
 * status and other countries, every later one with nothing.
 */
function fakeDb(status: "live" | "finished", otherCountries?: string[]) {
	const row: Record<string, unknown> = {
		gameId: 7,
		fixtureId: 101,
		seasonNo: 1,
		round: 4,
		seed: 99,
		setup: {},
		background: {
			matches: [],
			fromStep: 4,
			...(otherCountries ? { otherCountries } : {}),
		} satisfies LiveRowLite["background"],
		otherBackground: null,
		changes: [],
		minute: 90,
		status,
		updatedAt: "2026-01-01 00:00:00+00",
	};
	const queries: string[] = [];
	const client = {
		options: { parsers: {}, serializers: {} },
		unsafe: (text: string) => {
			queries.push(text);
			const first = queries.length === 1;
			// The light read leaves other_background and updated_at out.
			const keys = Object.keys(getTableColumns(gameLiveMatch)).filter(
				(k) =>
					text.startsWith("update") ||
					(k !== "otherBackground" && k !== "updatedAt"),
			);
			return Object.assign(Promise.resolve([]), {
				values: async () => (first ? [keys.map((k) => row[k])] : []),
			});
		},
	} as unknown as postgres.Sql;
	return { db: drizzle(client) as unknown as Db, queries };
}

describe("playOthersInDb", () => {
	it("does one light read when the row names no other country", async () => {
		const { db, queries } = fakeDb("live");
		expect(await playOthersInDb(db, 7)).toBe("none");
		expect(queries).toHaveLength(1);
	});

	it("does one light read when the match is finished", async () => {
		const { db, queries } = fakeDb("finished", ["Testland"]);
		expect(await playOthersInDb(db, 7)).toBe("none");
		expect(queries).toHaveLength(1);
	});
});

describe("finishInTx", () => {
	it("goes from the takeover straight to the game lock without other countries", async () => {
		const { db, queries } = fakeDb("finished");
		await expect(finishInTx(db, 7)).rejects.toMatchObject({
			code: "gameNotFound",
		});
		expect(queries).toHaveLength(2);
		expect(queries[0]).toMatch(/^update "dugout_game_live_match"/);
		expect(queries[1]).toMatch(/from dugout_game where id = \$1 for update/);
	});

	it("loads the world after the takeover when other countries are missing", async () => {
		const { db, queries } = fakeDb("finished", ["Testland"]);
		await expect(finishInTx(db, 7)).rejects.toMatchObject({
			code: "gameNotFound",
		});
		expect(queries.length).toBeGreaterThan(1);
		expect(queries.some((q) => q.includes("for update"))).toBe(false);
	});
});
