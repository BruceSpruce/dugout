// The human's club in the career when it is not simply his current club: the club of his last
// spell (an unemployed human), the league the round screen shows, and his club of each season
// (history, season summary, development). Pure functions, no DB.

import type { CareerCountry } from "~/engine/career-leagues";
import { START_COUNTRY } from "./world";

/** A spell of the human at a club (dugout_game_coach_spell). */
export type SpellRow = {
	clubId: number;
	fromSeason: number;
	fromPosition: number;
	/** Null while the spell is open. */
	toSeason: number | null;
	toPosition: number | null;
};

/**
 * The club of the human's most recent spell: an open spell first, else the one that ended last
 * (to_season, to_position), a tie by the later start; null without spells.
 */
export function lastSpellClubId(spells: SpellRow[]): number | null {
	const open = spells.find((s) => s.toSeason === null);
	if (open) return open.clubId;
	const [last] = [...spells].sort(
		(a, b) =>
			(b.toSeason ?? 0) - (a.toSeason ?? 0) ||
			(b.toPosition ?? 0) - (a.toPosition ?? 0) ||
			b.fromSeason - a.fromSeason ||
			b.fromPosition - a.fromPosition,
	);
	return last?.clubId ?? null;
}

/** A competition of the game's current season with whether its fixtures include the club looked at. */
export type CareerLeagueRow = {
	stage: "league" | "playoff" | "cup";
	tier: number;
	competitionSeasonId: number;
	/** Country of the league; undefined for a cup. */
	country: CareerCountry | undefined;
	/** The fixtures include the human's club (employed) or the club of his last spell (unemployed). */
	hasClub: boolean;
};

/**
 * The league the career shows: the league (stage `league`) whose fixtures include the club; for an
 * unemployed human without such a league the top league of START_COUNTRY (lowest tier, then
 * competition season id). Undefined when an employed human's club is in no league or the season has no league.
 */
export function viewedLeague<T extends CareerLeagueRow>(
	rows: T[],
	employed: boolean,
): T | undefined {
	const leagues = rows
		.filter((r) => r.stage === "league")
		.sort(
			(a, b) =>
				a.tier - b.tier || a.competitionSeasonId - b.competitionSeasonId,
		);
	const own = leagues.find((r) => r.hasClub);
	if (own || employed) return own;
	return leagues.find((r) => r.country === START_COUNTRY) ?? leagues[0];
}

/** A season row of the human (dugout_game_coach_season): his club in that season. */
export type HumanSeasonRow = {
	seasonNo: number;
	clubId: number;
	/** Position at which he left the club in the season; null = held to the end (or still). */
	leftPosition: number | null;
};

/**
 * The human's club per season: the row he holds (left_position null), else the row he left
 * last (highest left_position). A season without rows (a career from before the board goals)
 * gets `currentClubId`, unless that is null (then the season has no club).
 */
export function humanClubBySeason(
	rows: HumanSeasonRow[],
	seasons: number[],
	currentClubId: number | null,
): Map<number, number> {
	const out = new Map<number, number>();
	for (const seasonNo of seasons) {
		const ofSeason = rows.filter((r) => r.seasonNo === seasonNo);
		const held = ofSeason
			.filter((r) => r.leftPosition === null)
			.sort((a, b) => a.clubId - b.clubId)[0];
		const left = ofSeason
			.filter((r) => r.leftPosition !== null)
			.sort(
				(a, b) =>
					(b.leftPosition ?? 0) - (a.leftPosition ?? 0) || a.clubId - b.clubId,
			)[0];
		const clubId = held?.clubId ?? left?.clubId ?? currentClubId;
		if (clubId !== null) out.set(seasonNo, clubId);
	}
	return out;
}
