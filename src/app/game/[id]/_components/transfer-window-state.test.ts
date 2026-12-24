import { describe, expect, it } from "vitest";

import { startGate } from "./transfer-window-state";

describe("startGate", () => {
	it("starts as usual outside a window", () => {
		expect(startGate(null)).toBe("free");
	});

	it("asks before a start that closes a window the user can trade in", () => {
		expect(startGate({ block: null, requestsLeft: 0 })).toBe("ask");
	});

	it("holds the start while players wait for a decision", () => {
		expect(
			startGate({ block: "transferRequestsPending", requestsLeft: 2 }),
		).toBe("requests");
	});

	it("does not ask when the user cannot trade anyway", () => {
		expect(startGate({ block: "offersPending", requestsLeft: 0 })).toBe("free");
		expect(startGate({ block: "matchInProgress", requestsLeft: 0 })).toBe(
			"free",
		);
	});
});
