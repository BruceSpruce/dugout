// Writing the inbox messages: one row per career event, inside the transaction of the event.
// The key is unique per game and season, so a replayed write adds nothing.

import { sql } from "drizzle-orm";

import { gameMessage } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { type InboxMessage, messageKey } from "./inbox-model";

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
