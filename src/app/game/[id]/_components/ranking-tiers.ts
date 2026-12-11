/** Tiers of the career world in the order of the ranking tabs. */
// "0" = coaches without a club.
export const TIER_KEYS = ["1", "2", "3", "4", "5", "0"] as const;
export type TierKey = (typeof TIER_KEYS)[number];

/** The message key of a tier (`ranking.tier.<key>`); null for anything else. */
export function tierKeyOf(tier: number | string): TierKey | null {
	return TIER_KEYS.find((k) => k === String(tier)) ?? null;
}
