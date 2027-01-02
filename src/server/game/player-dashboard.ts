// Player dashboard model: pure functions on rows in memory (no DB), `assemblePlayerDashboard` that
// puts them together, and at the end the loader `loadPlayerDashboard` (thin SQL, a few queries).
// The definitions are those of context/changes/player-dashboard/plan.md.

import { readFile } from "node:fs/promises";
import path from "node:path";

import { sql } from "drizzle-orm";
import {
	ATTRIBUTE_IDS,
	type AttributeId,
	type Position,
} from "~/engine/attributes";
import { birthDateOrAssumed } from "~/engine/generations";
import { ageAt } from "~/engine/player-development";
import {
	beforeRound,
	freshState,
	type PlayerState,
} from "~/engine/player-state";
import type { CupId, PlayoffStage } from "~/engine/world-calendar";
import { nationalityCode } from "~/i18n/nationality";
import type { Db } from "~/import/api-football/load";
import { cupIdOf } from "./cup";
import {
	type Aggregate,
	aggregateOf,
	type ClubLeague,
	type LegScore,
	loadClubLeague,
	previousLegJoin,
} from "./dashboard-data";
import { seasonYearOf } from "./development";
import { type GenerationRow, loadGenerations } from "./generation-history";
import { prospectStars } from "./generations";
import { type UnavailableReason, unavailableReason } from "./lineup";
import { playerFromRow, type StoredAttributesRow } from "./player-attributes";
import { loadTransfers, type TransferRow } from "./transfer-history";
import { playoffStageIn } from "./transition";

export const LAST_MATCHES = 10;

const round1 = (x: number) => Math.round(x * 10) / 10;

/** An appearance of the player (game_player_match) with its fixture, the opponent and the club's side. */
export type PlayerMatchRow = {
	firstLeg?: LegScore;
	seasonNo: number;
	/** Position of the match in the season (CALENDAR). */
	step: number;
	fixtureId: number;
	clubId: number;
	clubName: string;
	stage: "league" | "playoff" | "cup";
	/** The cup of a cup match (competition_season.league_api_id); null outside the cups. */
	cup: CupId | null;
	/** The stage of a play-off match, by the country of its competition; null elsewhere. */
	playoffStage: PlayoffStage | null;
	/** fixture.round (league round, play-off round or the round of its cup). */
	round: number;
	home: boolean;
	opponentClubId: number;
	opponentName: string;
	/** Null when the game has no result row of the fixture. */
	result: {
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		homePens: number | null;
		awayPens: number | null;
	} | null;
	minutes: number;
	yellow: boolean;
	/** True for a red card (game_player_match.red is not null). */
	red: boolean;
	goals: number | null;
	assists: number | null;
	shots: number | null;
	shotsOn: number | null;
	keyPasses: number | null;
	passes: number | null;
	passesOk: number | null;
	tackles: number | null;
	saves: number | null;
	conceded: number | null;
	/** Tenths; null below 10 minutes and in old rows. */
	rating: number | null;
};

/** A row of game_player_development with the name of the club. */
export type PlayerDevelopmentRow = {
	seasonNo: number;
	clubId: number;
	clubName: string;
	age: number | null;
	avgRating: number | null;
	overallBefore: number;
	overallAfter: number;
};

/** The league a club of the player (now or in an appearance or development row) played in a season. */
export type SeasonLeagueRow = {
	seasonNo: number;
	clubId: number;
	leagueApiId: number;
	tier: number;
	competitionName: string;
};

/** Sum that skips nulls; null when there is nothing to sum (no rows, or all null). */
function sumOrNull(values: (number | null)[]): number | null {
	let sum = 0;
	let any = false;
	for (const v of values) {
		if (v === null) continue;
		sum += v;
		any = true;
	}
	return any ? sum : null;
}

/** Mean of the non-null ratings (tenths); null without one. */
function meanRating(matches: PlayerMatchRow[]): number | null {
	const rated = matches.flatMap((m) => (m.rating === null ? [] : [m.rating]));
	return rated.length === 0
		? null
		: rated.reduce((a, b) => a + b, 0) / rated.length;
}

export type SeasonStats = {
	apps: number;
	minutes: number;
	goals: number | null;
	assists: number | null;
	yellow: number;
	red: number;
	/** Mean of the non-null ratings in tenths. */
	avgRating: number | null;
	shots: number | null;
	shotsOn: number | null;
	keyPasses: number | null;
	/** sum(passes_ok) / sum(passes) in percent; null without passes. */
	passAccuracy: number | null;
	tackles: number | null;
	saves: number | null;
	conceded: number | null;
};

/** Numbers of one season of the game from the player's appearances (nulls skipped in sums). */
export function seasonStats(
	matches: PlayerMatchRow[],
	seasonNo: number,
): SeasonStats {
	const rows = matches.filter((m) => m.seasonNo === seasonNo);
	const passes = sumOrNull(rows.map((m) => m.passes));
	const passesOk = sumOrNull(rows.map((m) => m.passesOk));
	return {
		apps: rows.length,
		minutes: rows.reduce((a, m) => a + m.minutes, 0),
		goals: sumOrNull(rows.map((m) => m.goals)),
		assists: sumOrNull(rows.map((m) => m.assists)),
		yellow: rows.filter((m) => m.yellow).length,
		red: rows.filter((m) => m.red).length,
		avgRating: meanRating(rows),
		shots: sumOrNull(rows.map((m) => m.shots)),
		shotsOn: sumOrNull(rows.map((m) => m.shotsOn)),
		keyPasses: sumOrNull(rows.map((m) => m.keyPasses)),
		passAccuracy:
			passes !== null && passes > 0 && passesOk !== null
				? (passesOk / passes) * 100
				: null,
		tackles: sumOrNull(rows.map((m) => m.tackles)),
		saves: sumOrNull(rows.map((m) => m.saves)),
		conceded: sumOrNull(rows.map((m) => m.conceded)),
	};
}

export type LastMatch = {
	seasonNo: number;
	step: number;
	fixtureId: number;
	stage: "league" | "playoff" | "cup";
	/** The cup of a cup match; null outside the cups. */
	cup: CupId | null;
	/** The stage of a play-off match, by the country of its competition; null elsewhere. */
	playoffStage: PlayoffStage | null;
	round: number;
	/** The club he played for: not always his current one. */
	clubId: number;
	clubName: string;
	opponentClubId: number;
	opponentName: string;
	home: boolean;
	/** Score from the club's side; null without a result row. */
	result: {
		aggregate?: Aggregate;
		goalsFor: number;
		goalsAgainst: number;
		extraTime: boolean;
		/** Shootout score from the club's side; null without a shootout. */
		pens: { for: number; against: number } | null;
	} | null;
	minutes: number;
	goals: number | null;
	assists: number | null;
	yellow: boolean;
	red: boolean;
	/** Tenths; null = no rating. */
	rating: number | null;
};

/** The latest `limit` appearances: season descending, then step descending (fixture id as the last tie-break). */
export function lastMatches(
	matches: PlayerMatchRow[],
	limit = LAST_MATCHES,
): LastMatch[] {
	return [...matches]
		.sort(
			(a, b) =>
				b.seasonNo - a.seasonNo || b.step - a.step || b.fixtureId - a.fixtureId,
		)
		.slice(0, limit)
		.map((m) => {
			const r = m.result;
			const pensFor = r ? (m.home ? r.homePens : r.awayPens) : null;
			const pensAgainst = r ? (m.home ? r.awayPens : r.homePens) : null;
			return {
				seasonNo: m.seasonNo,
				step: m.step,
				fixtureId: m.fixtureId,
				stage: m.stage,
				cup: m.cup,
				playoffStage: m.playoffStage,
				round: m.round,
				clubId: m.clubId,
				clubName: m.clubName,
				opponentClubId: m.opponentClubId,
				opponentName: m.opponentName,
				home: m.home,
				result: r
					? {
							aggregate: aggregateOf(m),
							goalsFor: m.home ? r.homeGoals : r.awayGoals,
							goalsAgainst: m.home ? r.awayGoals : r.homeGoals,
							extraTime: r.extraTime,
							pens:
								pensFor !== null && pensAgainst !== null
									? { for: pensFor, against: pensAgainst }
									: null,
						}
					: null,
				minutes: m.minutes,
				goals: m.goals,
				assists: m.assists,
				yellow: m.yellow,
				red: m.red,
				rating: m.rating,
			};
		});
}

export type PlayerSeasonRow = {
	seasonNo: number;
	clubId: number;
	clubName: string;
	/** Null without a league of the club in that season. */
	league: { leagueApiId: number; tier: number; name: string } | null;
	age: number | null;
	apps: number;
	minutes: number;
	goals: number | null;
	assists: number | null;
	/** Tenths. */
	avgRating: number | null;
	/** Null for a season without a development row. */
	overallBefore: number | null;
	overallAfter: number | null;
};

/**
 * Every season with an appearance or a development row, in season order. One row mixes the numbers
 * of every club of the season; the club shown (and its league) is that of the development row, else
 * of the last appearance (by step, then fixture id).
 */
export function seasonHistory(
	matches: PlayerMatchRow[],
	development: PlayerDevelopmentRow[],
	leagues: SeasonLeagueRow[],
	birthDate: string | null,
): PlayerSeasonRow[] {
	const seasonNos = [
		...new Set([
			...matches.map((m) => m.seasonNo),
			...development.map((d) => d.seasonNo),
		]),
	].sort((a, b) => a - b);
	return seasonNos.map((seasonNo) => {
		const rows = matches.filter((m) => m.seasonNo === seasonNo);
		const dev = development.find((d) => d.seasonNo === seasonNo);
		const last = [...rows].sort(
			(a, b) => b.step - a.step || b.fixtureId - a.fixtureId,
		)[0];
		const clubId = dev?.clubId ?? last?.clubId ?? 0;
		const league = leagues.find(
			(l) => l.seasonNo === seasonNo && l.clubId === clubId,
		);
		return {
			seasonNo,
			clubId,
			clubName: dev?.clubName ?? last?.clubName ?? "",
			league: league
				? {
						leagueApiId: league.leagueApiId,
						tier: league.tier,
						name: league.competitionName,
					}
				: null,
			age:
				dev?.age ??
				ageAt(birthDateOrAssumed(birthDate), seasonYearOf(seasonNo)),
			apps: rows.length,
			minutes: rows.reduce((a, m) => a + m.minutes, 0),
			goals: sumOrNull(rows.map((m) => m.goals)),
			assists: sumOrNull(rows.map((m) => m.assists)),
			avgRating: meanRating(rows) ?? dev?.avgRating ?? null,
			overallBefore: dev ? round1(dev.overallBefore) : null,
			overallAfter: dev ? round1(dev.overallAfter) : null,
		};
	});
}

export type PlayerRow = {
	playerId: number;
	name: string;
	firstName: string | null;
	lastName: string | null;
	birthDate: string | null;
	nationality: string | null;
};

export type PlayerDashboardRows = {
	player: PlayerRow;
	/** Stored attributes of the game (name column unused). */
	attributes: StoredAttributesRow;
	/** First season without him (game_player_attributes.retired_season); missing or null = active. */
	retiredSeason?: number | null;
	/** His rows of the generations ledger; missing = none. */
	generations?: GenerationRow[];
	/** His club, the last one of a retired player. */
	club: { clubId: number; name: string };
	/** Data URI of the local crest copy; null without one. */
	crest: string | null;
	/** The game's current season. */
	seasonNo: number;
	league: ClubLeague | null;
	/** Stored state; undefined = no row = fresh. */
	state: PlayerState | undefined;
	/** All appearances of the game. */
	matches: PlayerMatchRow[];
	development: PlayerDevelopmentRow[];
	leagues: SeasonLeagueRow[];
	/** His transfers in the game, newest first; missing = none. */
	transfers?: TransferRow[];
};

export type PlayerDashboard = {
	header: {
		playerId: number;
		name: string;
		/** Set only when it differs from `name`. */
		fullName: string | null;
		/** Age in the current season; of a retired player the age at the end of his career. */
		age: number | null;
		position: Position;
		/** Raw nationality name from the data (labels are computed on the page). */
		nationality: string | null;
		nationalityCode: string | null;
		overall: number;
		/** Potential of a prospect as 1-5 stars; null above 23, when unknown or retired. */
		potentialStars: number | null;
		seasonNo: number;
		/** Null for a retired player (his last club is in `retired`). */
		club: {
			clubId: number;
			name: string;
			crest: string | null;
			league: ClubLeague | null;
		} | null;
		/** The academy he came from; null for a player of the start world. */
		academy: {
			seasonNo: number;
			clubId: number;
			clubName: string;
			age: number;
		} | null;
		/** The end of his career: the first season without him and the club he left; null = active. */
		retired: { seasonNo: number; clubId: number; clubName: string } | null;
	};
	/** Null for a retired player. */
	status: {
		/** Injury first, then suspension; null when available. */
		unavailable: UnavailableReason | null;
		/** Fitness at the next kickoff, 1 decimal. */
		fitness: number;
		/** Form -1..1, 2 decimals. */
		form: number;
	} | null;
	attributes: {
		/** The 18 visible attributes (no hidden class), 1 decimal. */
		values: Record<AttributeId, number>;
		aggregates: {
			attack: number;
			creativity: number;
			defense: number;
			goalkeeping: number;
			discipline: number;
			overall: number;
		};
	};
	season: SeasonStats;
	lastMatches: LastMatch[];
	seasons: PlayerSeasonRow[];
	transfers: TransferRow[];
};

/** Puts the rows of one player together into the dashboard (pure). */
export function assemblePlayerDashboard(
	rows: PlayerDashboardRows,
): PlayerDashboard {
	const { player } = rows;
	const stored = playerFromRow(rows.attributes);
	const { state } = beforeRound(rows.state ?? freshState(), true);
	const full = [player.firstName, player.lastName]
		.filter((x): x is string => !!x)
		.join(" ");
	const retiredSeason = rows.retiredSeason ?? null;
	const ledger = (kind: GenerationRow["kind"]) =>
		rows.generations?.find((g) => g.kind === kind);
	const joined = ledger("joined");
	// A retired player stops ageing: the ledger holds his age in his last summer.
	const age =
		(retiredSeason === null ? undefined : ledger("retired")?.age) ??
		ageAt(
			birthDateOrAssumed(player.birthDate),
			seasonYearOf(retiredSeason ?? rows.seasonNo),
		);
	return {
		header: {
			playerId: player.playerId,
			name: player.name,
			fullName: full !== "" && full !== player.name ? full : null,
			age,
			position: stored.position,
			nationality: player.nationality,
			nationalityCode: nationalityCode(player.nationality),
			overall: stored.overall,
			potentialStars:
				retiredSeason === null ? prospectStars(stored, age) : null,
			seasonNo: rows.seasonNo,
			club:
				retiredSeason === null
					? {
							clubId: rows.club.clubId,
							name: rows.club.name,
							crest: rows.crest,
							league: rows.league,
						}
					: null,
			academy: joined
				? {
						seasonNo: joined.seasonNo,
						clubId: joined.clubId,
						clubName: joined.clubName,
						age: joined.age,
					}
				: null,
			retired:
				retiredSeason === null
					? null
					: {
							seasonNo: retiredSeason,
							clubId: rows.club.clubId,
							clubName: rows.club.name,
						},
		},
		status:
			retiredSeason === null
				? {
						unavailable: unavailableReason(rows.state),
						fitness: round1(state.fitness),
						form: Math.round(state.form * 100) / 100,
					}
				: null,
		attributes: {
			values: Object.fromEntries(
				ATTRIBUTE_IDS.map((id) => [id, stored.values[id]]),
			) as Record<AttributeId, number>,
			aggregates: {
				attack: stored.attack,
				creativity: stored.creativity,
				defense: stored.defense,
				goalkeeping: stored.goalkeeping,
				discipline: stored.discipline,
				overall: stored.overall,
			},
		},
		season: seasonStats(rows.matches, rows.seasonNo),
		lastMatches: lastMatches(rows.matches),
		seasons: seasonHistory(
			rows.matches,
			rows.development,
			rows.leagues,
			player.birthDate,
		),
		transfers: rows.transfers ?? [],
	};
}

/**
 * Local crest copy `public/crests/<clubId>.png` as a data URI (read on the server, so a file added
 * later shows without a rebuild); null when the file is missing. Never the remote logo.
 */
export async function crestDataUri(clubId: number): Promise<string | null> {
	try {
		const file = path.join(process.cwd(), "public", "crests", `${clubId}.png`);
		const bytes = await readFile(file);
		return `data:image/png;base64,${bytes.toString("base64")}`;
	} catch {
		return null;
	}
}

const ATTRIBUTE_COLUMNS = sql.raw(
	[
		"finishing",
		"shooting",
		"penalties",
		"heading",
		"passing",
		'key_passing as "keyPassing"',
		"dribbling",
		"tackling",
		"interceptions",
		"duels",
		"marking",
		'shot_stopping as "shotStopping"',
		'penalty_saving as "penaltySaving"',
		"sweeping",
		"pace",
		"stamina",
		"discipline",
		'injury_proneness as "injuryProneness"',
		"class",
	]
		.map((c) => `a.${c}`)
		.join(", "),
);

/**
 * The dashboard of a player of the game; null when the game has no stored attributes of the player.
 * A few queries (base row, then league, state, appearances, development, seasons in parallel).
 */
export async function loadPlayerDashboard(
	db: Db,
	gameId: number,
	playerId: number,
): Promise<PlayerDashboard | null> {
	const [base] = await db.execute<
		{
			player_id: number;
			name: string;
			first_name: string | null;
			last_name: string | null;
			birth_date: string | null;
			nationality: string | null;
			club_id: number;
			club_name: string;
			position: Position;
			minutes: number;
			potential: number | null;
			retired_season: number | null;
			season_no: number;
		} & Record<AttributeId | "class", number>
	>(
		sql`select a.player_id, p.name, p.first_name, p.last_name, p.birth_date::text as birth_date,
				p.nationality, a.club_id, c.name as club_name, a.position, a.minutes, a.potential,
				a.retired_season, g.season_no,
				${ATTRIBUTE_COLUMNS}
			from dugout_game_player_attributes a
			join dugout_player p on p.id = a.player_id
			join dugout_club c on c.id = a.club_id
			join dugout_game g on g.id = a.game_id
			where a.game_id = ${gameId} and a.player_id = ${playerId}`,
	);
	if (!base) return null;

	const [
		league,
		states,
		matchRows,
		devRows,
		leagueRows,
		crest,
		transfers,
		generations,
	] = await Promise.all([
		loadClubLeague(db, gameId, base.club_id, base.season_no),
		db.execute<{
			fitness: number;
			form: number;
			yellow_count: number;
			suspended_for: number;
			injured_for: number;
		}>(
			sql`select fitness, form, yellow_count, suspended_for, injured_for
					from dugout_game_player_state where game_id = ${gameId} and player_id = ${playerId}`,
		),
		db.execute<{
			season_no: number;
			step: number;
			fixture_id: number;
			club_id: number;
			club_name: string;
			stage: "league" | "playoff" | "cup";
			cup: number | null;
			league_api_id: number;
			squad_source: string;
			round: number;
			home: boolean;
			opponent_id: number;
			opponent_name: string;
			first_home_goals: number | null;
			first_away_goals: number | null;
			home_goals: number | null;
			away_goals: number | null;
			extra_time: boolean | null;
			home_pens: number | null;
			away_pens: number | null;
			minutes: number;
			yellow: boolean;
			red: boolean;
			goals: number | null;
			assists: number | null;
			shots: number | null;
			shots_on: number | null;
			key_passes: number | null;
			passes: number | null;
			passes_ok: number | null;
			tackles: number | null;
			saves: number | null;
			conceded: number | null;
			rating: number | null;
		}>(
			sql`select pm.season_no, pm.step, pm.fixture_id, pm.club_id, mc.name as club_name,
						gc.stage, case when gc.stage = 'cup' then cs.league_api_id end as cup,
						cs.league_api_id, cs.squad_source, f.round, (f.home_club_id = pm.club_id) as home,
						o.id as opponent_id, o.name as opponent_name,
						leg.home_goals as first_home_goals, leg.away_goals as first_away_goals,
						r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens,
						pm.minutes, pm.yellow, (pm.red is not null) as red, pm.goals, pm.assists, pm.shots,
						pm.shots_on, pm.key_passes, pm.passes, pm.passes_ok, pm.tackles, pm.saves,
						pm.conceded, pm.rating
					from dugout_game_player_match pm
					join dugout_fixture f on f.id = pm.fixture_id
					join dugout_game_competition gc on gc.game_id = pm.game_id
						and gc.season_no = pm.season_no and gc.competition_season_id = f.competition_season_id
					${previousLegJoin}
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					join dugout_club mc on mc.id = pm.club_id
					join dugout_club o
						on o.id = case when f.home_club_id = pm.club_id then f.away_club_id else f.home_club_id end
					left join dugout_game_result r on r.game_id = pm.game_id
						and r.season_no = pm.season_no and r.fixture_id = pm.fixture_id
					where pm.game_id = ${gameId} and pm.player_id = ${playerId}`,
		),
		db.execute<{
			season_no: number;
			club_id: number;
			club_name: string;
			age: number | null;
			avg_rating: number | null;
			overall_before: number;
			overall_after: number;
		}>(
			sql`select d.season_no, d.club_id, c.name as club_name, d.age, d.avg_rating,
						d.overall_before, d.overall_after
					from dugout_game_player_development d
					join dugout_club c on c.id = d.club_id
					where d.game_id = ${gameId} and d.player_id = ${playerId}`,
		),
		db.execute<{
			season_no: number;
			club_id: number;
			league_api_id: number;
			tier: number;
			name: string;
		}>(
			sql`with clubs as (
						select ${base.club_id}::int as club_id
						union select club_id from dugout_game_player_match
							where game_id = ${gameId} and player_id = ${playerId}
						union select club_id from dugout_game_player_development
							where game_id = ${gameId} and player_id = ${playerId}
					)
					select distinct on (gc.season_no, c.club_id) gc.season_no, c.club_id,
						cs.league_api_id, gc.tier, cs.name
					from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					join clubs c on exists (
						select 1 from dugout_fixture f
						where f.competition_season_id = gc.competition_season_id
							and (f.home_club_id = c.club_id or f.away_club_id = c.club_id)
					)
					where gc.game_id = ${gameId} and gc.stage = 'league'
					order by gc.season_no, c.club_id, gc.tier, gc.competition_season_id`,
		),
		crestDataUri(base.club_id),
		loadTransfers(db, gameId, { playerId }),
		loadGenerations(db, gameId, { playerId }),
	]);

	const s = states[0];
	const attributes: StoredAttributesRow = {
		playerId: base.player_id,
		name: base.name,
		clubId: base.club_id,
		position: base.position,
		minutes: base.minutes,
		heightCm: null,
		potential: base.potential,
		...(Object.fromEntries(
			[...ATTRIBUTE_IDS, "class"].map((id) => [
				id,
				Number(base[id as AttributeId | "class"]),
			]),
		) as Record<AttributeId | "class", number>),
	};
	return assemblePlayerDashboard({
		player: {
			playerId: base.player_id,
			name: base.name,
			firstName: base.first_name,
			lastName: base.last_name,
			birthDate: base.birth_date,
			nationality: base.nationality,
		},
		attributes,
		retiredSeason: base.retired_season,
		generations,
		club: { clubId: base.club_id, name: base.club_name },
		crest,
		seasonNo: base.season_no,
		league,
		state: s
			? {
					fitness: Number(s.fitness),
					form: Number(s.form),
					yellowCount: s.yellow_count,
					suspendedFor: s.suspended_for,
					injuredFor: s.injured_for,
				}
			: undefined,
		matches: matchRows.map((r) => ({
			firstLeg:
				r.first_home_goals !== null && r.first_away_goals !== null
					? { homeGoals: r.first_home_goals, awayGoals: r.first_away_goals }
					: undefined,
			seasonNo: r.season_no,
			step: r.step,
			fixtureId: r.fixture_id,
			clubId: r.club_id,
			clubName: r.club_name,
			stage: r.stage,
			cup: r.cup === null ? null : cupIdOf(Number(r.cup)),
			playoffStage:
				r.stage === "playoff"
					? playoffStageIn(r.league_api_id, r.squad_source, r.round)
					: null,
			round: r.round,
			home: r.home,
			opponentClubId: r.opponent_id,
			opponentName: r.opponent_name,
			result:
				r.home_goals !== null && r.away_goals !== null
					? {
							homeGoals: r.home_goals,
							awayGoals: r.away_goals,
							extraTime: r.extra_time ?? false,
							homePens: r.home_pens,
							awayPens: r.away_pens,
						}
					: null,
			minutes: r.minutes,
			yellow: r.yellow,
			red: r.red,
			goals: r.goals,
			assists: r.assists,
			shots: r.shots,
			shotsOn: r.shots_on,
			keyPasses: r.key_passes,
			passes: r.passes,
			passesOk: r.passes_ok,
			tackles: r.tackles,
			saves: r.saves,
			conceded: r.conceded,
			rating: r.rating,
		})),
		development: devRows.map((d) => ({
			seasonNo: d.season_no,
			clubId: d.club_id,
			clubName: d.club_name,
			age: d.age,
			avgRating: d.avg_rating,
			overallBefore: Number(d.overall_before),
			overallAfter: Number(d.overall_after),
		})),
		leagues: leagueRows.map((l) => ({
			seasonNo: l.season_no,
			clubId: l.club_id,
			leagueApiId: l.league_api_id,
			tier: l.tier,
			competitionName: l.name,
		})),
		transfers,
	});
}
