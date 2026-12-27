/** Tiers of the career world in the order of the ranking tabs. */
// "0" = coaches without a club.
export const TIER_KEYS = ["1", "2", "3", "4", "5", "0"] as const;
export type TierKey = (typeof TIER_KEYS)[number];

/** The message key of a tier (`ranking.tier.<key>`); null for anything else. */
export function tierKeyOf(tier: number | string): TierKey | null {
	return TIER_KEYS.find((k) => k === String(tier)) ?? null;
}

/**
 * The `ranking.*` message key of a tier's name: the league of the tier while the career has one
 * country, a neutral level ("Tier 1") when several countries share the tiers; null for anything
 * else. The pool and "no club" read the same in both.
 */
export function tierLabelKey(tier: number | string, severalCountries: boolean) {
	const key = tierKeyOf(tier);
	if (key === null) return null;
	if (!severalCountries || key === "5" || key === "0") {
		return `tier.${key}` as const;
	}
	return `level.${key}` as const;
}
