// Writing the inbox messages: one row per career event, inside the transaction of the event.
// The key is unique per game and season, so a replayed write adds nothing.

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { club, gameMessage } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import {
	type InboxKind,
	type InboxMessage,
	type InboxMessageParams,
	messageHref,
	messageKey,
	parseParams,
} from "./inbox-model";

export type NewMessage = InboxMessage & {
	seasonNo: number;
	/** Season position at which the event happened. */
	position: number;
};

/** Inserts the message; a message with the same key in the same season is left alone. */
export async function insertMessage(
	tx: DbOrTx,
	gameId: number,
	message: NewMessage,
): Promise<void> {
	await tx
		.insert(gameMessage)
		.values({
			gameId,
			seasonNo: message.seasonNo,
			position: message.position,
			kind: message.kind,
			key: messageKey(message),
			params: message.params,
		})
		.onConflictDoNothing({
			target: [gameMessage.gameId, gameMessage.seasonNo, gameMessage.key],
		});
}

/** The club of the human coach (null when he has none). */
export async function loadHumanClubId(
	tx: DbOrTx,
	gameId: number,
): Promise<number | null> {
	const [r] = await tx.execute<{ club_id: number | null }>(
		sql`select club_id from dugout_game_coach where game_id = ${gameId} and is_human`,
	);
	return r?.club_id ?? null;
}

/**
 * A message is delivered once the game has reached its season position: the draw of a later cup
 * round is written right after the round before (often several league steps ahead of it), and
 * must stay hidden until the round's position, where the live draw is shown.
 */
const delivered = sql`(${gameMessage.seasonNo}, ${gameMessage.position}) <= (
	select g.season_no, g.current_round from dugout_game g where g.id = ${gameMessage.gameId})`;

export type InboxItem = {
	id: number;
	seasonNo: number;
	position: number;
	kind: InboxKind;
	params: InboxMessageParams;
	readAt: Date | null;
	href: string;
	/** Names of the clubs in `params` by id (cup opponent, the club of the season end). */
	clubNames: Record<number, string>;
};

function clubIdsOf(kind: InboxKind, params: InboxMessageParams): number[] {
	if (kind === "cupDraw" && "opponentClubId" in params) {
		return params.opponentClubId === null ? [] : [params.opponentClubId];
	}
	if (kind === "seasonEnd" && "clubId" in params) return [params.clubId];
	return [];
}

/** Messages of the game, newest first; rows whose params do not parse are skipped. */
export async function loadInbox(
	db: DbOrTx,
	gameId: number,
): Promise<InboxItem[]> {
	const rows = await db
		.select()
		.from(gameMessage)
		.where(and(eq(gameMessage.gameId, gameId), delivered))
		.orderBy(desc(gameMessage.id));
	const parsed = rows.flatMap((r) => {
		const params = parseParams(r.kind, r.params);
		return params ? [{ row: r, params }] : [];
	});
	const ids = [
		...new Set(parsed.flatMap((x) => clubIdsOf(x.row.kind, x.params))),
	];
	const names: Record<number, string> = {};
	if (ids.length > 0) {
		const clubs = await db
			.select({ id: club.id, name: club.name })
			.from(club)
			.where(inArray(club.id, ids));
		for (const c of clubs) names[c.id] = c.name;
	}
	return parsed.map(({ row, params }) => {
		const message = {
			kind: row.kind,
			params,
			seasonNo: row.seasonNo,
		} as InboxMessage & { seasonNo: number };
		const clubNames: Record<number, string> = {};
		for (const cid of clubIdsOf(row.kind, params)) {
			const name = names[cid];
			if (name !== undefined) clubNames[cid] = name;
		}
		return {
			id: row.id,
			seasonNo: row.seasonNo,
			position: row.position,
			kind: row.kind,
			params,
			readAt: row.readAt,
			href: messageHref(gameId, message),
			clubNames,
		};
	});
}

export async function countUnread(db: DbOrTx, gameId: number): Promise<number> {
	const [r] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(gameMessage)
		.where(
			and(
				eq(gameMessage.gameId, gameId),
				isNull(gameMessage.readAt),
				delivered,
			),
		);
	return r?.n ?? 0;
}

/** Marks one message of the game as read (nothing for another game's message). */
export async function markRead(
	db: DbOrTx,
	gameId: number,
	messageId: number,
): Promise<void> {
	await db
		.update(gameMessage)
		.set({ readAt: sql`now()` })
		.where(
			and(
				eq(gameMessage.gameId, gameId),
				eq(gameMessage.id, messageId),
				isNull(gameMessage.readAt),
				delivered,
			),
		);
}

export async function markAllRead(db: DbOrTx, gameId: number): Promise<void> {
	await db
		.update(gameMessage)
		.set({ readAt: sql`now()` })
		.where(
			and(
				eq(gameMessage.gameId, gameId),
				isNull(gameMessage.readAt),
				delivered,
			),
		);
}
