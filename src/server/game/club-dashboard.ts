// Club dashboard model: pure functions on rows in memory (no DB), `assembleClubDashboard` that
// puts them together, and at the end the loader `loadClubDashboard` (thin SQL, a few queries).
// The definitions are those of context/changes/club-dashboard/plan.md.

import { sql } from "drizzle-orm";
import {
	ATTRIBUTE_IDS,
	type AttributeId,
	type PlayerAttributes,
	type Position,
} from "~/engine/attributes";
import { careerLeagueOf } from "~/engine/career-leagues";
import { clubStrength } from "~/engine/club-strength";
import { birthDateOrAssumed } from "~/engine/generations";
import { ageAt } from "~/engine/player-development";
import {
	beforeRound,
	freshState,
	type PlayerState,
} from "~/engine/player-state";
import type { ClubMove } from "~/engine/season-transition";
import {
	CALENDAR,
	type CupId,
	type PlayoffStage,
	stepOfRound,
} from "~/engine/world-calendar";
import { nationalityCode } from "~/i18n/nationality";
import type { Db } from "~/import/api-football/load";
import {
	type ClubCoach,
	clubCoaches,
	loadClubSpells,
	type SpellRow,
} from "./coach-history";
import { cupIdOf, loadRevealPosition } from "./cup";
import { loadPendingDraws } from "./cup-draw-seen";
import {
	type ClubLeague,
	type ClubMatchRow,
	clubCountryOf,
	loadClubLeague,
	loadLeagueStandings,
	loadMatches,
	loadSeasons,
	type SeasonRow,
	type TableStanding,
	tableStandingOf,
} from "./dashboard-data";
import { seasonYearOf } from "./development";
import { hasPlayersIn } from "./europe-pool";
import {
	clubGenerations,
	type GenerationRow,
	loadGenerations,
} from "./generation-history";
import { prospectStars } from "./generations";
import { drawKey } from "./inbox-model";
import { type ZoneKind, zonesFor } from "./league-zones";
import {
	loadPlayerStates,
	POSITION_ORDER,
	type UnavailableReason,
	unavailableReason,
} from "./lineup";
import { loadFixtures, loadSeasonClubs } from "./load-round-screen";
import { loadGameSquads } from "./player-attributes";
import type { Standings } from "./standings";
import {
	clubTransfers,
	loadTransfers,
	type TransferRow,
} from "./transfer-history";
import { playoffStageIn } from "./transition";

export const TOP_LEADERS = 3;
/** Minimum of rated appearances to enter the rating leaders. */
export const LEADER_MIN_RATED_APPS = 5;

/** A player of the club's squad with the current season's numbers (rating in tenths). */
export type SquadPlayerRow = {
	playerId: number;
	name: string;
	position: Position;
	/** Rows of game_player_match in the current season. */
	apps: number;
	minutes: number;
	goals: number;
	assists: number;
	/** Appearances with a rating (not null). */
	ratedApps: number;
	/** Mean of the non-null ratings in tenths; null without one. */
	avgTenths: number | null;
	/** Age in the game's season (ageAt); an unknown birth date is assumed (birthDateOrAssumed). */
	age: number | null;
	nationality: string | null;
	/** ISO code of the nationality (nationalityCode); null when unknown. */
	nationalityCode: string | null;
	/** Aggregates recomputed from the stored attributes (playerFromRow). */
	overall: number;
	/** Potential of a prospect as 1-5 stars; null above 23 or when unknown. The raw value stays here. */
	potentialStars: number | null;
	attack: number;
	creativity: number;
	defense: number;
	goalkeeping: number;
	discipline: number;
	/** The 18 visible attributes (no hidden class). */
	values: Record<AttributeId, number>;
	/** Fitness at the next kickoff, 1 decimal. */
	fitness: number;
	/** Injury first, then suspension; null when available. */
	unavailable: UnavailableReason | null;
};

/** Season numbers of the player (loader columns) that are not part of the attributes or the state. */
export type SquadPlayerBase = Pick<
	SquadPlayerRow,
	| "playerId"
	| "name"
	| "position"
	| "apps"
	| "minutes"
	| "goals"
	| "assists"
	| "ratedApps"
	| "avgTenths"
	| "nationality"
> & { birthDate: string | null };

const round1 = (x: number) => Math.round(x * 10) / 10;

/** A squad row from the season numbers, stored attributes and the stored state (pure). */
export function squadPlayer(
	base: SquadPlayerBase,
	attributes: PlayerAttributes,
	state: PlayerState | undefined,
	seasonNo: number,
): SquadPlayerRow {
	const { birthDate, ...rest } = base;
	const age = ageAt(birthDateOrAssumed(birthDate), seasonYearOf(seasonNo));
	return {
		...rest,
		age,
		nationalityCode: nationalityCode(base.nationality),
		overall: attributes.overall,
		potentialStars: prospectStars(attributes, age),
		attack: attributes.attack,
		creativity: attributes.creativity,
		defense: attributes.defense,
		goalkeeping: attributes.goalkeeping,
		discipline: attributes.discipline,
		values: Object.fromEntries(
			ATTRIBUTE_IDS.map((id) => [id, attributes.values[id]]),
		) as Record<AttributeId, number>,
		fitness: round1(beforeRound(state ?? freshState(), true).state.fitness),
		unavailable: unavailableReason(state),
	};
}

/** Squad order: position (Goalkeeper..Attacker), appearances descending, name. */
export function squadRows(rows: SquadPlayerRow[]): SquadPlayerRow[] {
	return [...rows].sort(
		(a, b) =>
			POSITION_ORDER[a.position] - POSITION_ORDER[b.position] ||
			b.apps - a.apps ||
			a.name.localeCompare(b.name),
	);
}

export type Leader = {
	playerId: number;
	name: string;
	/** Goals, assists, or the mean rating in tenths. */
	value: number;
	apps: number;
};

export type ClubLeaders = {
	scorers: Leader[];
	assisters: Leader[];
	ratings: Leader[];
};

/** The numbers of one player for the club in the current season, as the leaders read them. */
export type LeaderSource = Pick<
	SquadPlayerRow,
	"playerId" | "name" | "apps" | "goals" | "assists" | "ratedApps" | "avgTenths"
>;

/**
 * Top 3 of the current season: scorers (goals > 0) and assisters (assists > 0), a tie goes to the
 * player with fewer appearances, then name; ratings (at least 5 rated appearances) by the mean
 * rating descending, a tie to more appearances, then name.
 */
export function clubLeaders(rows: LeaderSource[]): ClubLeaders {
	const byCount =
		(key: "goals" | "assists") =>
		(a: LeaderSource, b: LeaderSource): number =>
			b[key] - a[key] || a.apps - b.apps || a.name.localeCompare(b.name);
	const leader = (p: LeaderSource, value: number): Leader => ({
		playerId: p.playerId,
		name: p.name,
		value,
		apps: p.apps,
	});
	return {
		scorers: rows
			.filter((p) => p.goals > 0)
			.sort(byCount("goals"))
			.slice(0, TOP_LEADERS)
			.map((p) => leader(p, p.goals)),
		assisters: rows
			.filter((p) => p.assists > 0)
			.sort(byCount("assists"))
			.slice(0, TOP_LEADERS)
			.map((p) => leader(p, p.assists)),
		ratings: rows
			.flatMap((p) =>
				p.avgTenths !== null && p.ratedApps >= LEADER_MIN_RATED_APPS
					? [{ p, avg: p.avgTenths }]
					: [],
			)
			.sort(
				(a, b) =>
					b.avg - a.avg ||
					b.p.apps - a.p.apps ||
					a.p.name.localeCompare(b.p.name),
			)
			.slice(0, TOP_LEADERS)
			.map((x) => leader(x.p, x.avg)),
	};
}

/** The move of a season: null before the season is evaluated, "stayed" when evaluated without a move. */
export type SeasonMove = ClubMove["kind"] | "stayed" | null;

export type ClubSeasonRow = {
	seasonNo: number;
	leagueApiId: number;
	tier: number;
	competitionName: string;
	/** Null in the current season (not finished). */
	finalPlace: number | null;
	/** 3 per win, 1 per draw from the club's league matches of the season (so far in the current). */
	points: number;
	move: SeasonMove;
	/** The coach who holds the club in the season or ended it with the club (empty name = unnamed). */
	coachName: string;
	coachId: number;
};

/** Seasons of the club in order, points 3W + D from league matches only (play-offs and cup ignored). */
export function seasonHistory(
	seasons: SeasonRow[],
	matches: ClubMatchRow[],
): ClubSeasonRow[] {
	const points = new Map<number, number>();
	for (const m of matches) {
		if (m.stage !== "league") continue;
		const p =
			m.goalsFor > m.goalsAgainst ? 3 : m.goalsFor === m.goalsAgainst ? 1 : 0;
		points.set(m.seasonNo, (points.get(m.seasonNo) ?? 0) + p);
	}
	return [...seasons]
		.sort((a, b) => a.seasonNo - b.seasonNo)
		.map((s) => ({
			seasonNo: s.seasonNo,
			leagueApiId: s.leagueApiId,
			tier: s.tier,
			competitionName: s.competitionName,
			finalPlace: s.finalPlace,
			points: points.get(s.seasonNo) ?? 0,
			move: s.outcome === null ? null : (s.move ?? "stayed"),
			coachName: s.coachName,
			coachId: s.coachId,
		}));
}

/** Place of a club by strength among clubs (1 = strongest); equal strength shares the better place. */
export function strengthRank(
	strengths: { clubId: number; strength: number }[],
	clubId: number,
): { rank: number; clubs: number } | null {
	const mine = strengths.find((s) => s.clubId === clubId);
	if (!mine) return null;
	return {
		rank: 1 + strengths.filter((s) => s.strength > mine.strength).length,
		clubs: strengths.length,
	};
}

/** A fixture of the club in the current season before it is turned into a dashboard row. */
export type FixtureRow = {
	fixtureId: number;
	stage: "league" | "playoff" | "cup";
	/** The cup of a cup fixture (competition_season.league_api_id); null outside the cups. */
	cup: CupId | null;
	/** The stage of a play-off fixture, by the country of its competition; null elsewhere. */
	playoffStage: PlayoffStage | null;
	round: number;
	/** Country of the club's league (positions of league and play-off fixtures); ignored for the cup. */
	country: string;
	/** Rounds of the club's league (steps of league fixtures); ignored for play-offs and the cup. */
	totalRounds: number;
	kickoffAt: Date;
	home: boolean;
	opponentClubId: number;
	opponentName: string;
	result: {
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		homePens: number | null;
		awayPens: number | null;
	} | null;
};

export type ClubFixture = {
	fixtureId: number;
	stage: "league" | "playoff" | "cup";
	/** The cup of a cup fixture; null outside the cups. */
	cup: CupId | null;
	/** The stage of a play-off fixture, by the country of its competition; null elsewhere. */
	playoffStage: PlayoffStage | null;
	round: number;
	/** Position (CALENDAR): of the league step stepOfRound(round, totalRounds, country), of the cup round or of the play-off round. */
	step: number;
	kickoffAt: Date;
	home: boolean;
	opponentClubId: number;
	opponentName: string;
	/** Null = not played. */
	result: {
		goalsFor: number;
		goalsAgainst: number;
		/** W/D/L from the goals after 90/120 minutes (a shootout does not change them). */
		outcome: "W" | "D" | "L";
		extraTime: boolean;
		/** Shootout score from the club's side; null without a shootout. */
		pens: { for: number; against: number } | null;
	} | null;
};

/**
 * All matches of the season in step order (then round, kickoff, fixture id). A cup match whose
 * draw position (CALENDAR.cupDrawPosition) is after `revealPosition` is left out: the next round
 * is stored by the step write after the round before, but is revealed only one league step before
 * it is played (same rule as RoundScreen.cup.rounds). A round whose draw the user has not seen yet
 * (`pendingDraws`, drawKey) is left out for every club.
 */
export function clubFixtures(
	rows: FixtureRow[],
	revealPosition: number = Number.POSITIVE_INFINITY,
	pendingDraws: ReadonlySet<string> = new Set(),
): ClubFixture[] {
	const cupOf = (r: FixtureRow): CupId => {
		if (r.cup === null) {
			throw new Error(
				`club-dashboard: cup fixture ${r.fixtureId} without a cup`,
			);
		}
		return r.cup;
	};
	const cupPosition = (r: FixtureRow): number =>
		CALENDAR.positionOfCupRound(cupOf(r), r.round);
	const drawPosition = (r: FixtureRow): number =>
		CALENDAR.cupDrawPosition(cupOf(r), r.round);
	return rows
		.filter(
			(r) =>
				r.stage !== "cup" ||
				(drawPosition(r) <= revealPosition &&
					!pendingDraws.has(drawKey(cupOf(r), r.round))),
		)
		.map((r): ClubFixture => {
			const r0 = r.result;
			return {
				fixtureId: r.fixtureId,
				stage: r.stage,
				cup: r.cup,
				playoffStage: r.playoffStage,
				round: r.round,
				step:
					r.stage === "league"
						? CALENDAR.positionOfLeagueStep(
								stepOfRound(r.round, r.totalRounds, r.country),
							)
						: r.stage === "cup"
							? cupPosition(r)
							: CALENDAR.positionOfPlayoffRound(r.round, r.country),
				kickoffAt: r.kickoffAt,
				home: r.home,
				opponentClubId: r.opponentClubId,
				opponentName: r.opponentName,
				result: r0
					? (() => {
							const goalsFor = r.home ? r0.homeGoals : r0.awayGoals;
							const goalsAgainst = r.home ? r0.awayGoals : r0.homeGoals;
							const pensFor = r.home ? r0.homePens : r0.awayPens;
							const pensAgainst = r.home ? r0.awayPens : r0.homePens;
							return {
								goalsFor,
								goalsAgainst,
								outcome:
									goalsFor > goalsAgainst
										? "W"
										: goalsFor < goalsAgainst
											? "L"
											: "D",
								extraTime: r0.extraTime,
								pens:
									pensFor !== null && pensAgainst !== null
										? { for: pensFor, against: pensAgainst }
										: null,
							};
						})()
					: null,
			};
		})
		.sort(
			(a, b) =>
				a.step - b.step ||
				a.round - b.round ||
				a.kickoffAt.getTime() - b.kickoffAt.getTime() ||
				a.fixtureId - b.fixtureId,
		);
}

/** The club, its coach seat and its league in the current season. */
export type ClubRow = {
	clubId: number;
	name: string;
	code: string | null;
	logoUrl: string | null;
	/** dugout_club.country. */
	country: string | null;
	/** The game's current season. */
	seasonNo: number;
	/**
	 * The game's reveal position (loadRevealPosition: the human's upcoming own league match, else
	 * dugout_game.current_round); cup rounds drawn after it stay hidden.
	 */
	revealPosition: number;
	/** Draws the user has not seen yet (loadPendingDraws); missing = none. */
	pendingDraws?: ReadonlySet<string>;
	league: ClubLeague | null;
	/** The club's current coach; null while the club has none (a vacancy held by an offer). */
	coach: {
		coachId: number;
		/** Empty for a seat without a coach name (the UI shows a placeholder). */
		name: string;
		isHuman: boolean;
	} | null;
};

export type ClubDashboardRows = {
	club: ClubRow;
	table: TableStanding | null;
	/** Full standings of the club's league season (goals and ratings included); null without a league. */
	standings?: Standings | null;
	fixtures: FixtureRow[];
	squad: SquadPlayerRow[];
	/**
	 * Everybody who played for the club this season, also players who left (the leaders); missing =
	 * the squad's numbers.
	 */
	appearances?: LeaderSource[];
	/** Transfers from or to the club in the current season, newest first; missing = none. */
	transfers?: TransferRow[];
	/** Academy players and retirements of the club in the current season; missing = none. */
	generations?: GenerationRow[];
	/** Strength of the clubs of the league (the club itself included, also without a league). */
	strengths: { clubId: number; strength: number }[];
	/** League, play-off and cup matches of the club with a result, all seasons. */
	matches: ClubMatchRow[];
	seasons: SeasonRow[];
	/** Spells at the club (game_coach_spell); missing = none. */
	spells?: SpellRow[];
};

export type ClubDashboard = {
	header: {
		clubId: number;
		name: string;
		code: string | null;
		logoUrl: string | null;
		/** See clubCountryOf. */
		country: string | null;
		seasonNo: number;
		league: ClubLeague | null;
		coach: ClubRow["coach"];
		/** clubStrength of the stored attributes, 1 decimal; 0 for an empty squad. */
		strength: number;
		/** Place by strength among the clubs of the league; null without a league. */
		strengthRank: { rank: number; clubs: number } | null;
	};
	table: TableStanding | null;
	/** Full table of the club's league with the zones per position (index 0 = position 1); null without a league. */
	leagueTable: { standings: Standings; zones: (ZoneKind | null)[] } | null;
	fixtures: ClubFixture[];
	squad: SquadPlayerRow[];
	leaders: ClubLeaders;
	/** Arrivals and departures of the current season. */
	transfers: { arrivals: TransferRow[]; departures: TransferRow[] };
	/** Academy players and retirements of the summer before the current season. */
	generations: { joined: GenerationRow[]; retired: GenerationRow[] };
	seasons: ClubSeasonRow[];
	/** Every coach the club had in the game, oldest first; the last open one is the current. */
	coaches: ClubCoach[];
};

/** Puts the rows of one club together into the dashboard (pure). */
export function assembleClubDashboard(rows: ClubDashboardRows): ClubDashboard {
	const { club } = rows;
	const own = rows.strengths.find((s) => s.clubId === club.clubId);
	return {
		header: {
			clubId: club.clubId,
			name: club.name,
			code: club.code,
			logoUrl: club.logoUrl,
			country: clubCountryOf(club.league, club.country),
			seasonNo: club.seasonNo,
			league: club.league,
			coach: club.coach,
			strength: own?.strength ?? 0,
			strengthRank: club.league
				? strengthRank(rows.strengths, club.clubId)
				: null,
		},
		table: rows.table,
		leagueTable:
			club.league && rows.standings
				? {
						standings: rows.standings,
						zones: zonesFor(
							club.league.leagueApiId,
							rows.standings.table.all.length,
						),
					}
				: null,
		fixtures: clubFixtures(
			rows.fixtures,
			club.revealPosition,
			club.pendingDraws,
		),
		squad: squadRows(rows.squad),
		leaders: clubLeaders(rows.appearances ?? rows.squad),
		transfers: clubTransfers(rows.transfers ?? [], club.clubId),
		generations: clubGenerations(rows.generations ?? []),
		seasons: seasonHistory(rows.seasons, rows.matches),
		coaches: clubCoaches(rows.spells ?? []),
	};
}

/**
 * The club, its current coach and the game's season. The coach is left joined (a "current club"
 * read: h.club_id finds the club's coach now, never a former or unemployed one), so a club of the
 * game without a coach (a vacancy held by the human's offer, a club of the European pool) has coach
 * null; null when the club is not in the game (no coach seat there, now or ever, and not in its pool).
 */
async function loadClubRow(
	db: Db,
	gameId: number,
	clubId: number,
): Promise<ClubRow | null> {
	const [r] = await db.execute<{
		club_id: number;
		name: string;
		code: string | null;
		logo_url: string | null;
		country: string | null;
		season_no: number;
		current_round: number;
		coach_id: number | null;
		coach_name: string | null;
		is_human: boolean | null;
	}>(
		sql`select c.id as club_id, c.name, c.code, c.logo_url, c.country, g.season_no, g.current_round, h.id as coach_id,
				h.name as coach_name, h.is_human
			from dugout_game g
			join dugout_club c on c.id = ${clubId}
			left join dugout_game_coach h on h.game_id = g.id and h.club_id = c.id
			where g.id = ${gameId}
				and (h.id is not null or exists (
					select 1 from dugout_game_coach_spell sp
					where sp.game_id = g.id and sp.club_id = c.id
				) or exists (
					select 1 from dugout_game_competition gc
					join dugout_squad_member m on m.competition_season_id = gc.competition_season_id
					where gc.game_id = g.id and gc.stage = 'pool' and m.club_id = c.id
						and ${hasPlayersIn(gameId)}
				))`,
	);
	if (!r) return null;
	return {
		clubId: r.club_id,
		name: r.name,
		code: r.code,
		logoUrl: r.logo_url,
		country: r.country,
		seasonNo: r.season_no,
		revealPosition:
			(await loadRevealPosition(db, gameId))?.position ?? r.current_round,
		pendingDraws: await loadPendingDraws(db, gameId),
		league: await loadClubLeague(db, gameId, r.club_id, r.season_no),
		coach:
			r.coach_id === null
				? null
				: {
						coachId: r.coach_id,
						name: r.coach_name ?? "",
						isHuman: r.is_human === true,
					},
	};
}

/** Season numbers of everybody who played for the club, also of players who left it. */
async function loadClubAppearances(
	db: Db,
	gameId: number,
	clubId: number,
	seasonNo: number,
) {
	const rows = await db.execute<{
		player_id: number;
		name: string;
		apps: number;
		minutes: number;
		goals: number;
		assists: number;
		rated_apps: number;
		avg_tenths: number | null;
	}>(
		sql`select pm.player_id, p.name, count(*)::int as apps, sum(pm.minutes)::int as minutes,
				sum(coalesce(pm.goals, 0))::int as goals, sum(coalesce(pm.assists, 0))::int as assists,
				count(pm.rating)::int as rated_apps, avg(pm.rating)::float8 as avg_tenths
			from dugout_game_player_match pm
			join dugout_player p on p.id = pm.player_id
			where pm.game_id = ${gameId} and pm.season_no = ${seasonNo} and pm.club_id = ${clubId}
			group by pm.player_id, p.name`,
	);
	return rows.map((r) => ({
		playerId: r.player_id,
		name: r.name,
		apps: r.apps,
		minutes: r.minutes,
		goals: r.goals,
		assists: r.assists,
		ratedApps: r.rated_apps,
		avgTenths: r.avg_tenths === null ? null : Number(r.avg_tenths),
	}));
}

/**
 * Current squad of the club (every active player with stored attributes) with the numbers of the season,
 * and the appearances of everybody for the club. The attributes come from `attributes` of
 * buildSquad (the game's squads, already loaded for the strengths), the states from one query.
 */
async function loadSquadData(
	db: Db,
	gameId: number,
	clubId: number,
	seasonNo: number,
) {
	const [rows, appearances] = await Promise.all([
		db.execute<{
			player_id: number;
			name: string;
			position: Position;
			birth_date: string | null;
			nationality: string | null;
		}>(
			sql`select a.player_id, p.name, a.position, p.birth_date::text as birth_date, p.nationality
				from dugout_game_player_attributes a
				join dugout_player p on p.id = a.player_id
				where a.game_id = ${gameId} and a.club_id = ${clubId}
					and a.retired_season is null`,
		),
		loadClubAppearances(db, gameId, clubId, seasonNo),
	]);
	const states = await loadPlayerStates(
		db,
		gameId,
		rows.map((r) => r.player_id),
	);
	return { rows: [...rows], appearances, states };
}

/** Squad rows from the loaded stats and states, joined with the stored attributes (pure). */
function buildSquad(
	data: Awaited<ReturnType<typeof loadSquadData>>,
	seasonNo: number,
	attributes: PlayerAttributes[],
): SquadPlayerRow[] {
	const { rows, appearances, states } = data;
	const statsOf = new Map(appearances.map((a) => [a.playerId, a]));
	const attributesOf = new Map(attributes.map((a) => [a.playerId, a]));
	return rows.flatMap((r) => {
		const stored = attributesOf.get(r.player_id);
		if (!stored) return [];
		const stats = statsOf.get(r.player_id);
		return [
			squadPlayer(
				{
					playerId: r.player_id,
					name: r.name,
					position: r.position,
					apps: stats?.apps ?? 0,
					minutes: stats?.minutes ?? 0,
					goals: stats?.goals ?? 0,
					assists: stats?.assists ?? 0,
					ratedApps: stats?.ratedApps ?? 0,
					avgTenths: stats?.avgTenths ?? null,
					nationality: r.nationality,
					birthDate: r.birth_date,
				},
				stored,
				states.get(r.player_id),
				seasonNo,
			),
		];
	});
}

/**
 * Fixtures of the club in the current season: its league's (loadFixtures) and the play-off and
 * cup competitions of this game, left joined with the game's results.
 */
async function loadClubFixtures(
	db: Db,
	gameId: number,
	club: ClubRow,
	leagueClubs: { clubId: number; name: string }[],
): Promise<FixtureRow[]> {
	const names = new Map(leagueClubs.map((c) => [c.clubId, c.name]));
	const [league, knockout, results] = await Promise.all([
		club.league
			? loadFixtures(db, club.league.competitionSeasonId)
			: Promise.resolve({ fixtures: [], totalRounds: 0 }),
		db.execute<{
			fixture_id: number;
			stage: "playoff" | "cup";
			cup: number | null;
			league_api_id: number;
			squad_source: string;
			round: number;
			kickoff_at: Date;
			home_club_id: number;
			away_club_id: number;
			opponent_name: string;
		}>(
			sql`select f.id as fixture_id, gc.stage,
					case when gc.stage = 'cup' then cs.league_api_id end as cup,
					cs.league_api_id, cs.squad_source, f.round, f.kickoff_at,
					f.home_club_id, f.away_club_id, o.name as opponent_name
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					and (f.home_club_id = ${club.clubId} or f.away_club_id = ${club.clubId})
				join dugout_club o
					on o.id = case when f.home_club_id = ${club.clubId} then f.away_club_id else f.home_club_id end
				where gc.game_id = ${gameId} and gc.season_no = ${club.seasonNo}
					and gc.stage in ('playoff', 'cup')`,
		),
		db.execute<{
			fixture_id: number;
			home_goals: number;
			away_goals: number;
			extra_time: boolean;
			home_pens: number | null;
			away_pens: number | null;
		}>(
			sql`select r.fixture_id, r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
				from dugout_game_result r
				join dugout_fixture f on f.id = r.fixture_id
				where r.game_id = ${gameId} and r.season_no = ${club.seasonNo}
					and (f.home_club_id = ${club.clubId} or f.away_club_id = ${club.clubId})`,
		),
	]);
	const resultOf = new Map(
		results.map((r) => [
			r.fixture_id,
			{
				homeGoals: r.home_goals,
				awayGoals: r.away_goals,
				extraTime: r.extra_time,
				homePens: r.home_pens,
				awayPens: r.away_pens,
			},
		]),
	);
	// Without a league the club has no league or play-off fixture, only cup ones can be left.
	const country = club.league
		? careerLeagueOf(club.league.leagueApiId).country
		: "";
	const rows: FixtureRow[] = [];
	for (const f of league.fixtures) {
		if (f.homeClubId !== club.clubId && f.awayClubId !== club.clubId) continue;
		const home = f.homeClubId === club.clubId;
		const opponentClubId = home ? f.awayClubId : f.homeClubId;
		rows.push({
			fixtureId: f.fixtureId,
			stage: "league",
			cup: null,
			playoffStage: null,
			round: f.round,
			country,
			totalRounds: league.totalRounds,
			kickoffAt: f.kickoffAt,
			home,
			opponentClubId,
			opponentName: names.get(opponentClubId) ?? "",
			result: resultOf.get(f.fixtureId) ?? null,
		});
	}
	for (const f of knockout) {
		const home = f.home_club_id === club.clubId;
		rows.push({
			fixtureId: f.fixture_id,
			stage: f.stage,
			cup: f.cup === null ? null : cupIdOf(Number(f.cup)),
			playoffStage:
				f.stage === "playoff"
					? playoffStageIn(f.league_api_id, f.squad_source, f.round)
					: null,
			round: f.round,
			country,
			totalRounds: 0,
			kickoffAt: new Date(f.kickoff_at),
			home,
			opponentClubId: home ? f.away_club_id : f.home_club_id,
			opponentName: f.opponent_name,
			result: resultOf.get(f.fixture_id) ?? null,
		});
	}
	return rows;
}

/** Strength of the clubs (best eleven of the stored attributes) from their loaded squads. */
function strengthsOf(
	squads: Map<number, PlayerAttributes[]>,
	clubIds: number[],
): { clubId: number; strength: number }[] {
	return clubIds.map((clubId) => ({
		clubId,
		strength: clubStrength(squads.get(clubId) ?? []),
	}));
}

/**
 * The dashboard of a club of the game (coach null while it has none); null when the club is not
 * in that game (loadClubRow).
 */
export async function loadClubDashboard(
	db: Db,
	gameId: number,
	clubId: number,
): Promise<ClubDashboard | null> {
	const club = await loadClubRow(db, gameId, clubId);
	if (!club) return null;
	const leagueClubs = club.league
		? await loadSeasonClubs(db, club.league.competitionSeasonId)
		: [];
	const strengthIds = [
		...new Set([club.clubId, ...leagueClubs.map((c) => c.clubId)]),
	];
	const [
		standings,
		fixtures,
		squads,
		{ matches },
		seasons,
		spells,
		squadData,
		transfers,
		generations,
	] = await Promise.all([
		loadLeagueStandings(db, gameId, {
			seasonNo: club.seasonNo,
			league: club.league,
			withPlayers: true,
		}),
		loadClubFixtures(db, gameId, club, leagueClubs),
		loadGameSquads(db, gameId, strengthIds),
		loadMatches(db, gameId, { clubId: club.clubId }),
		loadSeasons(db, gameId, { clubId: club.clubId }),
		loadClubSpells(db, gameId, club.clubId),
		loadSquadData(db, gameId, club.clubId, club.seasonNo),
		loadTransfers(db, gameId, {
			clubId: club.clubId,
			seasonNo: club.seasonNo,
		}),
		loadGenerations(db, gameId, {
			clubId: club.clubId,
			seasonNo: club.seasonNo,
		}),
	]);
	const squad = buildSquad(
		squadData,
		club.seasonNo,
		squads.get(club.clubId) ?? [],
	);
	const strengths = strengthsOf(squads, strengthIds);
	return assembleClubDashboard({
		club,
		table: standings ? tableStandingOf(standings, club.clubId) : null,
		standings,
		fixtures,
		squad,
		appearances: squadData.appearances,
		transfers,
		generations,
		strengths,
		matches,
		seasons,
		spells,
	});
}
