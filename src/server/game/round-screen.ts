// Round screen model: pure function, no DB. Uses only the game's own results.

import type { LiveChange } from "~/engine/live-match";
import { WORLD_STEPS } from "~/engine/world-calendar";
import { type ZoneKind, zonesFor } from "./league-zones";
import { aiTakeover, type LiveStatus } from "./match-flow";
import { seasonSummary } from "./season-summary";
import {
	buildStandings,
	type Standings,
	type StandingsGoal,
} from "./standings";

export type RoundScreenInput = {
	clubId: number;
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
	/** Every tab and filter of the league table (flashscore layout). */
	standings: Standings;
	/** Zone per table position (index 0 = position 1). */
	zones: (ZoneKind | null)[];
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
	const played = withFixtures(results);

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

	const previous = currentRound - 1;
	return {
		aiFinished: aiFinishedOf(input, nameOf),
		clubId,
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
		standings: buildStandings({
			clubs: clubs.map((c) => ({
				clubId: c.clubId,
				name: c.name,
				code: c.code ?? null,
				logoUrl: c.logoUrl ?? null,
			})),
			fixtures,
			results,
			goals: input.goals,
			nextFixtures: unplayed(input),
		}),
		zones: zonesFor(input.leagueApiId, clubs.length),
		previousRound:
			previous >= 1
				? {
						round: previous,
						matches: played
							.filter((p) => p.round === previous)
							.map((p) => ({
								home: nameOf(p.homeClubId),
								away: nameOf(p.awayClubId),
								homeGoals: p.homeGoals,
								awayGoals: p.awayGoals,
							})),
					}
				: null,
		lastSeason: last
			? {
					seasonNo: last.seasonNo,
					champion: last.champion,
					position: last.user.position,
				}
			: null,
	};
}

/** Unplayed fixtures of the season in play order (each club's first one drives the "?"). */
function unplayed(input: RoundScreenInput) {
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
