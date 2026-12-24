// What an open transfer window does to the start of a match or a stage. Plain module (no
// "use client"), so it is tested without React.

import type { OpenWindowView } from "~/server/game/user-transfers";

/** Start as usual, ask first (the window closes with it), or settle the requests to leave first. */
export type StartGate = "free" | "ask" | "requests";

export function startGate(
	open: Pick<OpenWindowView, "block" | "requestsLeft"> | null,
): StartGate {
	if (open === null) return "free";
	if (open.requestsLeft > 0) return "requests";
	// Any other block (job offers, a live match) has its own refusal and nothing to trade.
	return open.block === null ? "ask" : "free";
}
