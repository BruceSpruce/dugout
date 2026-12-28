// Round screen model: pure function, no DB. Uses only the game's own results.

import { type CareerCountry, careerLeagueOf } from "~/engine/career-leagues";
import { CUP_RULES, shownCupAt } from "~/engine/cups";
import type { LiveChange } from "~/engine/live-match";
import {
	CALENDAR,
	type CupId,
	isSingleFinal,
	isSummerPosition,
	lastLeagueStepOf,
	type PlayoffStage,
	playoffStageOf,
	revealPosition,
	roundAtStep,
	SEASON_START_POSITION,
} from "~/engine/world-calendar";
import type { CupMatchRow } from "./cup";
import { drawKey } from "./inbox-model";
import type { RatingInput } from "./league-ratings";
import { type ZoneKind, zonesFor } from "./league-zones";
import { aiTakeover, type LiveStatus } from "./match-flow";
import { type SummaryPlayoff, summaryPlayoffs } from "./season-summary";
import {
	buildStandings,
	type Standings,
	type StandingsGoal,
} from "./standings";
import type { PlayoffMatch, PlayoffSource } from "./transition";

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
	/** Rating totals per player of this league season. */
	ratings?: RatingInput[];
};

export type RoundScreenInput = {
	/** The human's club; null while he is unemployed (no own matches, the shown league is his last club's). */
	clubId: number | null;
	/** The human coach (dugout_game_coach.id, name): the header links to his dashboard. */
	coach: { coachId: number; name: string };
	/** Competition season of the user's league. */
	competitionSeasonId: number;
	/** World competitions of the current season, by country, then tier (the league tabs). */
	competitions: RoundScreenTab[];
	/** The league picked in the tabs when it is not the user's; null = the user's league. */
	view: LeagueViewInput | null;
	/** Current season of the game; `results` are of this season only. */
	seasonNo: number;
	/** Position of the game (dugout_game.current_round, see CALENDAR). */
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
		country?: string | null;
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
	/** Rating totals per player of the user's league in the current season. */
	ratings?: RatingInput[];
	/** Play-off matches of the current season in every league (none before the first play-off position). */
	playoffs: (PlayoffMatch & { kickoffAt: Date })[];
	/** The clubs of those matches. */
	playoffClubs: { clubId: number; name: string }[];
	/** Drawn cup matches of the current season (every cup) with their results (none before a round 1). */
	cupMatches: CupMatchRow[];
	/** Draws the user has not seen yet (loadPendingDraws, drawKey); missing = none. */
	pendingDraws?: ReadonlySet<string>;
	/**
	 * Last play-off round with matches in season seasonNo - 1; 0 = it ended with the league.
	 * Loaded only for the first positions (isSummerPosition) of a season > 1.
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
	/** Null while the user is unemployed. */
	clubId: number | null;
	/** League tabs (the season's world competitions, by country, then tier); `own` = the user's league. */
	tabs: (RoundScreenTab & { country: CareerCountry; own: boolean })[];
	/** The league of the table and the last results; `own` = the user's league. */
	league: { competitionSeasonId: number; leagueApiId: number; own: boolean };
	/** Club highlighted in the table: the user's in his league, none in another one. */
	highlightClubId: number | null;
	/** Null while the user is unemployed. */
	clubName: string | null;
	/** The human coach (dugout_game_coach.id, name). */
	coach: { coachId: number; name: string };
	seasonNo: number;
	/** The user's country (of the league the career shows): `step` is read on its calendar. */
	country: CareerCountry;
	/** Position of the game (CALENDAR): league steps, play-offs, season finished. */
	step: number;
	round: number;
	totalRounds: number;
	/**
	 * The user's next match: of his league up to the last league position, of the current play-off
	 * stage at the play-off positions (null = he does not play in it); null at the season end.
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
	/**
	 * The play-offs from their first position to the season end; null otherwise. `stage` = what the
	 * user's country plays at this position (his own match when he has one: it can be the play-out),
	 * null while its league still runs. `ladders` = the play-offs of every country that has them by
	 * now; another country's results only of the positions before this one.
	 */
	playoffs: { stage: PlayoffStage | null; ladders: SummaryPlayoff[] } | null;
	/**
	 * One cup (`cup`, screenCupOf: the cup played at this position, else the cup of the latest cup
	 * position before it, else the next one): `round` = its round played at this position (null at
	 * other positions), `ownFixture` = the user's unplayed match of it (null = he is out or has no
	 * match there), `fixtures` = the matches of that round, `previous` = its last round with results
	 * (aet and penalties). Null before that cup's first round is drawn. `drawPending` = the user has not
	 * seen the draw of that round yet: `ownFixture` is null and `fixtures` empty, its pairs are only in
	 * `rounds`, for the draw window; `out` stays true to the facts.
	 */
	cup: {
		cup: CupId;
		round: number | null;
		drawPending: boolean;
		ownFixture: {
			fixtureId: number;
			opponent: string;
			home: boolean;
			/** The round is played on a neutral pitch (League Cup final, FA Cup semi-final and final). */
			neutral: boolean;
			kickoffAt: Date;
		} | null;
		/** The user lost an earlier round and is not in this one (false: he enters later). */
		out: boolean;
		fixtures: CupMatchView[];
		previous: { round: number; matches: CupMatchView[] } | null;
		/**
		 * Every revealed round (its draw position, CALENDAR.cupDrawPosition, <= the reveal position,
		 * roundRevealPosition), ascending, matches in draw order. A round stored by the step write
		 * after the round before stays out until then.
		 */
		rounds: { round: number; matches: CupMatchView[] }[];
	} | null;
	/**
	 * The cup round played right after the reveal position (roundRevealPosition), when the current
	 * position is a league position: the round drawn one league step before it is played. `matches`
	 * = its drawn matches in draw order ([] = not drawn yet), `ownFixture` = the user's match in it
	 * (null = his club does not play in it, or not drawn yet). Null for a cup of another country than
	 * the user's and for a cup the season does not have (a career from before it, past its round 1).
	 * `drawPending` = the user has not seen the draw yet: `ownFixture` is null and `matches` are only for
	 * the draw window.
	 */
	upcomingCup: {
		cup: CupId;
		round: number;
		drawPending: boolean;
		matches: CupMatchView[];
		ownFixture: {
			opponent: string;
			opponentLeagueApiId: number | null;
			home: boolean;
			/** The round is played on a neutral pitch. */
			neutral: boolean;
			kickoffAt: Date;
		} | null;
	} | null;
	/**
	 * Fixtures of the user's league (not the league shown in the tab) in the current round; only
	 * at a league position, empty at cup and play-off positions (cup ties are in `cup.fixtures`).
	 */
	currentRoundFixtures: {
		fixtureId: number;
		home: { clubId: number; name: string };
		away: { clubId: number; name: string };
		kickoff: Date;
	}[];
	/** Every tab and filter of the shown league's table (flashscore layout). */
	standings: Standings;
	/** Zone per table position of the shown league (index 0 = position 1). */
	zones: (ZoneKind | null)[];
	/**
	 * The shown league's last round played before the current world step. Club ids link/highlight the names;
	 * positions are the clubs' CURRENT places in the overall table (`standings.table.all`), null when a club is not in it.
	 */
	previousRound: {
		round: number;
		matches: {
			home: string;
			away: string;
			homeClubId: number;
			awayClubId: number;
			homePosition: number | null;
			awayPosition: number | null;
			homeGoals: number;
			awayGoals: number;
		}[];
	} | null;
	/**
	 * The positions after a play-off round of the shown league's country: the matches of the play-off stage before the current
	 * one (semi-final first legs, second legs, finals) per competition of that country, in place of `previousRound`; null in
	 * other steps and when that stage has no matches (a season without play-offs).
	 */
	previousPlayoff: {
		stage: PlayoffStage;
		leagues: {
			leagueApiId: number;
			squadSource: PlayoffSource;
			matches: {
				home: string;
				away: string;
				homeClubId: number;
				awayClubId: number;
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

/** A cup match of the round screen. */
export type CupMatchView = {
	fixtureId: number;
	homeClubId: number;
	awayClubId: number;
	home: string;
	away: string;
	result: CupMatchRow["result"];
	/** Second leg: goals of this match's home and away club in the first one; missing = no second leg. */
	firstLeg?: CupMatchRow["firstLeg"];
	homeLeagueApiId: number | null;
	awayLeagueApiId: number | null;
};

/** The play-off matches of one country: the countries play their rounds at other positions. */
const playoffsOf = (input: RoundScreenInput, country: string) =>
	input.playoffs.filter(
		(m) => careerLeagueOf(m.leagueApiId).country === country,
	);

/** The play-offs of the screen (see RoundScreen.playoffs). */
function playoffsAt(input: RoundScreenInput): RoundScreen["playoffs"] {
	if (input.currentStep >= CALENDAR.SEASON_END_POSITION) return null;
	const { clubId, currentStep } = input;
	const country = countryOf(input);
	const round = CALENDAR.playoffRoundOf(currentStep, country);
	const own = playoffsOf(input, country).find(
		(m) =>
			m.round === round &&
			clubId !== null &&
			(m.homeClubId === clubId || m.awayClubId === clubId),
	);
	const stage =
		round === null
			? null
			: playoffStageOf(round, country, own?.squadSource === "game_playout");
	// A country plays in the background of the user's match: nothing of it shows before he is done.
	const revealed = input.playoffs.map((m) => {
		const theirs = careerLeagueOf(m.leagueApiId).country;
		return theirs === country ||
			CALENDAR.positionOfPlayoffRound(m.round, theirs) < currentStep
			? m
			: { ...m, result: null };
	});
	return stage === null && revealed.length === 0
		? null
		: { stage, ladders: summaryPlayoffs(revealed, input.playoffClubs) };
}

/** The user's country: that of the league the career shows. */
const countryOf = (input: Pick<RoundScreenInput, "leagueApiId">) =>
	careerLeagueOf(input.leagueApiId).country;

export function buildRoundScreen(input: RoundScreenInput): RoundScreen {
	const { clubId, currentRound, totalRounds, clubs, fixtures, results } = input;
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;

	const country = countryOf(input);
	const playoffRound = CALENDAR.playoffRoundOf(input.currentStep, country);

	const cup = cupOf(input);
	const view = input.view;
	const shown = view
		? leagueScreen(
				view,
				roundOf(
					input.currentStep,
					view.totalRounds,
					careerLeagueOf(view.leagueApiId).country,
				),
			)
		: leagueScreen(
				{
					leagueApiId: input.leagueApiId,
					totalRounds,
					clubs,
					fixtures,
					results,
					goals: input.goals,
					ratings: input.ratings ?? [],
				},
				currentRound,
			);
	return {
		aiFinished: aiFinishedOf(input),
		clubId,
		tabs: input.competitions.map((c) => ({
			...c,
			country: careerLeagueOf(c.leagueApiId).country,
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
		clubName: clubId === null ? null : nameOf(clubId),
		coach: input.coach,
		seasonNo: input.seasonNo,
		country,
		step: input.currentStep,
		round: currentRound,
		totalRounds,
		cup,
		upcomingCup: upcomingCupOf(input),
		currentRoundFixtures: CALENDAR.isLeaguePosition(input.currentStep, country)
			? fixtures
					.filter((f) => f.round === currentRound)
					.map((f) => ({
						fixtureId: f.fixtureId,
						home: { clubId: f.homeClubId, name: nameOf(f.homeClubId) },
						away: { clubId: f.awayClubId, name: nameOf(f.awayClubId) },
						kickoff: f.kickoffAt,
					}))
			: [],
		nextMatch:
			cup?.round != null
				? cupNextMatch(cup)
				: playoffRound === null
					? nextLeagueMatch(input, nameOf)
					: nextPlayoffMatch(input, playoffRound),
		previousPlayoff: previousPlayoffOf(input),
		playoffs: playoffsAt(input),
		...shown,
	};
}

export const cupViewOf = (m: CupMatchRow): CupMatchView => ({
	fixtureId: m.fixtureId,
	homeClubId: m.homeClubId,
	awayClubId: m.awayClubId,
	home: m.homeName,
	away: m.awayName,
	result: m.result,
	homeLeagueApiId: m.homeLeagueApiId,
	awayLeagueApiId: m.awayLeagueApiId,
	...(m.firstLeg ? { firstLeg: m.firstLeg } : {}),
});

/**
 * The reveal position of the screen (revealPosition): the user's upcoming own league match while
 * he has a club, else the game's position. A league whose calendar cannot reach its next match
 * before a cup round (only short leagues of unit tests; 38 and 46 rounds always can) falls back
 * to the game's position.
 */
export function roundRevealPosition(input: RoundScreenInput): number {
	if (input.clubId === null || input.totalRounds < 1) return input.currentStep;
	try {
		return revealPosition(
			input.currentStep,
			input.totalRounds,
			countryOf(input),
		);
	} catch {
		return input.currentStep;
	}
}

/** Whether the user still has to see the draw of a round. */
const isPending = (input: RoundScreenInput, cup: CupId, round: number) =>
	input.pendingDraws?.has(drawKey(cup, round)) ?? false;

/** The cup round right after the reveal position of a league position (RoundScreen.upcomingCup). */
function upcomingCupOf(input: RoundScreenInput): RoundScreen["upcomingCup"] {
	if (!CALENDAR.isLeaguePosition(input.currentStep, countryOf(input))) {
		return null;
	}
	const at = CALENDAR.cupAt(roundRevealPosition(input) + 1, countryOf(input));
	if (at === null) return null;
	const { clubId } = input;
	const inSeason = input.cupMatches.some((m) => m.cup === at.cup);
	if (at.round > 1 && !inSeason) return null;
	const drawn = input.cupMatches
		.filter((m) => m.cup === at.cup && m.round === at.round)
		.sort((a, b) => a.fixtureId - b.fixtureId);
	const drawPending = drawn.length > 0 && isPending(input, at.cup, at.round);
	const own = drawPending
		? undefined
		: drawn.find(
				(m) =>
					clubId !== null &&
					(m.homeClubId === clubId || m.awayClubId === clubId),
			);
	const home = own?.homeClubId === clubId;
	return {
		cup: at.cup,
		round: at.round,
		drawPending,
		matches: drawn.map(cupViewOf),
		ownFixture: own
			? {
					opponent: home ? own.awayName : own.homeName,
					opponentLeagueApiId: home ? own.awayLeagueApiId : own.homeLeagueApiId,
					home,
					neutral: CUP_RULES[at.cup].kind(at.round).neutral ?? false,
					kickoffAt: own.kickoffAt,
				}
			: null,
	};
}

/**
 * The cup the round screen shows a user of `country` at position `step`: the cup played there
 * (shownCupAt: his country's, else another one, so a cup position always has a round to play); between
 * the cup positions the cup of his country, the one with the latest position before it (its results),
 * else with the next one; when his country has none, another one by the same rule. Only the cups of
 * `inSeason` (those with matches in the season); null without one.
 */
export function screenCupOf(
	step: number,
	country: string,
	inSeason: ReadonlySet<CupId>,
): CupId | null {
	const at = shownCupAt(step, country, inSeason);
	if (at) return at.cup;
	const own = [...inSeason].filter((c) => CUP_RULES[c].country === country);
	const cups = own.length > 0 ? new Set(own) : inSeason;
	for (let p = step - 1; p >= SEASON_START_POSITION; p--) {
		const latest = shownCupAt(p, country, cups);
		if (latest) return latest.cup;
	}
	for (let p = step + 1; p < CALENDAR.SEASON_END_POSITION; p++) {
		const next = shownCupAt(p, country, cups);
		if (next) return next.cup;
	}
	return null;
}

/** The cup part of the screen (see RoundScreen.cup); null while its first round is not drawn. */
function cupOf(input: RoundScreenInput): RoundScreen["cup"] {
	const cup = screenCupOf(
		input.currentStep,
		countryOf(input),
		new Set(input.cupMatches.map((m) => m.cup)),
	);
	if (cup === null) return null;
	const round =
		CALENDAR.cupsAt(input.currentStep).find((r) => r.cup === cup)?.round ??
		null;
	const ownCup = input.cupMatches.filter((m) => m.cup === cup);
	const { clubId } = input;
	const sorted = [...ownCup].sort(
		(a, b) => a.round - b.round || a.fixtureId - b.fixtureId,
	);
	const fixtures =
		round === null ? [] : sorted.filter((m) => m.round === round);
	const drawPending =
		round !== null && fixtures.length > 0 && isPending(input, cup, round);
	const own = drawPending
		? undefined
		: fixtures.find(
				(m) =>
					!m.result &&
					clubId !== null &&
					(m.homeClubId === clubId || m.awayClubId === clubId),
			);
	const played = sorted.filter((m) => m.result);
	const lastRound = played.reduce((r, m) => Math.max(r, m.round), 0);
	const home = own?.homeClubId === clubId;
	const involves = (m: CupMatchRow) =>
		clubId !== null && (m.homeClubId === clubId || m.awayClubId === clubId);
	const rounds = new Map<number, CupMatchView[]>();
	const reveal = roundRevealPosition(input);
	for (const m of sorted) {
		if (CALENDAR.cupDrawPosition(cup, m.round) > reveal) continue;
		const list = rounds.get(m.round) ?? [];
		list.push(cupViewOf(m));
		rounds.set(m.round, list);
	}
	return {
		cup,
		round,
		drawPending,
		rounds: [...rounds].map(([r, matches]) => ({ round: r, matches })),
		out:
			round !== null &&
			!fixtures.some(involves) &&
			sorted.some((m) => m.round < round && involves(m)),
		ownFixture: own
			? {
					fixtureId: own.fixtureId,
					opponent: home ? own.awayName : own.homeName,
					home,
					neutral: CUP_RULES[cup].kind(own.round).neutral ?? false,
					kickoffAt: own.kickoffAt,
				}
			: null,
		fixtures: drawPending ? [] : fixtures.map(cupViewOf),
		previous:
			lastRound > 0
				? {
						round: lastRound,
						matches: played.filter((m) => m.round === lastRound).map(cupViewOf),
					}
				: null,
	};
}

/** The user's next match at a cup position: his cup fixture; null when he has none there or its draw is pending. */
function cupNextMatch(
	cup: NonNullable<RoundScreen["cup"]>,
): RoundScreen["nextMatch"] {
	const own = cup.ownFixture;
	if (!own || cup.round === null) return null;
	return { ...own, round: cup.round };
}

/**
 * The play-off stage the shown league's country played at the position before the current one
 * (CALENDAR.playoffRoundOf) with its played matches per competition; null when that position is no
 * play-off there or the stage has none.
 */
function previousPlayoffOf(
	input: RoundScreenInput,
): RoundScreen["previousPlayoff"] {
	const country = countryOf(input.view ?? input);
	const round = CALENDAR.playoffRoundOf(input.currentStep - 1, country);
	const stage = round === null ? null : playoffStageOf(round, country);
	if (round === null || !stage) return null;
	const names = new Map(input.playoffClubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;
	const leagues = new Map<
		string,
		NonNullable<RoundScreen["previousPlayoff"]>["leagues"][number]
	>();
	for (const m of playoffsOf(input, country).sort(
		(a, b) => a.fixtureId - b.fixtureId,
	)) {
		if (m.round !== round || !m.result) continue;
		const { leagueApiId, squadSource } = m;
		const key = `${leagueApiId}:${squadSource}`;
		const own = leagues.get(key) ?? { leagueApiId, squadSource, matches: [] };
		own.matches.push({
			home: nameOf(m.homeClubId),
			away: nameOf(m.awayClubId),
			homeClubId: m.homeClubId,
			awayClubId: m.awayClubId,
			homeGoals: m.result.homeGoals,
			awayGoals: m.result.awayGoals,
			extraTime: m.result.extraTime,
			...(m.result.penalties ? { penalties: m.result.penalties } : {}),
		});
		leagues.set(key, own);
	}
	if (leagues.size === 0) return null;
	return {
		stage,
		leagues: [...leagues.values()].sort(
			(a, b) =>
				a.leagueApiId - b.leagueApiId ||
				a.squadSource.localeCompare(b.squadSource),
		),
	};
}

/** The user's first league match from the current round on; null after the last one. */
function nextLeagueMatch(
	input: RoundScreenInput,
	nameOf: (clubId: number) => string,
): RoundScreen["nextMatch"] {
	const { clubId, currentRound, totalRounds } = input;
	if (
		clubId === null ||
		input.currentStep > lastLeaguePositionOf(countryOf(input))
	) {
		return null;
	}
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
	if (clubId === null) return null;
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
		neutral: isSingleFinal(round, countryOf(input)),
		kickoffAt: next.kickoffAt,
		round,
	};
}

/** Position of the last league step of a country. */
const lastLeaguePositionOf = (country: string): number =>
	CALENDAR.positionOfLeagueStep(lastLeagueStepOf(country));

/** The current round of a league of `country` at a position; 1 for a league without fixtures. */
function roundOf(
	position: number,
	totalRounds: number,
	country: string,
): number {
	if (totalRounds < 1 || totalRounds > lastLeagueStepOf(country)) return 1;
	// After the country's last league position every round is over.
	if (position > lastLeaguePositionOf(country)) {
		return totalRounds + 1;
	}
	return roundAtStep(
		CALENDAR.upcomingLeagueStep(position),
		totalRounds,
		country,
	);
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
	const standings = buildStandings({
		clubs: league.clubs.map((c) => ({
			clubId: c.clubId,
			name: c.name,
			code: c.code ?? null,
			logoUrl: c.logoUrl ?? null,
			country: c.country ?? null,
		})),
		fixtures: league.fixtures,
		results: league.results,
		goals: league.goals,
		ratings: league.ratings ?? [],
		nextFixtures: unplayed(league),
	});
	const positionOf = new Map(
		standings.table.all.map((r) => [r.clubId, r.position]),
	);
	return {
		standings,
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
											homeClubId: f.homeClubId,
											awayClubId: f.awayClubId,
											homePosition: positionOf.get(f.homeClubId) ?? null,
											awayPosition: positionOf.get(f.awayClubId) ?? null,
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

/** The last played position of a season of `country` whose last play-off round is `playoffRound` (0 = none). */
function lastPositionWith(playoffRound: number, country: string): number {
	return playoffRound === 0
		? lastLeaguePositionOf(country)
		: CALENDAR.positionOfPlayoffRound(playoffRound, country);
}

function aiFinishedOf(input: RoundScreenInput): RoundScreen["aiFinished"] {
	const live = input.liveMatch;
	if (live?.status !== "finished") return null;
	// The live row's step is the step before the game's. The first positions of a later season
	// follow the last step of the one before (its final, or the last league step without play-offs):
	// at league step 1 too, when he did not play in the Community Shield.
	const inSeason =
		live.seasonNo === input.seasonNo && live.round === input.currentStep - 1;
	const inPrevious =
		input.seasonNo > 1 &&
		isSummerPosition(input.currentStep) &&
		live.seasonNo === input.seasonNo - 1 &&
		live.round ===
			lastPositionWith(input.previousPlayoffRound, countryOf(input));
	if (!inSeason && !inPrevious) return null;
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
