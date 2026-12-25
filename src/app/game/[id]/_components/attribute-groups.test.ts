import { describe, expect, it } from "vitest";
import { ATTRIBUTE_GROUPS, lowerIsBetter } from "./attribute-groups";

describe("lowerIsBetter", () => {
	it("is true for injury proneness only", () => {
		const lower = ATTRIBUTE_GROUPS.flatMap((g) => [...g.attributes]).filter(
			lowerIsBetter,
		);
		expect(lower).toEqual(["injuryProneness"]);
	});
});
