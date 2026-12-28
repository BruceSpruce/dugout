import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { CALENDAR, LEAGUE_CUP_ID } from "~/engine/world-calendar";
import type { DbOrTx } from "~/server/db/types";
import { loadPendingDraws, markDrawSeen } from "./cup-draw-seen";
import { drawKey } from "./inbox-model";

/** A database of a game of season 2 at `position` whose user has no club; keeps the updates. */
function fakeDb(position: number, pending: { cup: number; round: number }[]) {
	const updates: { sql: string; params: unknown[] }[] = [];
	const db = {
		execute: async (q: SQL) => {
			const query = new PgDialect().sqlToQuery(q);
			if (query.sql.startsWith("update")) {
				updates.push(query);
				return [];
			}
			return query.sql.includes("dugout_game_message")
				? pending
				: [{ season_no: 2, current_round: position, club_id: null }];
		},
	} as unknown as DbOrTx;
	return { db, updates };
}

describe("cup draws seen (screen-pack-3 p3)", () => {
	const drawAt = CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2);

	it("loadPendingDraws gives the keys of the rounds", async () => {
		const { db } = fakeDb(drawAt, [{ cup: LEAGUE_CUP_ID, round: 2 }]);
		expect(await loadPendingDraws(db, 7)).toEqual(
			new Set([drawKey(LEAGUE_CUP_ID, 2)]),
		);
	});

	it("markDrawSeen writes the delivered message of the current season, nothing else", async () => {
		const { db, updates } = fakeDb(drawAt, []);
		await markDrawSeen(db, 7, LEAGUE_CUP_ID, 2);
		expect(updates).toHaveLength(1);
		expect(updates[0]?.params).toEqual([7, 2, "cupDraw:48:2"]);
		expect(updates[0]?.sql).not.toContain("read_at");
	});

	it("markDrawSeen ignores a draw not delivered yet and a round the cup does not have", async () => {
		const early = fakeDb(drawAt - 1, []);
		await markDrawSeen(early.db, 7, LEAGUE_CUP_ID, 2);
		await markDrawSeen(early.db, 7, LEAGUE_CUP_ID, 99);
		expect(early.updates).toEqual([]);
	});
});
