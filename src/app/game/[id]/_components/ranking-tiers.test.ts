import { describe, expect, it } from "vitest";

import en from "../../../../../messages/en.json";
import pl from "../../../../../messages/pl.json";
import { TIER_KEYS, tierLabelKey } from "./ranking-tiers";

/** The text of a tier's label in a language; undefined without a key or a message. */
function label(messages: typeof pl, tier: number | string, several: boolean) {
	const [group, key] = (tierLabelKey(tier, several) ?? "").split(".");
	const names = messages.ranking as unknown as Record<
		string,
		Record<string, string>
	>;
	return names[group ?? ""]?.[key ?? ""];
}

describe("tierLabelKey", () => {
	it("names the leagues in a career of one country", () => {
		expect([1, 2, 3, 4, 5, 0].map((n) => label(pl, n, false))).toEqual([
			"Premier League",
			"Championship",
			"League One",
			"League Two",
			"Pula",
			"Bez klubu",
		]);
	});

	it("names neutral levels in a career of several countries", () => {
		expect([1, 2, 3, 4, 5, 0].map((n) => label(pl, n, true))).toEqual([
			"Poziom 1",
			"Poziom 2",
			"Poziom 3",
			"Poziom 4",
			"Pula",
			"Bez klubu",
		]);
		expect([1, 2, 3, 4, 5, 0].map((n) => label(en, n, true))).toEqual([
			"Tier 1",
			"Tier 2",
			"Tier 3",
			"Tier 4",
			"Pool",
			"No club",
		]);
	});

	it("never gives an English league name in a career of several countries", () => {
		for (const messages of [pl, en]) {
			const leagues = Object.values(messages.career.league);
			for (const tier of TIER_KEYS) {
				expect(leagues).not.toContain(label(messages, tier, true));
			}
		}
	});

	it("is null outside the tiers", () => {
		expect(tierLabelKey(6, true)).toBeNull();
		expect(tierLabelKey("", false)).toBeNull();
	});
});
