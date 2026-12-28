import { describe, expect, it } from "vitest";

import {
	type CupGroup,
	cupOfCountry,
	cupOfTab,
	foreignCountryOf,
	OTHER_TAB,
	tabOfCup,
} from "./cup-choice";

const england: CupGroup = {
	country: "England",
	cup: "45",
	tabs: [{ id: "528" }, { id: "48" }, { id: "45" }],
};
const spain: CupGroup = {
	country: "Spain",
	cup: "556",
	tabs: [{ id: "143" }, { id: "556" }],
};

describe("cup-choice (screen-pack-2 p3)", () => {
	it("a cup of the user's country is a tab of its own", () => {
		expect(tabOfCup([england, spain], "45")).toBe("45");
		expect(foreignCountryOf([england, spain], "45")).toBeNull();
		expect(tabOfCup([spain, england], "143")).toBe("143");
	});

	it("a cup of another country (`?cup=`) is under Other, with its country", () => {
		expect(tabOfCup([england, spain], "143")).toBe(OTHER_TAB);
		expect(foreignCountryOf([england, spain], "143")).toBe("Spain");
		expect(tabOfCup([spain, england], "45")).toBe(OTHER_TAB);
		expect(foreignCountryOf([spain, england], "45")).toBe("England");
	});

	it("Other opens the cup of the first other country, later the last foreign cup seen", () => {
		const groups = [england, spain];
		expect(cupOfTab(groups, OTHER_TAB, null)).toBe("556");
		// Back to the user's country in one click, then Other again.
		expect(cupOfTab(groups, "48", "143")).toBe("48");
		expect(cupOfTab(groups, OTHER_TAB, "143")).toBe("143");
	});

	it("a country opens its cup, the country already shown keeps the cup", () => {
		const groups = [england, spain];
		expect(cupOfCountry(groups, "Spain", "45")).toBe("556");
		expect(cupOfCountry(groups, "Spain", "143")).toBe("143");
	});
});
