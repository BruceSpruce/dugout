// The user's last formation as the default of his next match: the human coach's formation is the
// last one saved, from the squad screen (saveLineup) or from a change during a match (the end of
// the round). `lastUserFormation` and `reslotLineup` are pure; `saveMatchFormation` is the thin
// DB layer called inside the round's finish transaction.

import { and, eq, sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import type { LiveChange } from "~/engine/live-match";
import { bestElevenFor, type FormationId } from "~/engine/tactics";
import { gameCoach, gameLineup } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadGameSquads } from "./player-attributes";

/** The formation of the user's last tactic change of a match; null without one (AI and takeover changes carry none). */
export function lastUserFormation(changes: LiveChange[]): FormationId | null {
	let last: FormationId | null = null;
	for (const c of changes) {
		if (c.kind === "tactic" && c.by === "player") last = c.formation;
	}
	return last;
}

export type SavedLineup = {
	formation: string;
	style: string;
	starters: number[];
	bench: number[];
};

/**
 * A saved lineup moved to another formation: the same starters placed in the new formation's
 * slot order (bestElevenFor, as the engine does on a formation change), bench and style kept.
 * Starters missing from `players` are dropped (the lineup was invalid before already).
 */
export function reslotLineup(
	lineup: SavedLineup,
	players: PlayerAttributes[],
	formation: FormationId,
): SavedLineup {
	const byId = new Map(players.map((p) => [p.playerId, p]));
	const eleven = lineup.starters.flatMap((id) => {
		const p = byId.get(id);
		return p ? [p] : [];
	});
	return {
		...lineup,
		formation,
		starters: bestElevenFor(eleven, formation).flatMap((s) =>
			s.player ? [s.player.playerId] : [],
		),
	};
}

/**
 * After a match with a formation change of the user: the human coach's formation becomes it, and
 * a saved lineup in another formation is re-slotted to it (same eleven, bench and style kept).
 */
export async function saveMatchFormation(
	tx: DbOrTx,
	gameId: number,
	clubId: number,
	formation: FormationId,
): Promise<void> {
	await tx
		.update(gameCoach)
		.set({ formation })
		.where(and(eq(gameCoach.gameId, gameId), eq(gameCoach.isHuman, true)));
	const [saved] = await tx
		.select({
			formation: gameLineup.formation,
			style: gameLineup.style,
			starters: gameLineup.starters,
			bench: gameLineup.bench,
		})
		.from(gameLineup)
		.where(eq(gameLineup.gameId, gameId));
	if (!saved || saved.formation === formation) return;
	const squad = (await loadGameSquads(tx, gameId, clubId)).get(clubId) ?? [];
	const next = reslotLineup(saved, squad, formation);
	await tx
		.update(gameLineup)
		.set({
			formation: next.formation,
			starters: next.starters,
			updatedAt: sql`now()`,
		})
		.where(eq(gameLineup.gameId, gameId));
}
