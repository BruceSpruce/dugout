import { describe, expect, it } from "vitest";

import { DEFAULT_TACTIC } from "~/engine/tactics";
import { coachTactic } from "./coaches";

describe("coachTactic", () => {
	it("keeps a known formation in balanced style", () => {
		expect(coachTactic("4-3-3")).toEqual({
			formation: "4-3-3",
			style: "balanced",
		});
	});

	it("falls back to DEFAULT_TACTIC for an unknown formation", () => {
		expect(coachTactic("4-1-4-1")).toEqual(DEFAULT_TACTIC);
		expect(coachTactic("toString")).toEqual(DEFAULT_TACTIC);
	});
});
