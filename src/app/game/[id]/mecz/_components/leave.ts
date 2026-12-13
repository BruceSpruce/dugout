// Leaving the match screen (finish of the round, exit): wait for a running tick with a limit, send
// the request, reset the round screen, navigate. Pure (no React, no cache): the screen keeps
// showing the match until the dashboard is there; the cached match view is cleared on unmount.

/** How long an exit waits for a running tick before it gives up (the user tries again). */
export const EXIT_TICK_TIMEOUT_MS = 15_000;

const realSleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits until `busy()` is false: `true` then, `false` once `timeoutMs` has passed. */
export async function waitUntilIdle(
	busy: () => boolean,
	opts: {
		timeoutMs: number;
		pollMs?: number;
		sleep?: (ms: number) => Promise<void>;
	},
): Promise<boolean> {
	const pollMs = opts.pollMs ?? 50;
	const sleep = opts.sleep ?? realSleep;
	let waited = 0;
	while (busy()) {
		if (waited >= opts.timeoutMs) return false;
		const step = Math.min(pollMs, opts.timeoutMs - waited);
		await sleep(step);
		waited += step;
	}
	return true;
}

/**
 * The cached match view is stale against the server: the round screen says no match is live, yet a
 * view is still cached (e.g. an abandoned match the AI finished through settle).
 */
export function isStaleMatchView(live: boolean, cached: unknown): boolean {
	return !live && cached !== null && cached !== undefined;
}

/**
 * The steps of leaving in order: wait for idle (exit only), send, reset the round screen,
 * navigate. `tickTimeout` without sending when the wait gives up; an error of `send` propagates
 * before the reset and the navigation.
 */
export async function leaveMatch(steps: {
	waitIdle?: () => Promise<boolean>;
	send: () => Promise<unknown>;
	resetRound: () => Promise<unknown>;
	navigate: () => void;
}): Promise<"left" | "tickTimeout"> {
	if (steps.waitIdle && !(await steps.waitIdle())) return "tickTimeout";
	await steps.send();
	await steps.resetRound();
	steps.navigate();
	return "left";
}
