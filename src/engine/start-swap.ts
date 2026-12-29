// Pre-season swaps of a career started at a random club: which player of the user's squad
// leaves and which players of the same position from the tier above in his country can come.
// Pure module: no imports outside src/engine/ (runs from the CLI).

import type { Position } from "./attributes";
import { deriveSeed } from "./live-match";
import { createRng, hashString } from "./rng";

/** Swaps a random career start offers (older careers may hold up to 3 pending rows; only the first START_SWAPS count). */
export const START_SWAPS = 1;

/** Minutes of the source season a candidate needs (10 full matches): no fringe players. */
export const SWAP_MIN_MINUTES = 900;

/** Candidates offered per swap: more for a career that leaves the country to the draw too. */
export const START_SWAP_CANDIDATES = {
	randomCountry: 5,
	chosenCountry: 4,
} as const;

/** Key of the swap draw stream, apart from the other seeds derived from the game id. */
const SWAP_KEY = hashString("start-swap");

/** Seed of swap `swapNo` (1-based) of a game: the same on every retry. */
export const startSwapSeed = (gameId: number, swapNo: number): number =>
	deriveSeed(gameId, SWAP_KEY, swapNo);

export type StartSwapDraw = { leavingId: number; candidateIds: number[] };

/**
 * Draws the leaving player and up to `candidates` same-position candidates with at least
 * SWAP_MIN_MINUTES; independent of input order. The candidates come one by one, so a smaller number
 * gives the beginning of the same list.
 * `candidateIds` is empty when the pool has no player of his position; null only for an empty squad.
 */
export function drawStartSwapOpen(input: {
	seed: number;
	squad: { playerId: number; position: Position }[];
	pool: {
		playerId: number;
		clubId: number;
		position: Position;
		minutes: number;
	}[];
	excludedIds: Set<number>;
	/** Players who came in earlier swaps: they never leave. */
	stayingIds?: Set<number>;
	/** Players to offer; fewer when the pool has fewer of the position. */
	candidates: number;
}): StartSwapDraw | null {
	const squad = input.squad
		.filter((p) => !input.stayingIds?.has(p.playerId))
		.sort((a, b) => a.playerId - b.playerId);
	if (squad.length === 0) return null;
	const rng = createRng(input.seed);
	const leaving = squad[Math.floor(rng() * squad.length)];
	if (!leaving) return null;
	const pool = input.pool
		.filter(
			(p) =>
				p.position === leaving.position &&
				p.minutes >= SWAP_MIN_MINUTES &&
				!input.excludedIds.has(p.playerId),
		)
		.sort((a, b) => a.playerId - b.playerId);
	const candidateIds: number[] = [];
	while (candidateIds.length < input.candidates && pool.length > 0) {
		const [picked] = pool.splice(Math.floor(rng() * pool.length), 1);
		if (picked) candidateIds.push(picked.playerId);
	}
	return { leavingId: leaving.playerId, candidateIds };
}

/** As drawStartSwapOpen, but null also when no candidate exists. */
export function drawStartSwap(
	input: Parameters<typeof drawStartSwapOpen>[0],
): StartSwapDraw | null {
	const draw = drawStartSwapOpen(input);
	return draw && draw.candidateIds.length > 0 ? draw : null;
}
