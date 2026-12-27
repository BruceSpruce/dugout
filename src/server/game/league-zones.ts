import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
} from "~/engine/season-transition";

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

/**
 * Promotion and relegation zones of a career world league, from the rules the game plays: the places
 * alone. The best sixth places of the Spanish pool are compared across its groups, so no place of one
 * table stands for them.
 */
function careerZones(leagueApiId: CareerLeagueId): Range[] {
	const { promoted, playoff, relegated, playout } = CAREER_RULES[leagueApiId];
	const size = CAREER_LEAGUE_SIZES[leagueApiId];
	const ranges: Range[] = [];
	if (promoted > 0) ranges.push([1, promoted, "promotion"]);
	if (playoff) ranges.push([...playoff, "promotionPlayoff"]);
	if (playout) ranges.push([...playout, "relegationPlayoff"]);
	if (relegated > 0) ranges.push([size - relegated + 1, size, "relegation"]);
	return ranges;
}

const ZONES: Record<number, Range[]> = {
	// Every league of the career world
	...Object.fromEntries(
		Object.keys(CAREER_RULES).map((key): [string, Range[]] => [
			key,
			careerZones(Number(key) as CareerLeagueId),
		]),
	),
	// Premier League: European places on top of the career rules
	39: [[1, 5, "ucl"], [6, 6, "uel"], [7, 7, "uecl"], ...careerZones(39)],
	// La Liga: European places on top of the career rules
	140: [[1, 5, "ucl"], [6, 7, "uel"], [8, 8, "uecl"], ...careerZones(140)],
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
