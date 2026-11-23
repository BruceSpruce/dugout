// Round screen model: pure function, no DB. Uses only the game's own results.

import type { LiveChange } from "~/engine/live-match";
import { roundAtStep, WORLD_STEPS } from "~/engine/world-calendar";
import { type ZoneKind, zonesFor } from "./league-zones";
import { aiTakeover, type LiveStatus } from "./match-flow";
import { seasonSummary } from "./season-summary";
import {
	buildStandings,
	type Standings,
	type StandingsGoal,
} from "./standings";

/** A world competition of the season (a league tab). */
export type RoundScreenTab = {
	competitionSeasonId: number;
	leagueApiId: number;
	tier: number;
};

/** Another world league shown in the table and the last results instead of the user's. */
export type LeagueViewInput = {
	competitionSeasonId: number;
	leagueApiId: number;
	totalRounds: number;
	clubs: RoundScreenInput["clubs"];
	fixtures: RoundScreenInput["fixtures"];
	/** Results of the current season of this league only. */
	results: RoundScreenInput["results"];
	goals: StandingsGoal[];
};

export type RoundScreenInput = {
	clubId: number;
	/** Competition season of the user's league. */
	competitionSeasonId: number;
	/** World competitions of the current season, by tier (the league tabs). */
	competitions: RoundScreenTab[];
	/** The league picked in the tabs when it is not the user's; null = the user's league. */
	view: LeagueViewInput | null;
	/** Current season of the game; `results` are of this season only. */
	seasonNo: number;
	/** World step of the game (dugout_game.current_round, 1..WORLD_STEPS). */
	currentStep: number;
	/** Round of the user's league at that step: its first round not played yet (roundAtStep). */
	currentRound: number;
	totalRounds: number;
	/** League of the game's competition season (table zones). */
	leagueApiId: number;
	clubs: {
		clubId: number;
		name: string;
		code?: string | null;
		logoUrl?: string | null;
	}[];
	fixtures: {
		fixtureId: number;
		round: number;
		kickoffAt: Date;
		homeClubId: number;
		awayClubId: number;
	}[];
	results: { fixtureId: number; homeGoals: number; awayGoals: number }[];
	/** Goals of the current season (game_goal); old rounds may have none. */
	goals: StandingsGoal[];
	/**
	 * Results of season seasonNo - 1; loaded only for step 1 of a season > 1 before any
	 * current-season result exists (empty otherwise).
	 */
	previousSeasonResults: {
		fixtureId: number;
		homeGoals: number;
		awayGoals: number;
	}[];
	/** The game's game_live_match row (only what the screen needs); null when none. */
	liveMatch: {
		status: LiveStatus;
		seasonNo: number;
		round: number;
		fixtureId: number;
		changes: LiveChange[];
		/** Game result of the row's fixture in the row's season; null when not written. */
		result: { homeGoals: number; awayGoals: number } | null;
	} | null;
};

export type RoundScreen = {
	clubId: number;
	/** League tabs (the season's world competitions, by tier); `own` = the user's league. */
	tabs: (RoundScreenTab & { own: boolean })[];
	/** The league of the table and the last results; `own` = the user's league. */
	league: { competitionSeasonId: number; leagueApiId: number; own: boolean };
	/** Club highlighted in the table: the user's in his league, none in another one. */
	highlightClubId: number | null;
	clubName: string;
	seasonNo: number;
	round: number;
	totalRounds: number;
	nextMatch: {
		fixtureId: number;
		opponent: string;
		home: boolean;
		kickoffAt: Date;
		round: number;
	} | null;
	/** Every tab and filter of the shown league's table (flashscore layout). */
	standings: Standings;
	/** Zone per table position of the shown league (index 0 = position 1). */
	zones: (ZoneKind | null)[];
	/** The shown league's last round played before the current world step. */
	previousRound: {
		round: number;
		matches: {
			home: string;
			away: string;
			homeGoals: number;
			awayGoals: number;
		}[];
	} | null;
	/** The user's match of the previous round was played out by the AI (exit or abandoned). */
	aiFinished: {
		home: string;
		away: string;
		score: { home: number; away: number };
		fromMinute: number;
	} | null;
	/** Step 1 of a season > 1, before its matches: the season just completed. */
	lastSeason: { seasonNo: number; champion: string; position: number } | null;
};

export function buildRoundScreen(input: RoundScreenInput): RoundScreen {
	const { clubId, currentRound, totalRounds, clubs, fixtures, results } = input;
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;
	const fixtureById = new Map(fixtures.map((f) => [f.fixtureId, f]));

	const withFixtures = (rs: RoundScreenInput["results"]) =>
		rs.flatMap((r) => {
			const f = fixtureById.get(r.fixtureId);
			return f
				? [
						{
							fixtureId: f.fixtureId,
							round: f.round,
							homeClubId: f.homeClubId,
							awayClubId: f.awayClubId,
							homeGoals: r.homeGoals,
							awayGoals: r.awayGoals,
						},
					]
				: [];
		});

	const lastSeasonNo = input.seasonNo - 1;
	const last =
		lastSeasonNo >= 1 && input.currentStep === 1 && results.length === 0
			? seasonSummary({
					seasonNo: lastSeasonNo,
					clubs,
					results: withFixtures(input.previousSeasonResults),
					userClubId: clubId,
				})
			: null;

	const next = fixtures
		.filter(
			(f) =>
				f.round >= currentRound &&
				f.round <= totalRounds &&
				(f.homeClubId === clubId || f.awayClubId === clubId),
		)
		.sort(
			(a, b) =>
				a.round - b.round || a.kickoffAt.getTime() - b.kickoffAt.getTime(),
		)[0];

	const view = input.view;
	const shown = view
		? leagueScreen(view, roundOf(input.currentStep, view.totalRounds))
		: leagueScreen(
				{
					leagueApiId: input.leagueApiId,
					totalRounds,
					clubs,
					fixtures,
					results,
					goals: input.goals,
				},
				currentRound,
			);
	return {
		aiFinished: aiFinishedOf(input, nameOf),
		clubId,
		tabs: input.competitions.map((c) => ({
			...c,
			own: c.competitionSeasonId === input.competitionSeasonId,
		})),
		league: view
			? {
					competitionSeasonId: view.competitionSeasonId,
					leagueApiId: view.leagueApiId,
					own: false,
				}
			: {
					competitionSeasonId: input.competitionSeasonId,
					leagueApiId: input.leagueApiId,
					own: true,
				},
		highlightClubId: view ? null : clubId,
		clubName: nameOf(clubId),
		seasonNo: input.seasonNo,
		round: currentRound,
		totalRounds,
		nextMatch: next
			? {
					fixtureId: next.fixtureId,
					opponent: nameOf(
						next.homeClubId === clubId ? next.awayClubId : next.homeClubId,
					),
					home: next.homeClubId === clubId,
					kickoffAt: next.kickoffAt,
					round: next.round,
				}
			: null,
		...shown,
		lastSeason: last
			? {
					seasonNo: last.seasonNo,
					champion: last.champion,
					position: last.user.position,
				}
			: null,
	};
}

/** The current round of a league at a world step; 1 for a league without fixtures. */
function roundOf(step: number, totalRounds: number): number {
	return totalRounds >= 1 && totalRounds <= WORLD_STEPS
		? roundAtStep(step, totalRounds)
		: 1;
}

type LeagueData = Omit<LeagueViewInput, "competitionSeasonId">;

/** Table, zones and the last played round of one league whose current round is `currentRound`. */
function leagueScreen(
	league: LeagueData,
	currentRound: number,
): Pick<RoundScreen, "standings" | "zones" | "previousRound"> {
	const names = new Map(league.clubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;
	const fixtureById = new Map(league.fixtures.map((f) => [f.fixtureId, f]));
	const previous = currentRound - 1;
	return {
		standings: buildStandings({
			clubs: league.clubs.map((c) => ({
				clubId: c.clubId,
				name: c.name,
				code: c.code ?? null,
				logoUrl: c.logoUrl ?? null,
			})),
			fixtures: league.fixtures,
			results: league.results,
			goals: league.goals,
			nextFixtures: unplayed(league),
		}),
		zones: zonesFor(league.leagueApiId, league.clubs.length),
		previousRound:
			previous >= 1
				? {
						round: previous,
						matches: league.results.flatMap((r) => {
							const f = fixtureById.get(r.fixtureId);
							return f && f.round === previous
								? [
										{
											home: nameOf(f.homeClubId),
											away: nameOf(f.awayClubId),
											homeGoals: r.homeGoals,
											awayGoals: r.awayGoals,
										},
									]
								: [];
						}),
					}
				: null,
	};
}

/** Unplayed fixtures of the season in play order (each club's first one drives the "?"). */
function unplayed(
	input: Pick<LeagueData, "results" | "fixtures" | "totalRounds">,
) {
	const played = new Set(input.results.map((r) => r.fixtureId));
	return input.fixtures
		.filter((f) => !played.has(f.fixtureId) && f.round <= input.totalRounds)
		.sort(
			(a, b) =>
				a.round - b.round || a.kickoffAt.getTime() - b.kickoffAt.getTime(),
		);
}

function aiFinishedOf(
	input: RoundScreenInput,
	nameOf: (clubId: number) => string,
): RoundScreen["aiFinished"] {
	const live = input.liveMatch;
	// The live row's step is the step before the game's: step 1 of a later season follows the
	// last world step of the one before.
	const previous =
		input.currentStep > 1
			? { seasonNo: input.seasonNo, round: input.currentStep - 1 }
			: { seasonNo: input.seasonNo - 1, round: WORLD_STEPS };
	if (
		live?.status !== "finished" ||
		previous.seasonNo < 1 ||
		live.seasonNo !== previous.seasonNo ||
		live.round !== previous.round
	) {
		return null;
	}
	const fromMinute = aiTakeover(live.changes);
	if (fromMinute === null) return null;
	const f = input.fixtures.find((x) => x.fixtureId === live.fixtureId);
	// From the row's own season: `results` hold only the current season.
	const r = live.result;
	if (!f || !r) return null;
	return {
		home: nameOf(f.homeClubId),
		away: nameOf(f.awayClubId),
		score: { home: r.homeGoals, away: r.awayGoals },
		fromMinute,
	};
}
