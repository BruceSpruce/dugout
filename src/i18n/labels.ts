// Id lists behind the translated labels (`labels.*` in messages): the text lives in messages,
// only the ids and their order live here. Pure module, no Next.js imports.

import type { Position } from "~/engine/attributes";
import { CUP_RULES } from "~/engine/cups";
import type { Style } from "~/engine/tactics";
import {
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";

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

/**
 * leagueApiIds of the career world (every league of CAREER_LEAGUES): `career.league.<id>`,
 * `career.leagueShort.<id>` and `round.leagueTab.<id>` names.
 */
export const LEAGUE_KEYS = [
	"39",
	"40",
	"41",
	"42",
	"900001",
	"900002",
	"140",
	"141",
	"435",
	"436",
	"875",
	"876",
	"877",
	"878",
	"879",
	"900011",
	"900012",
	"900013",
	"900014",
	"900015",
	"135",
	"78",
	"61",
	"88",
	"94",
] as const;
export type LeagueKey = (typeof LEAGUE_KEYS)[number];

/**
 * Message keys of the cups (`career.league.<id>`, the cup's competition id): League Cup, FA Cup, Copa
 * del Rey, Community Shield, Supercopa de España.
 */
export const CUP_KEYS = ["48", "45", "143", "528", "556"] as const;
export type CupKey = (typeof CUP_KEYS)[number];

/** The `career.league` key of a cup's name. */
export function cupKeyOf(cup: CupId): CupKey {
	switch (cup) {
		case LEAGUE_CUP_ID:
			return "48";
		case FA_CUP_ID:
			return "45";
		case COPA_DEL_REY_ID:
			return "143";
		case COMMUNITY_SHIELD_ID:
			return "528";
		case SUPERCOPA_ID:
			return "556";
	}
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

/** The `career.leagueShort` key of a league id (every career league); null for a cup or none. */
export function leagueShortKeyOf(
	leagueApiId: number | string | null | undefined,
): LeagueKey | null {
	if (leagueApiId === null || leagueApiId === undefined) return null;
	return leagueKeyOf(leagueApiId);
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
	[COPA_DEL_REY_ID]: [
		"rounds.143.1",
		"rounds.143.2",
		"rounds.143.3",
		"rounds.143.4",
		"rounds.143.5",
		"rounds.143.6",
		"rounds.143.7",
		"rounds.143.8",
		"rounds.143.9",
	],
	[COMMUNITY_SHIELD_ID]: ["rounds.528.1"],
	[SUPERCOPA_ID]: ["rounds.556.1", "rounds.556.2"],
} as const;
export type CupRoundKey =
	| (typeof CUP_ROUND_KEYS)[CupId][number]
	| "rounds.143.semi";

/**
 * The `round.cup` message key of a cup round's name: League Cup 1st round ... final (1–7), FA Cup
 * qualifying round, rounds 1–5, quarter-final, semi-final, final (1–9), Copa del Rey preliminary
 * round ... both legs of the semi-final, final (1–9), Community Shield final (1), Supercopa
 * semi-final, final (1–2). Out-of-range rounds clamp.
 */
export function cupRoundKey(cup: CupId, round: number): CupRoundKey {
	const keys: readonly CupRoundKey[] = CUP_ROUND_KEYS[cup];
	return keys[Math.min(Math.max(round, 1), keys.length) - 1] ?? "rounds.48.1";
}

/**
 * The `round.cup` key of the stage of a tie: the round's name, for either leg of the Copa del Rey
 * semi-final the semi-final without the leg.
 */
export function cupStageKey(cup: CupId, round: number): CupRoundKey {
	return cup === COPA_DEL_REY_ID && CUP_RULES[cup].legOf(round) !== null
		? "rounds.143.semi"
		: cupRoundKey(cup, round);
}

/** The `round.cup` key of a cup's final (the last round). */
export function cupFinalKey(cup: CupId): CupRoundKey {
	return cupRoundKey(cup, CUP_ROUND_KEYS[cup].length);
}
