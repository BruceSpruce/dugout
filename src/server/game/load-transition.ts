// DB layer of the end of a season: the season's matches with the game's results, the competitions
// of a game (play-offs, the leagues of the next season) and the play-off matches. Thin SQL; the
// logic lives in transition.ts.

import { sql } from "drizzle-orm";

import { CAREER_LEAGUES, careerLeagueOf } from "~/engine/career-leagues";
import { isSingleFinal } from "~/engine/world-calendar";
import { POOL_SEASON } from "~/import/world/england";
import {
	competitionSeason,
	fixture,
	gameCompetition,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import {
	type ClubRef,
	finalMatchOf,
	finalTables,
	type LeagueFixture,
	type MatchResult,
	type NewMatch,
	PLAYOFF_LEAGUES,
	type PlayoffMatch,
	type PlayoffSource,
	playoffResultsOf,
	playoffSourceKey,
	type SpanishPlayoffPlan,
	semiFinalMatches,
	spanishFinalPlans,
	spanishInputOf,
	spanishSemiPlans,
	transitionSeed,
} from "./transition";

const WEEK_MS = 7 * 86_400_000;

/** Fixtures per insert statement: a season of the whole world is over 7,000 of them, near the 65k parameter limit. */
const INSERT_CHUNK = 5000;

/** One season of a game: its league matches, play-off matches, results and clubs. */
export type SeasonOutcome = {
	/** League fixtures of the season's league competitions. */
	fixtures: (LeagueFixture & {
		competitionSeasonId: number;
		round: number;
		kickoffAt: Date;
	})[];
	/** The game's results of those fixtures. */
	results: MatchResult[];
	playoffs: (PlayoffMatch & { kickoffAt: Date })[];
	/** Tier per league api id of the season's competitions. */
	tiers: Map<number, number>;
	clubs: ClubRef[];
};

/** The result columns of a play-off match as PlayoffMatch carries them; null = not played. */
function playoffResultOf(r: {
	home_goals: number | null;
	away_goals: number | null;
	extra_time: boolean | null;
	home_pens: number | null;
	away_pens: number | null;
}): PlayoffMatch["result"] {
	if (r.home_goals === null || r.away_goals === null) return null;
	return {
		homeGoals: r.home_goals,
		awayGoals: r.away_goals,
		extraTime: r.extra_time ?? false,
		...(r.home_pens !== null && r.away_pens !== null
			? { penalties: { home: r.home_pens, away: r.away_pens } }
			: {}),
	};
}

/** Every league and play-off match of season `seasonNo` of a game with its result, in one query (no cup). */
export async function loadSeasonOutcome(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<SeasonOutcome> {
	const rows = await db.execute<{
		stage: "league" | "playoff";
		tier: number;
		competition_season_id: number;
		league_api_id: number;
		squad_source: string;
		fixture_id: number;
		round: number;
		kickoff_at: Date | string;
		home_club_id: number;
		away_club_id: number;
		home_name: string;
		away_name: string;
		home_key: string | null;
		away_key: string | null;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select gc.stage, gc.tier, gc.competition_season_id, cs.league_api_id, cs.squad_source,
				f.id as fixture_id, f.round, f.kickoff_at, f.home_club_id, f.away_club_id,
				h.name as home_name, a.name as away_name,
				h.source_key as home_key, a.source_key as away_key,
				r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
				-- The League Cup (tier 1) is neither a league nor a play-off.
				and gc.stage in ('league', 'playoff')
			order by f.id`,
	);
	const outcome: SeasonOutcome = {
		fixtures: [],
		results: [],
		playoffs: [],
		tiers: new Map(),
		clubs: [],
	};
	const clubs = new Map<number, ClubRef>();
	const addClub = (clubId: number, name: string, sourceKey: string | null) => {
		if (!clubs.has(clubId)) clubs.set(clubId, { clubId, name, sourceKey });
	};
	for (const r of rows) {
		addClub(r.home_club_id, r.home_name, r.home_key);
		addClub(r.away_club_id, r.away_name, r.away_key);
		outcome.tiers.set(r.league_api_id, r.tier);
		const match = {
			fixtureId: r.fixture_id,
			leagueApiId: r.league_api_id,
			round: r.round,
			kickoffAt: new Date(r.kickoff_at),
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
		};
		const score =
			r.home_goals === null || r.away_goals === null
				? null
				: { homeGoals: r.home_goals, awayGoals: r.away_goals };
		if (r.stage === "playoff") {
			outcome.playoffs.push({
				...match,
				squadSource: r.squad_source as PlayoffSource,
				result: playoffResultOf(r),
			});
		} else {
			outcome.fixtures.push({
				...match,
				competitionSeasonId: r.competition_season_id,
			});
			if (score) {
				outcome.results.push({ fixtureId: r.fixture_id, ...score });
			}
		}
	}
	outcome.clubs = [...clubs.values()];
	return outcome;
}

/** A played play-off final of one match of a game: its season and match. */
export type PlayoffFinal = PlayoffMatch & { seasonNo: number };

/** The played play-off finals of one match (England) of every season of a game. */
export async function loadPlayoffFinals(
	db: DbOrTx,
	gameId: number,
): Promise<PlayoffFinal[]> {
	const rows = await db.execute<{
		season_no: number;
		league_api_id: number;
		round: number;
		fixture_id: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number;
		away_goals: number;
		extra_time: boolean;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select gc.season_no, cs.league_api_id, f.round, f.id as fixture_id, f.home_club_id, f.away_club_id,
				r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.stage = 'playoff'
				and cs.squad_source = 'game_playoff'
			order by gc.season_no, cs.league_api_id`,
	);
	return rows
		.filter((r) =>
			isSingleFinal(r.round, careerLeagueOf(r.league_api_id).country),
		)
		.map((r) => ({
			seasonNo: r.season_no,
			fixtureId: r.fixture_id,
			leagueApiId: r.league_api_id,
			squadSource: "game_playoff",
			round: r.round,
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
			result: playoffResultOf(r),
		}));
}

/** The play-off matches of one season of a game with the clubs in them. */
export async function loadPlayoffMatches(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<{ matches: SeasonOutcome["playoffs"]; clubs: ClubRef[] }> {
	const rows = await db.execute<{
		league_api_id: number;
		squad_source: string;
		fixture_id: number;
		round: number;
		kickoff_at: Date | string;
		home_club_id: number;
		away_club_id: number;
		home_name: string;
		away_name: string;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select cs.league_api_id, cs.squad_source, f.id as fixture_id, f.round, f.kickoff_at, f.home_club_id,
				f.away_club_id, h.name as home_name, a.name as away_name,
				r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'playoff'
			order by f.id`,
	);
	const clubs = new Map<number, string>();
	const matches = rows.map((r) => {
		clubs.set(r.home_club_id, r.home_name);
		clubs.set(r.away_club_id, r.away_name);
		return {
			fixtureId: r.fixture_id,
			leagueApiId: r.league_api_id,
			squadSource: r.squad_source as PlayoffSource,
			round: r.round,
			kickoffAt: new Date(r.kickoff_at),
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
			result: playoffResultOf(r),
		};
	});
	return {
		matches,
		clubs: [...clubs].map(([clubId, name]) => ({ clubId, name })),
	};
}

/** The leagues of a country of the career, as a Postgres array literal. */
export const leaguesLiteral = (country: string): string =>
	`{${CAREER_LEAGUES.filter((l) => l.country === country)
		.map((l) => l.leagueApiId)
		.join(",")}}`;

/** The last play-off round of a country in a season of a game that has matches; 0 = no play-offs. */
export async function loadLastPlayoffRound(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	country: string,
): Promise<number> {
	const rows = await db.execute<{ last_round: number | null }>(
		sql`select max(f.round) as last_round
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'playoff'
				and cs.league_api_id = any(${leaguesLiteral(country)}::int[])`,
	);
	return rows[0]?.last_round ?? 0;
}

/** What a competition of a game copies from the league's competition of season 1. */
export type LeagueTemplate = {
	name: string;
	country: string | null;
	strengthBeta: number | null;
	logBaseGoals: number | null;
};

/** Per league api id: the league of the game's season 1 (name, country, fitted match model). */
export async function loadLeagueTemplates(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, LeagueTemplate>> {
	const rows = await db.execute<{
		league_api_id: number;
		name: string;
		country: string | null;
		strength_beta: number | null;
		log_base_goals: number | null;
	}>(
		sql`select cs.league_api_id, cs.name, cs.country, cs.strength_beta, cs.log_base_goals
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'`,
	);
	return new Map(
		rows.map((r) => [
			r.league_api_id,
			{
				name: r.name,
				country: r.country,
				strengthBeta: r.strength_beta === null ? null : Number(r.strength_beta),
				logBaseGoals:
					r.log_base_goals === null ? null : Number(r.log_base_goals),
			},
		]),
	);
}

/** A competition of one game with its matches. */
export type GameCompetitionPlan = {
	leagueApiId: number;
	tier: number;
	/** Season of the game the competition belongs to. */
	seasonNo: number;
	stage: "league" | "playoff";
	/** Of stage "playoff": promotion play-off (default) or play-out. */
	squadSource?: PlayoffSource;
	matches: (NewMatch & { kickoffAt: Date; sourceKey: string })[];
};

/** `competition_season.season` of season `seasonNo` of a game (its start year). */
export const yearOf = (seasonNo: number) => POOL_SEASON + seasonNo - 1;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Creates competitions of a game: the competition_season rows (squad_source "game" for a league,
 * "game_playoff" for play-offs, "game_playout" for the one against relegation), their
 * game_competition rows and all their fixtures, in chunks.
 * Rows that exist already are left alone (competitions by their unique key, fixtures by
 * source_key).
 */
export async function insertGameCompetitions(
	tx: DbOrTx,
	gameId: number,
	templates: Map<number, LeagueTemplate>,
	plans: GameCompetitionPlan[],
): Promise<void> {
	const fixtures: (typeof fixture.$inferInsert)[] = [];
	for (const plan of plans) {
		const template = templates.get(plan.leagueApiId);
		if (!template) {
			throw new Error(
				`load-transition: game ${gameId} has no season-1 league ${plan.leagueApiId}`,
			);
		}
		const season = yearOf(plan.seasonNo);
		const squadSource =
			plan.stage === "playoff" ? (plan.squadSource ?? "game_playoff") : "game";
		const days = plan.matches.map((m) => dayOf(m.kickoffAt)).sort();
		const [added] = await tx
			.insert(competitionSeason)
			.values({
				gameId,
				leagueApiId: plan.leagueApiId,
				season,
				squadSource,
				...template,
				startsOn: days[0],
				endsOn: days.at(-1),
			})
			.onConflictDoNothing()
			.returning({ id: competitionSeason.id });
		let id = added?.id;
		if (id === undefined) {
			const [existing] = await tx.execute<{ id: number }>(
				sql`select id from dugout_competition_season
					where game_id = ${gameId} and league_api_id = ${plan.leagueApiId}
						and season = ${season} and squad_source = ${squadSource}`,
			);
			id = existing?.id;
		}
		if (id === undefined) {
			throw new Error(
				`load-transition: competition of league ${plan.leagueApiId} not created`,
			);
		}
		await tx
			.insert(gameCompetition)
			.values({
				gameId,
				seasonNo: plan.seasonNo,
				tier: plan.tier,
				competitionSeasonId: id,
				stage: plan.stage,
			})
			.onConflictDoNothing();
		for (const m of plan.matches) {
			fixtures.push({
				sourceKey: m.sourceKey,
				competitionSeasonId: id,
				round: m.round,
				kickoffAt: m.kickoffAt,
				status: "NS",
				homeClubId: m.home,
				awayClubId: m.away,
			});
		}
	}
	for (let i = 0; i < fixtures.length; i += INSERT_CHUNK) {
		await tx
			.insert(fixture)
			.values(fixtures.slice(i, i + INSERT_CHUNK))
			.onConflictDoNothing({ target: fixture.sourceKey });
	}
}

const lastKickoffOf = (matches: { kickoffAt: Date }[]): number =>
	Math.max(...matches.map((m) => m.kickoffAt.getTime()));

/** The leagues of England with a play-off, in the order their competitions are created. */
const ENGLISH_PLAYOFFS = PLAYOFF_LEAGUES.filter(
	(id) => careerLeagueOf(id).country === "England",
);

/**
 * The first play-off matches of a country (inside the transaction of its last league step, after its
 * results), from the final tables: both legs of the semi-finals, in Spain also those of the
 * play-out, a week apart after the last league match. A repeated call adds nothing; a country that
 * is not in the career has none.
 */
export async function createPlayoffSemis(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	country: string,
): Promise<void> {
	const outcome = await loadSeasonOutcome(tx, gameId, seasonNo);
	await insertPlayoffs(
		tx,
		gameId,
		country === "Spain"
			? spanishSemiCompetitions(gameId, seasonNo, outcome)
			: englishSemiCompetitions(gameId, seasonNo, outcome),
	);
}

/**
 * The finals of a country (inside the transaction of its second legs, after their results), from a
 * week after the second legs. A repeated call adds nothing.
 */
export async function createPlayoffFinals(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	country: string,
): Promise<void> {
	const outcome = await loadSeasonOutcome(tx, gameId, seasonNo);
	await insertPlayoffs(
		tx,
		gameId,
		country === "Spain"
			? spanishFinalCompetitions(gameId, seasonNo, outcome)
			: englishFinalCompetitions(gameId, seasonNo, outcome),
	);
}

async function insertPlayoffs(
	tx: DbOrTx,
	gameId: number,
	plans: GameCompetitionPlan[],
): Promise<void> {
	if (plans.length === 0) return;
	await insertGameCompetitions(
		tx,
		gameId,
		await loadLeagueTemplates(tx, gameId),
		plans,
	);
}

function englishSemiCompetitions(
	gameId: number,
	seasonNo: number,
	outcome: SeasonOutcome,
): GameCompetitionPlan[] {
	const tables = finalTables(outcome.results, outcome.fixtures, outcome.clubs);
	return ENGLISH_PLAYOFFS.flatMap((leagueApiId): GameCompetitionPlan[] => {
		const table = tables.get(leagueApiId);
		const tier = outcome.tiers.get(leagueApiId);
		if (!table || tier === undefined) return [];
		const lastKickoff = lastKickoffOf(
			outcome.fixtures.filter((f) => f.leagueApiId === leagueApiId),
		);
		const matches = semiFinalMatches(
			leagueApiId,
			table.map((r) => r.clubId),
		).map((m) => ({
			...m,
			kickoffAt: new Date(lastKickoff + m.round * WEEK_MS),
			sourceKey: playoffSourceKey(gameId, seasonNo, leagueApiId, m),
		}));
		return [{ leagueApiId, tier, seasonNo, stage: "playoff", matches }];
	});
}

function englishFinalCompetitions(
	gameId: number,
	seasonNo: number,
	outcome: SeasonOutcome,
): GameCompetitionPlan[] {
	return ENGLISH_PLAYOFFS.flatMap((leagueApiId): GameCompetitionPlan[] => {
		const matches = outcome.playoffs.filter(
			(m) => m.leagueApiId === leagueApiId,
		);
		const tier = outcome.tiers.get(leagueApiId);
		if (matches.length === 0 || tier === undefined) return [];
		const final = finalMatchOf(matches);
		const lastKickoff = lastKickoffOf(
			matches.filter((m) => m.round < final.round),
		);
		return [
			{
				leagueApiId,
				tier,
				seasonNo,
				stage: "playoff",
				matches: [
					{
						...final,
						kickoffAt: new Date(lastKickoff + WEEK_MS),
						sourceKey: playoffSourceKey(gameId, seasonNo, leagueApiId, final),
					},
				],
			},
		];
	});
}

/** Spain's rules of the season, from its final tables; null for a career without Spain. */
const spainOf = (gameId: number, seasonNo: number, outcome: SeasonOutcome) =>
	spanishInputOf(
		finalTables(outcome.results, outcome.fixtures, outcome.clubs),
		outcome.clubs,
		transitionSeed(gameId, seasonNo),
	);

/**
 * The competitions of Spanish plans. Their first round is a week after the last match of `before`
 * in the same tier: a tie can join clubs of several leagues of it.
 */
function spanishCompetitions(
	gameId: number,
	seasonNo: number,
	plans: SpanishPlayoffPlan[],
	before: { leagueApiId: number; kickoffAt: Date }[],
): GameCompetitionPlan[] {
	return plans.map(({ leagueApiId, squadSource, matches }) => {
		const { country, tier } = careerLeagueOf(leagueApiId);
		const lastKickoff = lastKickoffOf(
			before.filter((m) => {
				const league = careerLeagueOf(m.leagueApiId);
				return league.country === country && league.tier === tier;
			}),
		);
		const firstRound = Math.min(...matches.map((m) => m.round));
		return {
			leagueApiId,
			tier,
			seasonNo,
			stage: "playoff",
			squadSource,
			matches: matches.map((m) => ({
				round: m.round,
				home: m.home,
				away: m.away,
				kickoffAt: new Date(lastKickoff + (m.round - firstRound + 1) * WEEK_MS),
				sourceKey: playoffSourceKey(
					gameId,
					seasonNo,
					leagueApiId,
					m,
					squadSource,
				),
			})),
		};
	});
}

/** Pure part of createPlayoffSemis for Spain. */
export function spanishSemiCompetitions(
	gameId: number,
	seasonNo: number,
	outcome: SeasonOutcome,
): GameCompetitionPlan[] {
	const input = spainOf(gameId, seasonNo, outcome);
	if (!input) return [];
	return spanishCompetitions(
		gameId,
		seasonNo,
		spanishSemiPlans(input),
		outcome.fixtures,
	);
}

/** Pure part of createPlayoffFinals for Spain. */
export function spanishFinalCompetitions(
	gameId: number,
	seasonNo: number,
	outcome: SeasonOutcome,
): GameCompetitionPlan[] {
	const input = spainOf(gameId, seasonNo, outcome);
	if (!input) return [];
	return spanishCompetitions(
		gameId,
		seasonNo,
		spanishFinalPlans(input, playoffResultsOf(outcome.playoffs)),
		outcome.playoffs.filter(
			(m) => m.squadSource === "game_playoff" && m.round <= 2,
		),
	);
}
