/**
 * Pure slot logic of the lineup editor: moving a player into a starter or bench spot and cleaning
 * a saved lineup of players who are no longer available (injured or suspended since it was saved).
 * An unavailable player is never moved into a spot: the server refuses him on the pitch and on the
 * bench alike (validateAvailability), so a swap that put him back would loop.
 */

export type Slots = { starters: (number | null)[]; bench: (number | null)[] };

/**
 * Puts `playerId` into the target spot; its previous occupant takes the player's old place when
 * available, otherwise he leaves the lineup. Null when the move is not allowed (a starter onto an
 * empty bench spot would leave his slot empty).
 */
export function placePlayer(
	slots: Slots,
	target: "starter" | "bench",
	index: number,
	playerId: number,
	isAvailable: (id: number) => boolean,
): Slots | null {
	const starters = [...slots.starters];
	const bench = [...slots.bench];
	const lists = { starter: starters, bench } as const;
	const previous = lists[target][index] ?? null;
	const fromStarter = starters.indexOf(playerId);
	const fromBench = bench.indexOf(playerId);
	if (fromStarter >= 0 && previous === null && target === "bench") return null;
	const moved = previous !== null && isAvailable(previous) ? previous : null;
	if (fromStarter >= 0) starters[fromStarter] = moved;
	if (fromBench >= 0) bench[fromBench] = moved;
	lists[target][index] = playerId;
	return { starters, bench };
}

/**
 * The saved lineup without unavailable players. An emptied starter slot takes an unused available
 * player of the proposal (same position first, `positionOf`), then an unused available bench
 * player; an emptied bench spot stays empty.
 */
export function cleanSaved(
	saved: Slots,
	proposal: { starters: number[]; bench: number[] },
	isAvailable: (id: number) => boolean,
	slotPosition: (index: number) => string | undefined,
	positionOf: (id: number) => string | undefined,
): Slots {
	const starters = saved.starters.map((id) =>
		id !== null && isAvailable(id) ? id : null,
	);
	const bench = saved.bench.map((id) =>
		id !== null && isAvailable(id) ? id : null,
	);
	if (starters.every((id) => id !== null)) return { starters, bench };
	const used = () =>
		new Set([...starters, ...bench].filter((x): x is number => x !== null));
	const candidates = [...proposal.starters, ...proposal.bench].filter(
		isAvailable,
	);
	for (const [i, id] of starters.entries()) {
		if (id !== null) continue;
		const taken = used();
		const free = candidates.filter((c) => !taken.has(c));
		const fill =
			free.find((c) => positionOf(c) === slotPosition(i)) ?? free[0] ?? null;
		if (fill !== null) {
			starters[i] = fill;
			continue;
		}
		const benchIndex = bench.findIndex(
			(b) => b !== null && positionOf(b) === slotPosition(i),
		);
		const from =
			benchIndex >= 0 ? benchIndex : bench.findIndex((b) => b !== null);
		if (from >= 0) {
			starters[i] = bench[from] ?? null;
			bench[from] = null;
		}
	}
	return { starters, bench };
}
