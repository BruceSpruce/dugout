// Whether the user has seen the draw of a cup round, watched to the last ball or skipped: `seen` in
// the params of its cupDraw message (inbox-model.ts). Until then no screen tells him the pairs of the
// round (loadPendingDraws). No import of inbox.ts, which reads the pending draws itself.

import { sql } from "drizzle-orm";
import { CUP_RULES } from "~/engine/cups";
import { CALENDAR, type CupId } from "~/engine/world-calendar";
import type { DbOrTx } from "~/server/db/types";
import { loadRevealPosition } from "./cup";
import { cupDrawMessageKey, drawKey, isDelivered } from "./inbox-model";

/**
 * The draws (drawKey) of the game's current season the user has not seen yet. Only rounds not played
 * yet, from the game's position on, and not the one whose match he plays right now. A round without a
 * cupDraw message (a second leg, a super cup, a cup of another country) is never among them. The
 * reveal position is not looked at: every screen applies it first.
 */
export async function loadPendingDraws(
	db: DbOrTx,
	gameId: number,
): Promise<ReadonlySet<string>> {
	const rows = await db.execute<{ cup: number; round: number }>(
		sql`select (m.params->>'cup')::int as cup, (m.params->>'round')::int as round
			from dugout_game_message m
			join dugout_game g on g.id = m.game_id and g.season_no = m.season_no
			where m.game_id = ${gameId} and m.kind = 'cupDraw'
				and m.position >= g.current_round
				and m.params->>'seen' is distinct from 'true'
				and not exists (
					select 1 from dugout_game_live_match l
					where l.game_id = m.game_id and l.status = 'live'
						and l.season_no = m.season_no and l.round = m.position
				)`,
	);
	return new Set(rows.map((r) => drawKey(r.cup, r.round)));
}

/**
 * Marks the draw of a round of the current season as seen, once its message is delivered; a repeat, a
 * round without a message and one not delivered yet change nothing. The message stays unread.
 */
export async function markDrawSeen(
	db: DbOrTx,
	gameId: number,
	cup: CupId,
	round: number,
): Promise<void> {
	if (round > CUP_RULES[cup].rounds) return;
	const reveal = await loadRevealPosition(db, gameId);
	if (!reveal) return;
	const { seasonNo, position } = reveal;
	const delivered = isDelivered(
		"cupDraw",
		seasonNo,
		CALENDAR.positionOfCupRound(cup, round),
		// A cupDraw message is compared with the reveal position only.
		{ seasonNo, currentRound: position, revealPosition: position },
	);
	if (!delivered) return;
	await db.execute(
		sql`update dugout_game_message
			set params = params || '{"seen": true}'::jsonb
			where game_id = ${gameId} and season_no = ${seasonNo}
				and key = ${cupDrawMessageKey(cup, round)}
				and params->>'seen' is distinct from 'true'`,
	);
}
