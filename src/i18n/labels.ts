// Id lists behind the translated labels (`labels.*` in messages): the text lives in messages,
// only the ids and their order live here. Pure module, no Next.js imports.

import type { Position } from "~/engine/attributes";
import type { Style } from "~/engine/tactics";
import { type CupId, FA_CUP_ID, LEAGUE_CUP_ID } from "~/engine/world-calendar";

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

/** Message keys of the cups (`career.league.<id>`, the cup's competition id): League Cup, FA Cup. */
export const CUP_KEYS = ["48", "45"] as const;
export type CupKey = (typeof CUP_KEYS)[number];

/** The `career.league` key of a cup's name. */
export function cupKeyOf(cup: CupId): CupKey {
	return cup === FA_CUP_ID ? "45" : "48";
}

/** The `career.league` key of a cup id; null for anything that is not a cup. */
export function cupKeyOfLeague(
	leagueApiId: number | string | null | undefined,
): CupKey | null {
	if (leagueApiId === null || leagueApiId === undefined) return null;
	const id = String(leagueApiId).trim();
	return (CUP_KEYS as readonly string[]).includes(id) ? (id as CupKey) : null;
}

/** The message key of a league id; null for a league outside the career world. */
export function leagueKeyOf(leagueApiId: number | string): LeagueKey | null {
	const id = String(leagueApiId).trim();
	return (LEAGUE_KEYS as readonly string[]).includes(id)
		? (id as LeagueKey)
		: null;
}

const LEAGUE_SHORT_KEYS = ["39", "40", "41", "42", "900001", "900002"] as const;

/** The `career.leagueShort` key of a league id (four tiers and the two pool groups); null for a cup or none. */
export function leagueShortKeyOf(
	leagueApiId: number | string | null | undefined,
): (typeof LEAGUE_SHORT_KEYS)[number] | null {
	if (leagueApiId === null || leagueApiId === undefined) return null;
	const id = String(leagueApiId).trim();
	return (LEAGUE_SHORT_KEYS as readonly string[]).includes(id)
		? (id as (typeof LEAGUE_SHORT_KEYS)[number])
		: null;
}

const CUP_ROUND_KEYS = {
	[LEAGUE_CUP_ID]: [
		"rounds.48.1",
		"rounds.48.2",
		"rounds.48.3",
		"rounds.48.4",
		"rounds.48.5",
		"rounds.48.6",
		"rounds.48.7",
	],
	[FA_CUP_ID]: [
		"rounds.45.1",
		"rounds.45.2",
		"rounds.45.3",
		"rounds.45.4",
		"rounds.45.5",
		"rounds.45.6",
		"rounds.45.7",
		"rounds.45.8",
		"rounds.45.9",
	],
} as const;
export type CupRoundKey = (typeof CUP_ROUND_KEYS)[CupId][number];

/**
 * The `round.cup` message key of a cup round's name: League Cup 1st round ... final (1–7), FA Cup
 * qualifying round, rounds 1–5, quarter-final, semi-final, final (1–9). Out-of-range rounds clamp.
 */
export function cupRoundKey(cup: CupId, round: number): CupRoundKey {
	const keys: readonly CupRoundKey[] = CUP_ROUND_KEYS[cup];
	return keys[Math.min(Math.max(round, 1), keys.length) - 1] ?? "rounds.48.1";
}

/** The `round.cup` key of a cup's final (the last round). */
export function cupFinalKey(cup: CupId): CupRoundKey {
	return cupRoundKey(cup, CUP_ROUND_KEYS[cup].length);
}
