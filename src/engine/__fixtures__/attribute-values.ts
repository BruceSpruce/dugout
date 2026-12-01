// Test helper: the same value in all 18 attributes and the class.

import { ATTRIBUTE_IDS, type PlayerAttributeValues } from "../attributes";

export const flatValues = (v = 50): PlayerAttributeValues =>
	({
		...Object.fromEntries(ATTRIBUTE_IDS.map((id) => [id, v])),
		class: v,
	}) as PlayerAttributeValues;
