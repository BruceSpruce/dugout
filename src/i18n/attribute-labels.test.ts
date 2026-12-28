import { describe, expect, it } from "vitest";

import { ATTRIBUTE_IDS } from "~/engine/attributes";
import en from "../../messages/en.json";
import pl from "../../messages/pl.json";

const GROUP_IDS = [
	"attack",
	"creativity",
	"defense",
	"goalkeeping",
	"physical",
] as const;

describe.each([
	["pl", pl],
	["en", en],
] as const)("attribute labels in %s", (_locale, messages) => {
	const attributes: Record<string, unknown> = messages.attributes;
	const groups = messages.attributes.group as Record<string, unknown>;

	it.each(ATTRIBUTE_IDS)("has a label for %s", (id) => {
		expect(typeof attributes[id]).toBe("string");
		expect(attributes[id]).not.toBe("");
	});

	it.each(ATTRIBUTE_IDS)(
		"has a full label for %s, not its column one",
		(id) => {
			const short: Record<string, unknown> = messages.club.squad.short;
			expect(typeof short[id]).toBe("string");
			expect(attributes[id]).not.toBe(short[id]);
		},
	);

	it.each(GROUP_IDS)("has a label for group %s", (id) => {
		expect(typeof groups[id]).toBe("string");
		expect(groups[id]).not.toBe("");
	});
});
