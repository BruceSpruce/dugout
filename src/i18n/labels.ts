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

/** The message key of a league id; null for a league outside the career world. */
export function leagueKeyOf(leagueApiId: number | string): LeagueKey | null {
	const id = String(leagueApiId).trim();
	return (LEAGUE_KEYS as readonly string[]).includes(id)
		? (id as LeagueKey)
		: null;
}
