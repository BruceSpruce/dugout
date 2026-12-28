// Coach careers across clubs for the dashboards and the round screen (S-17): the spells of a
// coach or of a club (game_coach_spell) and the coach windows of the career
// (game_coach_move). Pure assembly functions on rows in memory and thin loaders at the end.

import { type SQL, sql } from "drizzle-orm";

import { type CareerCountry, findCareerLeague } from "~/engine/career-leagues";
import { isSummerPosition } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";

export type SpellEnd = "sacked" | "poached";

/** A spell as the table stores it, with the club and the coach it joins. */
export type SpellRow = {
	coachId: number;
	/** Empty = unnamed coach (the UI shows a placeholder). */
	coachName: string;
	clubId: number;
	clubName: string;
	fromSeason: number;
	fromPosition: number;
	/** Null while the spell is open. */
	toSeason: number | null;
	toPosition: number | null;
	endReason: SpellEnd | null;
};

/** A spell of one coach (coach dashboard). */
export type CoachSpell = {
	clubId: number;
	name: string;
	fromSeason: number;
	/** Null while he still holds the club. */
	toSeason: number | null;
	endReason: SpellEnd | null;
};

/** A spell at one club (club dashboard). */
export type ClubCoach = {
	coachId: number;
	name: string;
	fromSeason: number;
	toSeason: number | null;
	endReason: SpellEnd | null;
};

const byStart = (
	a: { fromSeason: number; fromPosition: number },
	b: { fromSeason: number; fromPosition: number },
): number => a.fromSeason - b.fromSeason || a.fromPosition - b.fromPosition;

/**
 * Last season of a spell as shown: a spell closed by the summer window of a season
 * (isSummerPosition) ended with the previous season, since no match of the new one was played.
 */
function lastSeasonOf(r: SpellRow): number | null {
	if (r.toSeason === null) return null;
	return r.toPosition !== null && isSummerPosition(r.toPosition)
		? r.toSeason - 1
		: r.toSeason;
}

/** The spells of a coach in chronological order (pure). */
export function coachSpells(rows: SpellRow[]): CoachSpell[] {
	return [...rows].sort(byStart).map((r) => ({
		clubId: r.clubId,
		name: r.clubName,
		fromSeason: r.fromSeason,
		toSeason: lastSeasonOf(r),
		endReason: r.endReason,
	}));
}

/** The coaches of a club in chronological order, the current one last (pure). */
export function clubCoaches(rows: SpellRow[]): ClubCoach[] {
	return [...rows].sort(byStart).map((r) => ({
		coachId: r.coachId,
		name: r.coachName,
		fromSeason: r.fromSeason,
		toSeason: lastSeasonOf(r),
		endReason: r.endReason,
	}));
}

export type MoveKind = "sacked" | "hired";
export type MoveReason = "losses" | "relegation" | "cupUpset" | "random";
export type MoveSource = "unemployed" | "poached" | "new";

/** A logged move of a window with the names it joins. */
export type MoveRow = {
	seasonNo: number;
	window: "summer" | "winter";
	seq: number;
	/** CALENDAR position from which the move holds. */
	position: number;
	coachId: number;
	coachName: string;
	clubId: number;
	clubName: string;
	/** Country of the club's league in that season; null when unknown. */
	clubCountry: CareerCountry | null;
	kind: MoveKind;
	reason: MoveReason | null;
	source: MoveSource | null;
	fromClubId: number | null;
	fromClubName: string | null;
	fromClubCountry: CareerCountry | null;
};

export type CoachWindowMove = {
	kind: MoveKind;
	coachId: number;
	coachName: string;
	clubId: number;
	clubName: string;
	/** Country of the club's league in that season; null when unknown. */
	clubCountry: CareerCountry | null;
	reason: MoveReason | null;
	source: MoveSource | null;
	fromClubId: number | null;
	fromClubName: string | null;
	fromClubCountry: CareerCountry | null;
};

export type CoachWindowView = {
	seasonNo: number;
	window: "summer" | "winter";
	moves: CoachWindowMove[];
};

/**
 * All windows of a career grouped by (season, window), newest first: season descending, winter
 * before summer within a season; the moves of a window in `seq` order (pure).
 */
export function groupCoachWindows(rows: MoveRow[]): CoachWindowView[] {
	const groups = new Map<string, MoveRow[]>();
	for (const r of rows) {
		const key = `${r.seasonNo}:${r.window}`;
		const list = groups.get(key);
		if (list) list.push(r);
		else groups.set(key, [r]);
	}
	return [...groups.values()]
		.map((list) => {
			const sorted = [...list].sort((a, b) => a.seq - b.seq);
			return {
				seasonNo: sorted[0]?.seasonNo ?? 0,
				window: sorted[0]?.window ?? "summer",
				moves: sorted.map(
					(m): CoachWindowMove => ({
						kind: m.kind,
						coachId: m.coachId,
						coachName: m.coachName,
						clubId: m.clubId,
						clubName: m.clubName,
						clubCountry: m.clubCountry,
						reason: m.reason,
						source: m.source,
						fromClubId: m.fromClubId,
						fromClubName: m.fromClubName,
						fromClubCountry: m.fromClubCountry,
					}),
				),
			};
		})
		.sort(
			(a, b) =>
				b.seasonNo - a.seasonNo ||
				(a.window === b.window ? 0 : a.window === "winter" ? -1 : 1),
		);
}

type SpellSql = {
	coach_id: number;
	coach_name: string;
	club_id: number;
	club_name: string;
	from_season: number;
	from_position: number;
	to_season: number | null;
	to_position: number | null;
	end_reason: SpellEnd | null;
};

const spellOf = (r: SpellSql): SpellRow => ({
	coachId: r.coach_id,
	coachName: r.coach_name,
	clubId: r.club_id,
	clubName: r.club_name,
	fromSeason: r.from_season,
	fromPosition: r.from_position,
	toSeason: r.to_season,
	toPosition: r.to_position,
	endReason: r.end_reason,
});

/** The spells of a coach (one query). */
export async function loadCoachSpells(
	db: Db,
	gameId: number,
	coachId: number,
): Promise<SpellRow[]> {
	const rows = await db.execute<SpellSql>(
		sql`select s.coach_id, h.name as coach_name, s.club_id, c.name as club_name, s.from_season,
				s.from_position, s.to_season, s.to_position, s.end_reason
			from dugout_game_coach_spell s
			join dugout_game_coach h on h.id = s.coach_id
			join dugout_club c on c.id = s.club_id
			where s.game_id = ${gameId} and s.coach_id = ${coachId}`,
	);
	return rows.map(spellOf);
}

/** The spells at a club (one query). */
export async function loadClubSpells(
	db: Db,
	gameId: number,
	clubId: number,
): Promise<SpellRow[]> {
	const rows = await db.execute<SpellSql>(
		sql`select s.coach_id, h.name as coach_name, s.club_id, c.name as club_name, s.from_season,
				s.from_position, s.to_season, s.to_position, s.end_reason
			from dugout_game_coach_spell s
			join dugout_game_coach h on h.id = s.coach_id
			join dugout_club c on c.id = s.club_id
			where s.game_id = ${gameId} and s.club_id = ${clubId}`,
	);
	return rows.map(spellOf);
}

/** The moves of the windows of one season, or of every season when `seasonNo` is null, with names (one query). */
export async function loadCoachMoves(
	db: Db,
	gameId: number,
	seasonNo: number | null,
): Promise<MoveRow[]> {
	const leagueOf = (clubId: SQL) =>
		sql`(select cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = m.game_id and gc.season_no = m.season_no and gc.stage = 'league'
				and exists (
					select 1 from dugout_fixture f
					where f.home_club_id = ${clubId}
						and f.competition_season_id = gc.competition_season_id)
			limit 1)`;
	const countryOf = (leagueApiId: number | null) =>
		findCareerLeague(leagueApiId ?? -1)?.country ?? null;
	const rows = await db.execute<{
		season_no: number;
		window: "summer" | "winter";
		seq: number;
		position: number;
		coach_id: number;
		coach_name: string;
		club_id: number;
		club_name: string;
		kind: MoveKind;
		reason: MoveReason | null;
		source: MoveSource | null;
		from_club_id: number | null;
		from_club_name: string | null;
		club_league: number | null;
		from_club_league: number | null;
	}>(
		sql`select m.season_no, m.window, m.seq, m.position, m.coach_id, h.name as coach_name,
				m.club_id, c.name as club_name, m.kind, m.reason, m.source, m.from_club_id,
				fc.name as from_club_name, ${leagueOf(sql`m.club_id`)} as club_league,
				${leagueOf(sql`m.from_club_id`)} as from_club_league
			from dugout_game_coach_move m
			join dugout_game_coach h on h.id = m.coach_id
			join dugout_club c on c.id = m.club_id
			left join dugout_club fc on fc.id = m.from_club_id
			where m.game_id = ${gameId}
				and (${seasonNo}::int is null or m.season_no = ${seasonNo})`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		window: r.window,
		seq: r.seq,
		position: r.position,
		coachId: r.coach_id,
		coachName: r.coach_name,
		clubId: r.club_id,
		clubName: r.club_name,
		clubCountry: countryOf(r.club_league),
		kind: r.kind,
		reason: r.reason,
		source: r.source,
		fromClubId: r.from_club_id,
		fromClubName: r.from_club_name,
		fromClubCountry: countryOf(r.from_club_league),
	}));
}

/** Every window of the career, newest first (one query). */
export async function loadCoachWindows(
	db: Db,
	gameId: number,
): Promise<CoachWindowView[]> {
	return groupCoachWindows(await loadCoachMoves(db, gameId, null));
}
