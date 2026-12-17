// Id lists behind the translated labels (`labels.*` in messages): the text lives in messages,
// only the ids and their order live here. Pure module, no Next.js imports.

import type { Position } from "~/engine/attributes";
import type { Style } from "~/engine/tactics";

/** Play styles in the order the style pickers show them. */
export const STYLE_IDS: readonly Style[] = [
	"attacking",
	"balanced",
	"defensive",
];

export const isStyle = (x: string): x is Style =>
	(STYLE_IDS as readonly string[]).includes(x);

/** Position groups in squad order: goalkeepers first. */
export const POSITION_IDS: readonly Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];

/** leagueApiIds of the career world: `career.league.<id>` and `round.leagueTab.<id>` names. */
export const LEAGUE_KEYS = [
	"39",
	"40",
	"41",
	"42",
	"900001",
	"900002",
] as const;
export type LeagueKey = (typeof LEAGUE_KEYS)[number];

/** The League Cup's message key (`career.league.48`, CUP_LEAGUE_API_ID); not a league of the career world. */
export const CUP_LEAGUE_KEY = "48";

/** The message key of a league id; null for a league outside the career world. */
export function leagueKeyOf(leagueApiId: number | string): LeagueKey | null {
	const id = String(leagueApiId).trim();
	return (LEAGUE_KEYS as readonly string[]).includes(id)
		? (id as LeagueKey)
		: null;
}

const LEAGUE_SHORT_KEYS = ["39", "40", "41", "42"] as const;

/** The `career.leagueShort` key of a league id; null outside the four tiers (pool, cup, none). */
export function leagueShortKeyOf(
	leagueApiId: number | string | null | undefined,
): (typeof LEAGUE_SHORT_KEYS)[number] | null {
	if (leagueApiId === null || leagueApiId === undefined) return null;
	const id = String(leagueApiId).trim();
	return (LEAGUE_SHORT_KEYS as readonly string[]).includes(id)
		? (id as (typeof LEAGUE_SHORT_KEYS)[number])
		: null;
}

const CUP_ROUND_KEYS = [
	"rounds.1",
	"rounds.2",
	"rounds.3",
	"rounds.4",
	"rounds.5",
	"rounds.6",
	"rounds.7",
] as const;

/** The `round.cup` message key of a League Cup round's name (1st round ... final). */
export function cupRoundKey(round: number): (typeof CUP_ROUND_KEYS)[number] {
	return (
		CUP_ROUND_KEYS[Math.min(Math.max(round, 1), CUP_ROUND_KEYS.length) - 1] ??
		"rounds.1"
	);
}
