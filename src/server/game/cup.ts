// The League Cup of a career season (S-15): its competition (one per game and season, league api
// id 48, squad_source "game_cup", stage "cup") and the fixtures of each round, created lazily in
// the guarded step write like the play-offs. The rules (entrants, draw, winner) are in
// ~/engine/league-cup.ts; the pure part here builds a round's matches, the SQL part stores them.

import { sql } from "drizzle-orm";

import { cupBonus } from "~/engine/board-goal";
import {
	CUP_TIER_SIZES,
	type CupResult,
	cupEntrants,
	cupRng,
	cupRoundDraw,
	cupWinner,
	LEAGUE_CUP_ROUNDS,
} from "~/engine/league-cup";
import { CALENDAR, LEAGUE_CUP_ID, stepOfRound } from "~/engine/world-calendar";
import {
	competitionSeason,
	fixture,
	gameCompetition,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { yearOf } from "./load-transition";
import type { StandingsGoal } from "./standings";

/** League api id of the cup's competition (the EFL Cup id of API-Football: no league has it). */
export const CUP_LEAGUE_API_ID = 48;
/** Name of the cup's competition_season row (the UI translates career.league.48). */
export const CUP_NAME = "League Cup";
/** League tiers that play the cup (the pool groups, tier 5, do not). */
export const CUP_LEAGUE_TIERS = 4;
/** League of the season whose fitted match model the cup plays (the Championship). */
export const CUP_MODEL_LEAGUE_API_ID = 40;
/** Stream offset of the draws: rounds 1-2 take cupRng(game, season, 1) for the entrants. */
const DRAW_STREAM = 100;

/** `fixture.source_key` of a cup match: stable for a game, season, round and home club. */
export const cupSourceKey = (
	gameId: number,
	seasonNo: number,
	round: number,
	home: number,
): string =>
	`game:${gameId}:${seasonNo}:${CUP_LEAGUE_API_ID}:cup:${round}:${home}`;

/** A league fixture of the season as the cup reads it: its club tiers and its kickoff. */
export type CupLeagueFixture = {
	tier: number;
	competitionSeasonId: number;
	round: number;
	kickoffAt: Date;
	homeClubId: number;
	awayClubId: number;
};

/** A new cup match of a round. */
export type CupMatch = {
	round: number;
	home: number;
	away: number;
	kickoffAt: Date;
	sourceKey: string;
};

/** Clubs of the season's leagues by tier (1..4), from their fixtures. */
export function cupClubsByTier(
	fixtures: CupLeagueFixture[],
): Map<number, number[]> {
	const byTier = new Map<number, Set<number>>();
	for (const f of fixtures) {
		if (!(f.tier in CUP_TIER_SIZES)) continue;
		const set = byTier.get(f.tier) ?? new Set<number>();
		set.add(f.homeClubId);
		set.add(f.awayClubId);
		byTier.set(f.tier, set);
	}
	return new Map([...byTier].map(([tier, clubs]) => [tier, [...clubs]]));
}

/**
 * Kickoff of cup round `round`: halfway between the last league match of the step it follows
 * (CALENDAR.cupSlots(LEAGUE_CUP_ID)) and the first league match of the next step; 3 days after the former when
 * no later match exists. Throws without league fixtures up to that step.
 */
export function cupKickoff(fixtures: CupLeagueFixture[], round: number): Date {
	const after = CALENDAR.cupSlots(LEAGUE_CUP_ID)[round - 1];
	if (after === undefined) {
		throw new Error(`cup: round ${round} outside 1..${LEAGUE_CUP_ROUNDS}`);
	}
	const totals = new Map<number, number>();
	for (const f of fixtures) {
		totals.set(
			f.competitionSeasonId,
			Math.max(totals.get(f.competitionSeasonId) ?? 0, f.round),
		);
	}
	let before = Number.NEGATIVE_INFINITY;
	let next = Number.POSITIVE_INFINITY;
	for (const f of fixtures) {
		const step = stepOfRound(f.round, totals.get(f.competitionSeasonId) ?? 1);
		const t = f.kickoffAt.getTime();
		if (step <= after) before = Math.max(before, t);
		else next = Math.min(next, t);
	}
	if (!Number.isFinite(before)) {
		throw new Error(`cup: no league match before cup round ${round}`);
	}
	return new Date(
		Number.isFinite(next) && next > before
			? before + Math.floor((next - before) / 2)
			: before + 3 * 86_400_000,
	);
}

/**
 * The matches of cup round `round` of season `seasonNo` of a game: entrants (cupEntrants with the
 * round-1 stream, so rounds 1 and 2 agree on the drawn tier-2 clubs) from the season's clubs per
 * tier and the winners of `previous` (the played matches of round `round - 1`, ignored in round 1),
 * then the draw (pots in rounds 1-2, open later). Throws when a previous match has no winner.
 */
export function cupRoundMatches(input: {
	gameId: number;
	seasonNo: number;
	round: number;
	clubsByTier: ReadonlyMap<number, readonly number[]>;
	previous: CupResult[];
	kickoffAt: Date;
}): CupMatch[] {
	const { gameId, seasonNo, round } = input;
	const winners = round === 1 ? [] : input.previous.map(cupWinner);
	const entrants = cupEntrants(
		round,
		input.clubsByTier,
		winners,
		cupRng(gameId, seasonNo, 1),
	);
	const tiers = new Map<number, number>();
	for (const [tier, clubs] of input.clubsByTier) {
		for (const club of clubs) tiers.set(club, tier);
	}
	const tierOf = (clubId: number): number => {
		const tier = tiers.get(clubId);
		if (tier === undefined) {
			throw new Error(`cup: club ${clubId} is in no tier of clubsByTier`);
		}
		return tier;
	};
	return cupRoundDraw(
		round,
		entrants,
		tierOf,
		cupRng(gameId, seasonNo, DRAW_STREAM + round),
	).map((p) => ({
		round,
		home: p.home,
		away: p.away,
		kickoffAt: input.kickoffAt,
		sourceKey: cupSourceKey(gameId, seasonNo, round, p.home),
	}));
}

/** The league fixtures of tiers 1-4 of a season of a game. */
async function loadCupLeagueFixtures(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<CupLeagueFixture[]> {
	const rows = await tx.execute<{
		tier: number;
		competition_season_id: number;
		round: number;
		kickoff_at: Date | string;
		home_club_id: number;
		away_club_id: number;
	}>(
		sql`select gc.tier, f.competition_season_id, f.round, f.kickoff_at, f.home_club_id,
				f.away_club_id
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and gc.tier between 1 and ${CUP_LEAGUE_TIERS}`,
	);
	return rows.map((r) => ({
		tier: r.tier,
		competitionSeasonId: r.competition_season_id,
		round: r.round,
		kickoffAt: new Date(r.kickoff_at),
		homeClubId: r.home_club_id,
		awayClubId: r.away_club_id,
	}));
}

/** The cup competition of a season of a game; null before round 1 is drawn. */
export async function loadCupCompetitionId(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<number | null> {
	const [r] = await tx.execute<{ competition_season_id: number }>(
		sql`select competition_season_id from dugout_game_competition
			where game_id = ${gameId} and season_no = ${seasonNo} and stage = 'cup'`,
	);
	return r?.competition_season_id ?? null;
}

/** The cup competition of a season, created with its game_competition row when missing. */
async function ensureCupCompetition(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	days: { startsOn: string; endsOn: string },
): Promise<number> {
	const existing = await loadCupCompetitionId(tx, gameId, seasonNo);
	if (existing !== null) return existing;
	const [model] = await tx.execute<{
		country: string | null;
		strength_beta: number | null;
		log_base_goals: number | null;
	}>(
		sql`select cs.country, cs.strength_beta, cs.log_base_goals
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and cs.league_api_id = ${CUP_MODEL_LEAGUE_API_ID}`,
	);
	if (!model) {
		throw new Error(
			`cup: game ${gameId} season ${seasonNo} has no league ${CUP_MODEL_LEAGUE_API_ID}`,
		);
	}
	const season = yearOf(seasonNo);
	const [added] = await tx
		.insert(competitionSeason)
		.values({
			gameId,
			leagueApiId: CUP_LEAGUE_API_ID,
			season,
			squadSource: "game_cup",
			name: CUP_NAME,
			country: model.country,
			strengthBeta:
				model.strength_beta === null ? null : Number(model.strength_beta),
			logBaseGoals:
				model.log_base_goals === null ? null : Number(model.log_base_goals),
			startsOn: days.startsOn,
			endsOn: days.endsOn,
		})
		.onConflictDoNothing()
		.returning({ id: competitionSeason.id });
	let id = added?.id;
	if (id === undefined) {
		const [row] = await tx.execute<{ id: number }>(
			sql`select id from dugout_competition_season
				where game_id = ${gameId} and league_api_id = ${CUP_LEAGUE_API_ID}
					and season = ${season} and squad_source = 'game_cup'`,
		);
		id = row?.id;
	}
	if (id === undefined) {
		throw new Error(`cup: competition of game ${gameId} not created`);
	}
	await tx
		.insert(gameCompetition)
		.values({
			gameId,
			seasonNo,
			tier: 1,
			competitionSeasonId: id,
			stage: "cup",
		})
		.onConflictDoNothing();
	return id;
}

/** The matches of cup round `round` of a competition with their results (game_result). */
async function loadCupResults(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	competitionSeasonId: number,
	round: number,
): Promise<CupResult[]> {
	const rows = await tx.execute<{
		fixture_id: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select f.id as fixture_id, f.home_club_id, f.away_club_id, r.home_goals, r.away_goals,
				r.home_pens, r.away_pens
			from dugout_fixture f
			left join dugout_game_result r
				on r.game_id = ${gameId} and r.season_no = ${seasonNo} and r.fixture_id = f.id
			where f.competition_season_id = ${competitionSeasonId} and f.round = ${round}
			order by f.id`,
	);
	return rows.map((r) => {
		if (r.home_goals === null || r.away_goals === null) {
			throw new Error(
				`cup: fixture ${r.fixture_id} of round ${round} has no result`,
			);
		}
		return {
			home: r.home_club_id,
			away: r.away_club_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
			...(r.home_pens !== null && r.away_pens !== null
				? { penalties: { home: r.home_pens, away: r.away_pens } }
				: {}),
		};
	});
}

/**
 * Cup round `round` of season `seasonNo` of a game, inside the step write that precedes it: round
 * 1 also creates the cup competition (model of the season's Championship) and its game_competition
 * row; a later round draws the winners of the round before (their results must be written). The
 * fixtures are inserted with on conflict do nothing on source_key, so a repeated write adds none.
 * Returns the drawn pairs.
 */
export async function createCupRound(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	round: number,
): Promise<{ home: number; away: number }[]> {
	const leagueFixtures = await loadCupLeagueFixtures(tx, gameId, seasonNo);
	const kickoffAt = cupKickoff(leagueFixtures, round);
	let competitionSeasonId: number;
	if (round === 1) {
		const dayOf = (d: Date) => d.toISOString().slice(0, 10);
		competitionSeasonId = await ensureCupCompetition(tx, gameId, seasonNo, {
			startsOn: dayOf(kickoffAt),
			endsOn: dayOf(cupKickoff(leagueFixtures, LEAGUE_CUP_ROUNDS)),
		});
	} else {
		const id = await loadCupCompetitionId(tx, gameId, seasonNo);
		if (id === null) {
			throw new Error(
				`cup: game ${gameId} season ${seasonNo} has no cup before round ${round}`,
			);
		}
		competitionSeasonId = id;
	}
	const matches = cupRoundMatches({
		gameId,
		seasonNo,
		round,
		clubsByTier: cupClubsByTier(leagueFixtures),
		previous:
			round === 1
				? []
				: await loadCupResults(
						tx,
						gameId,
						seasonNo,
						competitionSeasonId,
						round - 1,
					),
		kickoffAt,
	});
	await tx
		.insert(fixture)
		.values(
			matches.map((m) => ({
				sourceKey: m.sourceKey,
				competitionSeasonId,
				round: m.round,
				kickoffAt: m.kickoffAt,
				status: "NS",
				homeClubId: m.home,
				awayClubId: m.away,
			})),
		)
		.onConflictDoNothing({ target: fixture.sourceKey });
	// The draw is deterministic (seed of game, season and round, results of the round before), so
	// on a repeat these are the pairs already stored.
	return matches.map((m) => ({ home: m.home, away: m.away }));
}

/** A cup match of the current season with the clubs' names and its result (null = not played). */
export type CupMatchRow = {
	fixtureId: number;
	round: number;
	kickoffAt: Date;
	homeClubId: number;
	awayClubId: number;
	homeName: string;
	awayName: string;
	/** League (api id) of the home club in the game's season; null when none is found. */
	homeLeagueApiId: number | null;
	awayLeagueApiId: number | null;
	result: {
		/** Goals after 90 or 120 minutes, without the shootout. */
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		penalties?: { home: number; away: number };
	} | null;
};

/** Every drawn match of the cup of a game's season with its result (round screen), by round. */
export async function loadCupMatches(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<CupMatchRow[]> {
	const rows = await db.execute<{
		fixture_id: number;
		round: number;
		kickoff_at: Date | string;
		home_club_id: number;
		away_club_id: number;
		home_name: string;
		away_name: string;
		home_league: number | null;
		away_league: number | null;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`with league_club as (
				select distinct x.club_id, cs.league_api_id
				from dugout_game_competition lc
				join dugout_competition_season cs on cs.id = lc.competition_season_id
				join dugout_fixture lf on lf.competition_season_id = lc.competition_season_id
				cross join lateral (values (lf.home_club_id), (lf.away_club_id)) x(club_id)
				where lc.game_id = ${gameId} and lc.season_no = ${seasonNo} and lc.stage = 'league'
					and lc.tier between 1 and ${CUP_LEAGUE_TIERS})
			select f.id as fixture_id, f.round, f.kickoff_at, f.home_club_id, f.away_club_id,
				h.name as home_name, a.name as away_name,
				hl.league_api_id as home_league, al.league_api_id as away_league,
				r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join league_club hl on hl.club_id = f.home_club_id
			left join league_club al on al.club_id = f.away_club_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
			order by f.round, f.id`,
	);
	return rows.map((r) => ({
		fixtureId: r.fixture_id,
		round: r.round,
		kickoffAt: new Date(r.kickoff_at),
		homeClubId: r.home_club_id,
		awayClubId: r.away_club_id,
		homeName: r.home_name,
		awayName: r.away_name,
		homeLeagueApiId: r.home_league,
		awayLeagueApiId: r.away_league,
		result:
			r.home_goals !== null && r.away_goals !== null
				? {
						homeGoals: r.home_goals,
						awayGoals: r.away_goals,
						extraTime: r.extra_time ?? false,
						...(r.home_pens !== null && r.away_pens !== null
							? { penalties: { home: r.home_pens, away: r.away_pens } }
							: {}),
					}
				: null,
	}));
}

/** Goals of the game's cup competition in one season with the scorer's name (null scorer = unknown). */
export async function loadCupGoals(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<StandingsGoal[]> {
	const rows = await db.execute<{
		fixture_id: number;
		minute: number;
		side: "home" | "away";
		player_id: number | null;
		player_name: string | null;
	}>(
		sql`select g.fixture_id, g.minute, g.side, g.player_id, p.name as player_name
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_goal g on g.fixture_id = f.id
				and g.game_id = gc.game_id and g.season_no = gc.season_no
			left join dugout_player p on p.id = g.player_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
			order by g.fixture_id, g.seq`,
	);
	return rows.map((r) => ({
		fixtureId: r.fixture_id,
		minute: r.minute,
		side: r.side,
		playerId: r.player_id,
		playerName: r.player_name,
	}));
}

/** A club of a cup final with its name. */
export type CupFinalClub = { clubId: number; name: string };

/** The final (round 7) of a season's cup with its result, as the summary and the dashboards read it. */
export type CupFinal = {
	seasonNo: number;
	fixtureId: number;
	home: CupFinalClub;
	away: CupFinalClub;
	/** Goals after 90 or 120 minutes, extra time and the shootout; null = not played. */
	result: {
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		homePens: number | null;
		awayPens: number | null;
	} | null;
};

/** Club id of the winner of a cup final (cupWinner); null before it is played. */
export function cupFinalWinner(final: CupFinal): number | null {
	const r = final.result;
	if (!r) return null;
	return cupWinner({
		home: final.home.clubId,
		away: final.away.clubId,
		homeGoals: r.homeGoals,
		awayGoals: r.awayGoals,
		...(r.homePens !== null && r.awayPens !== null
			? { penalties: { home: r.homePens, away: r.awayPens } }
			: {}),
	});
}

/**
 * The trophy bonus of a played cup final: the winner club's current coach (seats as loadSeats
 * reads them: employed coaches only) and cupBonus of the tier of the club's league in that season.
 * Null before the final is played or when the winner has no coach; throws for a winner without a
 * league tier (the cup is played by the clubs of tiers 1-4 only).
 */
export function cupTrophyBonus(
	final: CupFinal,
	seats: readonly { coachId: number; clubId: number; tier: number | null }[],
): { coachId: number; clubId: number; cupDelta: number } | null {
	const winner = cupFinalWinner(final);
	if (winner === null) return null;
	const seat = seats.find((s) => s.clubId === winner);
	if (!seat) return null;
	if (seat.tier === null) {
		throw new Error(`cup: winner ${winner} has no league in the season`);
	}
	return {
		coachId: seat.coachId,
		clubId: winner,
		cupDelta: cupBonus(seat.tier, LEAGUE_CUP_ID),
	};
}

/** The cup finals of a game (every season, or only `seasonNo`), with their results; by season. */
export async function loadCupFinals(
	db: DbOrTx,
	gameId: number,
	seasonNo?: number,
): Promise<CupFinal[]> {
	const rows = await db.execute<{
		season_no: number;
		fixture_id: number;
		home_club_id: number;
		home_name: string;
		away_club_id: number;
		away_name: string;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select gc.season_no, f.id as fixture_id, f.home_club_id, h.name as home_name,
				f.away_club_id, a.name as away_name, r.home_goals, r.away_goals, r.extra_time,
				r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				and f.round = ${LEAGUE_CUP_ROUNDS}
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.stage = 'cup'
				and (${seasonNo ?? null}::int is null or gc.season_no = ${seasonNo ?? null}::int)
			order by gc.season_no, f.id`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		fixtureId: r.fixture_id,
		home: { clubId: r.home_club_id, name: r.home_name },
		away: { clubId: r.away_club_id, name: r.away_name },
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
	}));
}

/**
 * The trophy bonus of season `seasonNo`, in the transaction of the step write that leaves the cup
 * final's position (after its result is written): cup_delta = cupTrophyBonus on the season row of
 * the winner club's current coach with that club. Like the goal and move bonuses it lives on that
 * row only (a coach without one gets none). Returns the number of rows changed; 0 on a repeated call (the value is already stored).
 */
export async function awardCupBonus(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	seats: readonly { coachId: number; clubId: number; tier: number | null }[],
): Promise<number> {
	const [final] = await loadCupFinals(tx, gameId, seasonNo);
	if (!final) {
		throw new Error(`cup: game ${gameId} season ${seasonNo} has no final`);
	}
	const bonus = cupTrophyBonus(final, seats);
	if (!bonus) return 0;
	const updated = await tx.execute(
		sql`update dugout_game_coach_season set cup_delta = ${bonus.cupDelta}::float8
			where game_id = ${gameId} and season_no = ${seasonNo} and coach_id = ${bonus.coachId}
				and club_id = ${bonus.clubId} and cup_delta is distinct from ${bonus.cupDelta}::float8
			returning coach_id`,
	);
	return updated.length;
}
