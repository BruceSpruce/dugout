import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
	CALENDAR,
	COPA_DEL_REY_ID,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";
import type { DbOrTx } from "~/server/db/types";
import {
	loadInbox,
	type NewMessage,
	rewriteCupDraws,
	writeCupDrawMessage,
} from "./inbox";

type CupRow = {
	league_api_id: number;
	round: number;
	home: number;
	away: number;
};

/** A fake transaction of a human at `clubId` whose (last) club plays in league `leagueApiId`. */
function fakeTx(
	clubId: number | null,
	leagueApiId: number,
	cupRows: CupRow[] = [],
) {
	const messages: NewMessage[] = [];
	const deletes: { sql: string; params: unknown[] }[] = [];
	const tx = {
		execute: async (q: SQL) => {
			const query = new PgDialect().sqlToQuery(q);
			if (query.sql.startsWith("delete from dugout_game_message")) {
				deletes.push(query);
				return [];
			}
			if (query.sql.includes("gc.stage = 'cup'")) return cupRows;
			if (query.sql.includes("dugout_game_coach_spell")) {
				return [{ league_api_id: leagueApiId }];
			}
			return [{ club_id: clubId }];
		},
		insert: () => ({
			values: (m: NewMessage) => {
				messages.push(m);
				return { onConflictDoNothing: async () => undefined };
			},
		}),
	} as unknown as DbOrTx;
	return { tx, messages, deletes };
}

describe("writeCupDrawMessage", () => {
	const pairs = [
		{ home: 3, away: 4 },
		{ home: 6, away: 1 },
	];

	it("tells a user of the cup's country his opponent, or that he is not in the round", async () => {
		const plays = fakeTx(1, 42);
		await writeCupDrawMessage(plays.tx, 7, 1, LEAGUE_CUP_ID, 2, pairs);
		expect(plays.messages).toMatchObject([
			{
				kind: "cupDraw",
				seasonNo: 1,
				position: CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2),
				params: {
					cup: LEAGUE_CUP_ID,
					round: 2,
					userIn: true,
					opponentClubId: 6,
				},
			},
		]);
		// Unemployed, his last club in England.
		const idle = fakeTx(null, 42);
		await writeCupDrawMessage(idle.tx, 7, 1, LEAGUE_CUP_ID, 2, pairs);
		expect(idle.messages).toMatchObject([
			{ params: { userIn: false, opponentClubId: null } },
		]);
	});

	it("tells nothing to a user in Spain, with a club or after his last one", async () => {
		for (const clubId of [500, null]) {
			const { tx, messages } = fakeTx(clubId, 140);
			await writeCupDrawMessage(tx, 7, 1, FA_CUP_ID, 1, pairs);
			expect(messages).toEqual([]);
		}
	});
});

describe("rewriteCupDraws", () => {
	/** The next own match right after the winter window. */
	const reveal = CALENDAR.positionOfLeagueStep(24);
	const drawn: CupRow[] = [
		// Told already.
		{ league_api_id: LEAGUE_CUP_ID, round: 5, home: 1, away: 2 },
		{ league_api_id: LEAGUE_CUP_ID, round: 6, home: 1, away: 9 },
		{ league_api_id: FA_CUP_ID, round: 4, home: 3, away: 4 },
		{ league_api_id: FA_CUP_ID, round: 4, home: 8, away: 1 },
	];

	it("writes the draws not shown yet again for the new club in England, by position", async () => {
		const { tx, messages, deletes } = fakeTx(1, 42, drawn);
		await rewriteCupDraws(tx, 7, 1, reveal);
		expect(deletes).toHaveLength(1);
		expect(deletes[0]?.params).toEqual([7, 1, 1, reveal]);
		expect(messages.map((m) => m.params)).toEqual([
			{ cup: FA_CUP_ID, round: 4, userIn: true, opponentClubId: 8 },
			{ cup: LEAGUE_CUP_ID, round: 6, userIn: true, opponentClubId: 9 },
		]);
	});

	it("only deletes them for a new club in Spain", async () => {
		const { tx, messages, deletes } = fakeTx(500, 140, drawn);
		await rewriteCupDraws(tx, 7, 1, reveal);
		expect(deletes).toHaveLength(1);
		expect(messages).toEqual([]);
	});
});

describe("rewriteCupDraws of two cups at one position (copa-del-rey p1)", () => {
	const drawn: CupRow[] = [
		{ league_api_id: FA_CUP_ID, round: 4, home: 3, away: 4 },
		{ league_api_id: COPA_DEL_REY_ID, round: 5, home: 500, away: 501 },
		{ league_api_id: COPA_DEL_REY_ID, round: 5, home: 502, away: 503 },
		{ league_api_id: COPA_DEL_REY_ID, round: 8, home: 501, away: 500 },
	];
	const at = CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, 5);

	it("each user gets the draw of his country's cup, a second leg has no message", async () => {
		expect(CALENDAR.positionOfCupRound(FA_CUP_ID, 4)).toBe(at);
		const spain = fakeTx(501, 140, drawn);
		await rewriteCupDraws(spain.tx, 7, 1, at - 3);
		expect(spain.messages).toMatchObject([
			{
				position: at,
				params: {
					cup: COPA_DEL_REY_ID,
					round: 5,
					userIn: true,
					opponentClubId: 500,
				},
			},
		]);
		const england = fakeTx(4, 42, drawn);
		await rewriteCupDraws(england.tx, 7, 1, at - 3);
		expect(england.messages.map((m) => m.params)).toEqual([
			{ cup: FA_CUP_ID, round: 4, userIn: true, opponentClubId: 3 },
		]);
	});
});

describe("rewriteCupDraws with a super cup (super-cups p1)", () => {
	it("a super cup is not drawn: no message", async () => {
		const spain = fakeTx(501, 140, [
			{ league_api_id: SUPERCOPA_ID, round: 1, home: 500, away: 501 },
			{ league_api_id: SUPERCOPA_ID, round: 1, home: 502, away: 503 },
		]);
		await rewriteCupDraws(spain.tx, 7, 1, 1);
		expect(spain.messages).toEqual([]);
	});
});

describe("loadInbox with a draw not seen yet (screen-pack-3 p3)", () => {
	/** Two seasons with the same round drawn; `pending` = what loadPendingDraws reads. */
	const inbox = (pending: { cup: number; round: number }[]) => {
		const row = (id: number, seasonNo: number, opponentClubId: number) => ({
			id,
			gameId: 7,
			seasonNo,
			position: CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2),
			kind: "cupDraw",
			key: "cupDraw:48:2",
			params: { cup: LEAGUE_CUP_ID, round: 2, userIn: true, opponentClubId },
			readAt: null,
		});
		const messages = [row(2, 2, 6), row(1, 1, 9)];
		const names = [
			{ id: 6, name: "Six" },
			{ id: 9, name: "Nine" },
		];
		const db = {
			execute: async (q: SQL) => {
				const { sql: text } = new PgDialect().sqlToQuery(q);
				return text.includes("'cupDraw'")
					? pending
					: [{ season_no: 2, current_round: 6, club_id: null }];
			},
			select: (fields?: unknown) => ({
				from: () => ({
					where: () =>
						fields === undefined ? { orderBy: async () => messages } : names,
				}),
			}),
		} as unknown as DbOrTx;
		return { messages, items: loadInbox(db, 7) };
	};

	it("hides the opponent of the current season's round only, in a copy", async () => {
		const { messages, items } = inbox([{ cup: LEAGUE_CUP_ID, round: 2 }]);
		const [now, before] = await items;
		expect(now).toMatchObject({
			seasonNo: 2,
			drawPending: true,
			params: { userIn: true, opponentClubId: null },
			clubNames: {},
		});
		expect(before).toMatchObject({
			seasonNo: 1,
			drawPending: false,
			params: { opponentClubId: 9 },
			clubNames: { 9: "Nine" },
		});
		expect(messages[0]?.params.opponentClubId).toBe(6);
	});

	it("tells the opponent once the draw is seen", async () => {
		const [now] = await inbox([]).items;
		expect(now).toMatchObject({
			drawPending: false,
			params: { opponentClubId: 6 },
			clubNames: { 6: "Six" },
		});
	});
});
