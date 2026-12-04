// What the match screen shows of a shootout: the server sends all its kicks with the last minute
// of the match (120, or 90 for a knockout without extra time), the screen reveals them one by one.
// Pure module.

import type { MatchViewEvent, MatchViewKick } from "~/server/game/match-flow";

export type ShootoutReveal = {
	/** Kicks of the shootout; 0 = none. */
	total: number;
	/** Kicks shown so far (0..total). */
	shown: number;
	/** Nothing left to reveal (also without a shootout). */
	done: boolean;
	/** Shootout score after the shown kicks. */
	score: { home: number; away: number };
};

/** The shootout after `revealed` kicks (clamped to the number of kicks). */
export function shootoutReveal(
	kicks: Pick<MatchViewKick, "side" | "scored">[],
	revealed: number,
): ShootoutReveal {
	const total = kicks.length;
	const shown = Math.max(0, Math.min(total, revealed));
	const score = { home: 0, away: 0 };
	for (const k of kicks.slice(0, shown)) {
		if (k.scored) score[k.side]++;
	}
	return { total, shown, done: shown === total, score };
}

/**
 * The feed (newest first) without what is not revealed yet: only the first `revealed` penalty
 * kicks, and the end of the shootout only after the last one.
 */
export function revealedEvents<E extends Pick<MatchViewEvent, "kind">>(
	events: E[],
	revealed: number,
): E[] {
	const total = events.filter((e) => e.kind === "penalty").length;
	// Newest first: the first penalty event met is the last kick.
	let kick = total;
	return events.filter((e) => {
		if (e.kind === "penalty") return --kick < revealed;
		if (e.kind === "shootoutEnd") return revealed >= total;
		return true;
	});
}
