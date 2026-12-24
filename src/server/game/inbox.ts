// Writing the inbox messages: one row per career event, inside the transaction of the event.
// The key is unique per game and season, so a replayed write adds nothing.

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { CUP_DRAW_LEAD } from "~/engine/world-calendar";
import { club, gameMessage, player } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadRevealPosition } from "./cup";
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
 * A message is delivered once the game has reached its season position (isDelivered). A cupDraw
 * message is stored at its round's cup position but delivered from the round's draw position
 * (position - CUP_DRAW_LEAD) on, compared with the game's reveal position (loadRevealPosition: the
 * human's upcoming own league match): a later round is written right after the round before,
 * often several league steps ahead, and stays hidden until one league step before it is played.
 */
async function deliveredOf(db: DbOrTx, gameId: number) {
	const reveal = await loadRevealPosition(db, gameId);
	const current = sql`(select g.season_no, g.current_round from dugout_game g where g.id = ${gameMessage.gameId})`;
	if (reveal === null) {
		return sql`(${gameMessage.seasonNo}, ${gameMessage.position}) <= ${current}`;
	}
	return sql`(case when ${gameMessage.kind} = 'cupDraw'
		then (${gameMessage.seasonNo}, ${gameMessage.position} - ${CUP_DRAW_LEAD}::int)
			<= (${reveal.seasonNo}::int, ${reveal.position}::int)
		else (${gameMessage.seasonNo}, ${gameMessage.position}) <= ${current} end)`;
}

export type InboxItem = {
	id: number;
	seasonNo: number;
	position: number;
	kind: InboxKind;
	params: InboxMessageParams;
	readAt: Date | null;
	href: string;
	/** Names of the clubs in `params` by id (cup opponent, the club of the season end or the generations). */
	clubNames: Record<number, string>;
	/** Names of the players in `params` by id (generations). */
	playerNames: Record<number, string>;
};

function clubIdsOf(kind: InboxKind, params: InboxMessageParams): number[] {
	if (kind === "cupDraw" && "opponentClubId" in params) {
		return params.opponentClubId === null ? [] : [params.opponentClubId];
	}
	if ((kind === "seasonEnd" || kind === "generations") && "clubId" in params) {
		return params.clubId === null ? [] : [params.clubId];
	}
	return [];
}

function playerIdsOf(kind: InboxKind, params: InboxMessageParams): number[] {
	return kind === "generations" && "retired" in params
		? [...params.joined, ...params.retired]
		: [];
}

/** The entries of `names` for the given ids (an unknown id is left out). */
function namesOf(
	names: ReadonlyMap<number, string>,
	ids: number[],
): Record<number, string> {
	return Object.fromEntries(
		ids.flatMap((id) => {
			const name = names.get(id);
			return name === undefined ? [] : [[id, name]];
		}),
	);
}

/** Messages of the game, newest first; rows whose params do not parse are skipped. */
export async function loadInbox(
	db: DbOrTx,
	gameId: number,
): Promise<InboxItem[]> {
	const rows = await db
		.select()
		.from(gameMessage)
		.where(and(eq(gameMessage.gameId, gameId), await deliveredOf(db, gameId)))
		.orderBy(desc(gameMessage.id));
	const parsed = rows.flatMap((r) => {
		const params = parseParams(r.kind, r.params);
		return params ? [{ row: r, params }] : [];
	});
	const ids = [
		...new Set(parsed.flatMap((x) => clubIdsOf(x.row.kind, x.params))),
	];
	const clubs =
		ids.length === 0
			? []
			: await db
					.select({ id: club.id, name: club.name })
					.from(club)
					.where(inArray(club.id, ids));
	const clubNames = new Map(clubs.map((c) => [c.id, c.name]));
	const playerIds = [
		...new Set(parsed.flatMap((x) => playerIdsOf(x.row.kind, x.params))),
	];
	const players =
		playerIds.length === 0
			? []
			: await db
					.select({ id: player.id, name: player.name })
					.from(player)
					.where(inArray(player.id, playerIds));
	const playerNames = new Map(players.map((p) => [p.id, p.name]));
	return parsed.map(({ row, params }) => {
		const message = {
			kind: row.kind,
			params,
			seasonNo: row.seasonNo,
		} as InboxMessage & { seasonNo: number };
		return {
			id: row.id,
			seasonNo: row.seasonNo,
			position: row.position,
			kind: row.kind,
			params,
			readAt: row.readAt,
			href: messageHref(gameId, message),
			clubNames: namesOf(clubNames, clubIdsOf(row.kind, params)),
			playerNames: namesOf(playerNames, playerIdsOf(row.kind, params)),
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
				await deliveredOf(db, gameId),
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
				await deliveredOf(db, gameId),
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
				await deliveredOf(db, gameId),
			),
		);
}
