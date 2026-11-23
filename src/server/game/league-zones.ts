import { POOL_GROUPS } from "~/import/world/england";

// Table zones per league (2024/25 rules, league position only: no places for domestic cups).

export type ZoneKind =
	| "ucl"
	| "uel"
	| "uecl"
	| "promotion"
	| "promotionPlayoff"
	| "relegationPlayoff"
	| "relegation";

/** Legend order. */
export const ZONE_KINDS: ZoneKind[] = [
	"promotion",
	"promotionPlayoff",
	"ucl",
	"uel",
	"uecl",
	"relegationPlayoff",
	"relegation",
];

type Range = [from: number, to: number, kind: ZoneKind];

const ZONES: Record<number, Range[]> = {
	// Premier League
	39: [
		[1, 5, "ucl"],
		[6, 6, "uel"],
		[7, 7, "uecl"],
		[18, 20, "relegation"],
	],
	// Championship
	40: [
		[1, 2, "promotion"],
		[3, 6, "promotionPlayoff"],
		[22, 24, "relegation"],
	],
	// League One
	41: [
		[1, 2, "promotion"],
		[3, 6, "promotionPlayoff"],
		[21, 24, "relegation"],
	],
	// League Two
	42: [
		[1, 3, "promotion"],
		[4, 7, "promotionPlayoff"],
		[23, 24, "relegation"],
	],
	// Non-league pool groups
	...Object.fromEntries(
		POOL_GROUPS.map((g): [number, Range[]] => [
			g.leagueApiId,
			[[1, 1, "promotion"]],
		]),
	),
	// La Liga
	140: [
		[1, 5, "ucl"],
		[6, 7, "uel"],
		[8, 8, "uecl"],
		[18, 20, "relegation"],
	],
	// Bundesliga
	78: [
		[1, 4, "ucl"],
		[5, 5, "uel"],
		[6, 6, "uecl"],
		[16, 16, "relegationPlayoff"],
		[17, 18, "relegation"],
	],
	// Serie A
	135: [
		[1, 4, "ucl"],
		[5, 5, "uel"],
		[6, 6, "uecl"],
		[18, 20, "relegation"],
	],
	// Ligue 1
	61: [
		[1, 4, "ucl"],
		[5, 5, "uel"],
		[6, 6, "uecl"],
		[16, 16, "relegationPlayoff"],
		[17, 18, "relegation"],
	],
	// Eredivisie
	88: [
		[1, 2, "ucl"],
		[3, 3, "uel"],
		[4, 4, "uecl"],
		[16, 16, "relegationPlayoff"],
		[17, 18, "relegation"],
	],
	// Primeira Liga
	94: [
		[1, 2, "ucl"],
		[3, 3, "uel"],
		[4, 4, "uecl"],
		[16, 16, "relegationPlayoff"],
		[17, 18, "relegation"],
	],
};

/** Zone of a table position; null outside every zone or for a league without a zone config. */
export function zoneOf(leagueApiId: number, position: number): ZoneKind | null {
	for (const [from, to, kind] of ZONES[leagueApiId] ?? []) {
		if (position >= from && position <= to) return kind;
	}
	return null;
}

/** Zone per position 1..size (index 0 = position 1). */
export function zonesFor(
	leagueApiId: number,
	size: number,
): (ZoneKind | null)[] {
	return Array.from({ length: size }, (_, i) => zoneOf(leagueApiId, i + 1));
}
