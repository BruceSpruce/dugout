import { afterEach, describe, expect, it, vi } from "vitest";

import {
	EXIT_TICK_TIMEOUT_MS,
	isStaleMatchView,
	leaveMatch,
	waitUntilIdle,
} from "./leave";

afterEach(() => {
	vi.useRealTimers();
});

describe("isStaleMatchView", () => {
	it("is stale when no match is live but a view is cached", () => {
		expect(isStaleMatchView(false, { minute: 40 })).toBe(true);
	});

	it("is not stale when the cache holds null", () => {
		expect(isStaleMatchView(false, null)).toBe(false);
	});

	it("is not stale when nothing is cached", () => {
		expect(isStaleMatchView(false, undefined)).toBe(false);
	});

	it("is not stale while a match is live", () => {
		expect(isStaleMatchView(true, { minute: 40 })).toBe(false);
	});
});

describe("waitUntilIdle", () => {
	it("returns true at once when idle, without sleeping", async () => {
		const sleep = vi.fn(async () => {});
		expect(await waitUntilIdle(() => false, { timeoutMs: 1000, sleep })).toBe(
			true,
		);
		expect(sleep).not.toHaveBeenCalled();
	});

	it("returns true when the tick ends after 200 ms", async () => {
		vi.useFakeTimers();
		let busy = true;
		setTimeout(() => {
			busy = false;
		}, 200);
		let done: boolean | null = null;
		const p = waitUntilIdle(() => busy, { timeoutMs: 1000 }).then((r) => {
			done = r;
		});
		await vi.advanceTimersByTimeAsync(150);
		expect(done).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		await p;
		expect(done).toBe(true);
	});

	it("returns false exactly after the limit when the tick never ends", async () => {
		vi.useFakeTimers();
		let done: boolean | null = null;
		const p = waitUntilIdle(() => true, {
			timeoutMs: EXIT_TICK_TIMEOUT_MS,
		}).then((r) => {
			done = r;
		});
		await vi.advanceTimersByTimeAsync(EXIT_TICK_TIMEOUT_MS - 1);
		expect(done).toBeNull();
		await vi.advanceTimersByTimeAsync(1);
		await p;
		expect(done).toBe(false);
	});
});

describe("leaveMatch", () => {
	const recorder = (idle = true, sendError?: Error) => {
		const calls: string[] = [];
		return {
			calls,
			steps: {
				waitIdle: async () => {
					calls.push("wait");
					return idle;
				},
				send: async () => {
					calls.push("send");
					if (sendError) throw sendError;
				},
				resetRound: async () => {
					calls.push("reset");
				},
				navigate: () => {
					calls.push("navigate");
				},
			},
		};
	};

	it("waits, sends, resets and navigates in that order", async () => {
		const { calls, steps } = recorder();
		expect(await leaveMatch(steps)).toBe("left");
		expect(calls).toEqual(["wait", "send", "reset", "navigate"]);
	});

	it("without waitIdle (finish) sends at once", async () => {
		const { calls, steps } = recorder();
		const { waitIdle: _, ...rest } = steps;
		expect(await leaveMatch(rest)).toBe("left");
		expect(calls).toEqual(["send", "reset", "navigate"]);
	});

	it("gives up on a tick timeout without sending or navigating", async () => {
		const { calls, steps } = recorder(false);
		expect(await leaveMatch(steps)).toBe("tickTimeout");
		expect(calls).toEqual(["wait"]);
	});

	it("an error of send propagates without reset or navigation", async () => {
		const { calls, steps } = recorder(true, new Error("exit failed"));
		await expect(leaveMatch(steps)).rejects.toThrow("exit failed");
		expect(calls).toEqual(["wait", "send"]);
	});
});
