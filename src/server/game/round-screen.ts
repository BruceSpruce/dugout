// Round screen model: pure function, no DB. Uses only the game's own results.

import type { LiveChange } from "~/engine/live-match";
import {
	PLAYOFF_ROUNDS,
	playoffRoundOf,
	roundAtStep,
	WORLD_STEPS,
} from "~/engine/world-calendar";
import { type ZoneKind, zonesFor } from "./league-zones";
import { aiTakeover, type LiveStatus } from "./match-flow";
import { type SummaryPlayoff, summaryPlayoffs } from "./season-summary";
import {
	buildStandings,
	type Standings,
	type StandingsGoal,
} from "./standings";
import type { PlayoffMatch } from "./transition";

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
	/** World step of the game (dugout_game.current_round, 1..SEASON_END_STEP). */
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
	/** Play-off matches of the current season in every league (none before step 47). */
	playoffs: (PlayoffMatch & { kickoffAt: Date })[];
	/** The clubs of those matches. */
	playoffClubs: { clubId: number; name: string }[];
	/**
	 * Last play-off round with matches in season seasonNo - 1; 0 = it ended with the league.
	 * Loaded only for step 1 of a season > 1.
	 */
	previousPlayoffRound: number;
	/** The game's game_live_match row (only what the screen needs); null when none. */
	liveMatch: {
		status: LiveStatus;
		seasonNo: number;
		round: number;
		fixtureId: number;
		changes: LiveChange[];
		/** Game result of the row's fixture in the row's season; null when not written. */
		result: {
			home: string;
			away: string;
			homeGoals: number;
			awayGoals: number;
		} | null;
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
	/** World step of the game: 1..46 league, 47..49 play-offs, 50 season finished. */
	step: number;
	round: number;
	totalRounds: number;
	/**
	 * The user's next match: of his league up to step 46, of the current play-off stage in steps
	 * 47..49 (null = he does not play in it); null at the season end.
	 */
	nextMatch: {
		fixtureId: number;
		opponent: string;
		home: boolean;
		/** Neutral pitch (play-off final): `home` is only the order of the clubs. */
		neutral: boolean;
		kickoffAt: Date;
		/** League round; in the play-offs the play-off round. */
		round: number;
	} | null;
	/** The play-off stage of steps 47..49 with every league's ladder; null otherwise. */
	playoffs: { stage: PlayoffStage; ladders: SummaryPlayoff[] } | null;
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
	/**
	 * Steps 48..50: the matches of the play-off stage before the current one (semi-final first legs,
	 * second legs, finals) per league, in place of `previousRound`; null in other steps and when
	 * that stage has no matches (a season without play-offs).
	 */
	previousPlayoff: {
		stage: PlayoffStage;
		leagues: {
			leagueApiId: number;
			matches: {
				home: string;
				away: string;
				homeGoals: number;
				awayGoals: number;
				extraTime: boolean;
				penalties?: { home: number; away: number };
			}[];
		}[];
	} | null;
	/** The user's match of the previous round was played out by the AI (exit or abandoned). */
	aiFinished: {
		home: string;
		away: string;
		score: { home: number; away: number };
		fromMinute: number;
	} | null;
};

/** The play-off rounds in order: both semi-final legs and the final (`round.playoffs.stage.*`). */
const PLAYOFF_STAGES = ["semi1", "semi2", "final"] as const;
export type PlayoffStage = (typeof PLAYOFF_STAGES)[number];

export function buildRoundScreen(input: RoundScreenInput): RoundScreen {
	const { clubId, currentRound, totalRounds, clubs, fixtures, results } = input;
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;

	const playoffRound = playoffRoundOf(input.currentStep);
	const stage =
		playoffRound === null ? undefined : PLAYOFF_STAGES[playoffRound - 1];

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
		aiFinished: aiFinishedOf(input),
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
		step: input.currentStep,
		round: currentRound,
		totalRounds,
		nextMatch:
			playoffRound === null
				? nextLeagueMatch(input, nameOf)
				: nextPlayoffMatch(input, playoffRound),
		previousPlayoff: previousPlayoffOf(input),
		playoffs: stage
			? {
					stage,
					ladders: summaryPlayoffs(input.playoffs, input.playoffClubs),
				}
			: null,
		...shown,
	};
}

/**
 * The play-off stage before the current world step (48 -> round 1, 49 -> 2, 50 -> 3) with its
 * played matches per league; null before step 48 or when that stage has none.
 */
function previousPlayoffOf(
	input: RoundScreenInput,
): RoundScreen["previousPlayoff"] {
	const round = input.currentStep - WORLD_STEPS - 1;
	const stage = PLAYOFF_STAGES[round - 1];
	if (round < 1 || round > PLAYOFF_ROUNDS || !stage) return null;
	const names = new Map(input.playoffClubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;
	const leagues = new Map<
		number,
		NonNullable<RoundScreen["previousPlayoff"]>["leagues"][number]["matches"]
	>();
	for (const m of [...input.playoffs].sort(
		(a, b) => a.fixtureId - b.fixtureId,
	)) {
		if (m.round !== round || !m.result) continue;
		const list = leagues.get(m.leagueApiId) ?? [];
		list.push({
			home: nameOf(m.homeClubId),
			away: nameOf(m.awayClubId),
			homeGoals: m.result.homeGoals,
			awayGoals: m.result.awayGoals,
			extraTime: m.result.extraTime,
			...(m.result.penalties ? { penalties: m.result.penalties } : {}),
		});
		leagues.set(m.leagueApiId, list);
	}
	if (leagues.size === 0) return null;
	return {
		stage,
		leagues: [...leagues]
			.sort(([a], [b]) => a - b)
			.map(([leagueApiId, matches]) => ({ leagueApiId, matches })),
	};
}

/** The user's first league match from the current round on; null after the last one. */
function nextLeagueMatch(
	input: RoundScreenInput,
	nameOf: (clubId: number) => string,
): RoundScreen["nextMatch"] {
	const { clubId, currentRound, totalRounds } = input;
	if (input.currentStep > WORLD_STEPS) return null;
	const next = input.fixtures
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
	if (!next) return null;
	const home = next.homeClubId === clubId;
	return {
		fixtureId: next.fixtureId,
		opponent: nameOf(home ? next.awayClubId : next.homeClubId),
		home,
		neutral: false,
		kickoffAt: next.kickoffAt,
		round: next.round,
	};
}

/** The user's unplayed match of play-off round `round`; null when he has none there. */
function nextPlayoffMatch(
	input: RoundScreenInput,
	round: number,
): RoundScreen["nextMatch"] {
	const { clubId } = input;
	const next = input.playoffs.find(
		(m) =>
			m.round === round &&
			!m.result &&
			(m.homeClubId === clubId || m.awayClubId === clubId),
	);
	if (!next) return null;
	const home = next.homeClubId === clubId;
	const opponentId = home ? next.awayClubId : next.homeClubId;
	return {
		fixtureId: next.fixtureId,
		opponent:
			input.playoffClubs.find((c) => c.clubId === opponentId)?.name ??
			`#${opponentId}`,
		home,
		neutral: round === PLAYOFF_ROUNDS,
		kickoffAt: next.kickoffAt,
		round,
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

function aiFinishedOf(input: RoundScreenInput): RoundScreen["aiFinished"] {
	const live = input.liveMatch;
	// The live row's step is the step before the game's: step 1 of a later season follows the
	// last step of the one before (its final, or the last league step without play-offs).
	const previous =
		input.currentStep > 1
			? { seasonNo: input.seasonNo, round: input.currentStep - 1 }
			: {
					seasonNo: input.seasonNo - 1,
					round: WORLD_STEPS + input.previousPlayoffRound,
				};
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
	// From the row's own season and stage: `fixtures` hold only the current league.
	const r = live.result;
	if (!r) return null;
	return {
		home: r.home,
		away: r.away,
		score: { home: r.homeGoals, away: r.awayGoals },
		fromMinute,
	};
}
