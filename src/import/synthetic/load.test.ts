import { describe, expect, it } from "vitest";

import { squadTargets } from "./load";

describe("squadTargets", () => {
	it("picks clubs without real squad members (empty or fully generated)", () => {
		expect(
			squadTargets([
				{ clubId: 1, squadSize: 0, realMembers: 0 },
				{ clubId: 2, squadSize: 54, realMembers: 54 },
				{ clubId: 3, squadSize: 7, realMembers: 7 },
				{ clubId: 4, squadSize: 25, realMembers: 0 },
				{ clubId: 5, squadSize: 26, realMembers: 1 },
			]),
		).toEqual([1, 4]);
	});

	it("returns nothing for an empty league", () => {
		expect(squadTargets([])).toEqual([]);
	});
});
