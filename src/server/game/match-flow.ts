// Round flow of a game with the user's match played live: pure functions, no DB. A round is a
// step of the world calendar (world-calendar.ts): `startRound` plays every match of the user's
// country in the steps up to his next match and builds the game_live_match row,
// `playOtherCountries` plays the other countries of that row, `advanceMatch` / `applyChange`
// compute its next state, `matchView` is what the match screen shows, `finishRound` is what the end
// of the round writes. In the play-off steps and at the cup positions only that stage's matches are
// played; `playStage` plays such a step without a match of the user, every country at once.
// Each country draws from its own random stream (countryRng), so its results do not depend on which
// other countries are in the world. The SQL layer is load-match.ts.

import type { PlayerAttributes } from "~/engine/attributes";
import { findCareerLeague } from "~/engine/career-leagues";
import type { PointsMatch } from "~/engine/coach-points";
import { CUP_RULES } from "~/engine/cups";
import {
	EXTRA_TIME_END,
	endMinuteOf,
	FULL_TIME,
	injuryAutoSubs,
	type Knockout,
	kickoffRatings,
	LIVE_MODEL,
	type LiveChange,
	type LiveEventKind,
	type LiveSetup,
	type LiveSideView,
	lastMinuteOf,
	playLive,
	type Side,
	validateChange,
} from "~/engine/live-match";
import {
	type Appearance,
	type BackgroundAppearance,
	type BackgroundMatch,
	type OwnLineup,
	type PreparedRound,
	prepareRound,
	type RoundFixture,
	simulateBackgroundStep,
} from "~/engine/live-round";
import { type MatchModel, neutralModel, type Ratings } from "~/engine/match";
import type {
	MatchStatKey,
	PlayerMatchStats,
	ShotOutcome,
} from "~/engine/match-events";
import type { PlayerState, RedCard } from "~/engine/player-state";
import { createRng, hashString, type Rng } from "~/engine/rng";
import {
	bestElevenFor,
	FORMATIONS,
	type FormationId,
	OUT_OF_POSITION_FACTOR,
	ROLE_POSITION,
	type Role,
	type Slot,
	type Style,
	type Tactic,
	teamRatings,
} from "~/engine/tactics";
import {
	CALENDAR,
	type CupId,
	type CupRound,
	isSingleFinal,
	type PlayoffStage,
	playoffRoundsOf,
	playoffStageOf,
	stepOfRound,
} from "~/engine/world-calendar";
import { type AppErrorData, appError } from "~/server/app-error";
import { type ZoneKind, zonesFor } from "./league-zones";
import {
	type LineupInput,
	validateAvailability,
	validateLineup,
} from "./lineup";
import { buildStandings, type StandingRow } from "./standings";
import { nextYellowBan } from "./sub-hints";

/** Result of a played first leg. */
export type PlayedLeg = {
	fixtureId: number;
	homeGoals: number;
	awayGoals: number;
};

export type FlowFixture = {
	fixtureId: number;
	/** Round of the fixture's own league. */
	round: number;
	homeClubId: number;
	awayClubId: number;
	competitionSeasonId: number;
	/** A play-off tie that goes to the higher placed club (at home in the second leg) when level. */
	seedDecides?: true;
};

/** A competition of the world for the round flow: its country, rounds and the version's match model. */
export type FlowCompetition = {
	competitionSeasonId: number;
	/** The country whose clubs play it (play-offs and cups too). */
	country: string;
	/** Last round of its fixtures (world-calendar mapping, yellow-card ban cutoffs). */
	totalRounds: number;
	matchModel: MatchModel;
};

/** A cup competition of the season: a FlowCompetition with its cup (totalRounds = the cup's rounds). */
export type CupFlowCompetition = FlowCompetition & { cup: CupId };

export type StoredBackgroundMatch = {
	fixtureId: number;
	competitionSeasonId: number;
	/** World step the match was played in. */
	step: number;
	homeClubId: number;
	awayClubId: number;
	/** Goals after 90 or 120 minutes (without the shootout). */
	homeGoals: number;
	awayGoals: number;
	/** Play-off match that went to extra time; missing = 90 minutes. */
	extraTime?: boolean;
	/** Shootout score; missing = no shootout. */
	penalties?: { home: number; away: number };
	/** Kickoff ratings of both elevens; missing in rows started before the coach points. */
	ratings?: { home: Ratings; away: Ratings };
	/** `playerId` missing in rows written before scorers were stored (= unknown scorer). */
	goals: StoredGoal[];
};

/**
 * A goal as a row stores it. `assistPlayerId` and `penalty` are missing in rows written before
 * they were stored (= no assist, not a penalty).
 */
export type StoredGoal = {
	minute: number;
	side: Side;
	playerId?: number | null;
	assistPlayerId?: number | null;
	penalty?: boolean;
};

/** Red card codes of a stored appearance: the index in this list. */
const RED_CODES: readonly RedCard[] = ["none", "straight", "second-yellow"];

/**
 * The match statistics written to game_player_match, in the order a stored appearance keeps them
 * (append only: stored rows depend on it). The cards of PlayerMatchStats are left out: the
 * appearance has them (yellow, red).
 */
export const STORED_STAT_KEYS = [
	"goals",
	"assists",
	"shots",
	"shotsOn",
	"keyPasses",
	"passes",
	"passesOk",
	"tackles",
	"interceptions",
	"blocks",
	"duels",
	"duelsWon",
	"dribbles",
	"dribblesOk",
	"fouls",
	"fouled",
	"saves",
	"conceded",
	"errors",
	"penaltiesMissed",
] as const satisfies readonly MatchStatKey[];

export type StoredStatKey = (typeof STORED_STAT_KEYS)[number];

/** Statistics columns of an appearance; null = not stored (rows written before they were). */
export type AppearanceStats = Record<StoredStatKey, number | null>;

/** The statistics columns of an engine outcome. */
export function statColumns(stats: PlayerMatchStats): AppearanceStats {
	const out = {} as AppearanceStats;
	for (const key of STORED_STAT_KEYS) out[key] = stats[key];
	return out;
}

/** The statistics columns of a stored appearance's `stats`; every one null when missing. */
function storedStatColumns(stats: number[] | undefined): AppearanceStats {
	const out = {} as AppearanceStats;
	STORED_STAT_KEYS.forEach((key, i) => {
		out[key] = stats?.[i] ?? null;
	});
	return out;
}

/** A match rating (3.0-10.0, one decimal) in tenths as game_player_match stores it. */
export const ratingTenths = (
	rating: number | null | undefined,
): number | null =>
	rating === null || rating === undefined ? null : Math.round(rating * 10);

/**
 * An appearance as the row stores it (compact: a row holds thousands of them). `rating` (tenths)
 * and `stats` (STORED_STAT_KEYS order) are missing in rows written before they were stored.
 */
export type StoredAppearance = [
	playerId: number,
	minutes: number,
	yellow: 0 | 1,
	/** Index in RED_CODES. */
	red: number,
	injured: number,
	/** Match rating in tenths; null below 10 minutes of the 90. */
	rating?: number | null,
	stats?: number[],
];

/** Appearances of the background matches by fixture id. */
export type StoredAppearances = Record<
	number,
	{ home: StoredAppearance[]; away: StoredAppearance[] }
>;

/**
 * A player on the pitch in a match of a finished round, as written to game_player_match (flat: the
 * insert spreads it, every key a column).
 */
export type RoundAppearance = Appearance &
	AppearanceStats & {
		fixtureId: number;
		clubId: number;
		/** World step the match was played in. */
		step: number;
		/** Match rating in tenths (30-100); null below 10 minutes of the 90 or not stored. */
		rating: number | null;
	};

/** A goal of a finished round as written to game_goal. */
export type RoundGoal = {
	fixtureId: number;
	/** 1.. within the match: by minute, home before away in the same minute. */
	seq: number;
	minute: number;
	side: Side;
	playerId: number | null;
	assistPlayerId: number | null;
	/** From an in-match penalty (not the shootout). */
	penalty: boolean;
};

/**
 * Numbers the goals of one match: by minute, home before away in the same minute. A missing scorer
 * or assistant is null, a missing penalty flag false.
 */
export function numberGoals(
	fixtureId: number,
	goals: StoredGoal[],
): RoundGoal[] {
	return [...goals]
		.sort(
			(a, b) =>
				a.minute - b.minute ||
				(a.side === b.side ? 0 : a.side === "home" ? -1 : 1),
		)
		.map((g, i) => ({
			fixtureId,
			seq: i + 1,
			minute: g.minute,
			side: g.side,
			playerId: g.playerId ?? null,
			assistPlayerId: g.assistPlayerId ?? null,
			penalty: g.penalty === true,
		}));
}

/**
 * game_live_match.background: every other match of the user's country in the steps
 * `fromStep`..row round, who played in them and the state after them.
 */
export type StoredBackground = {
	matches: StoredBackgroundMatch[];
	/**
	 * State per player of every squad of a club that plays in those matches: background clubs after
	 * their last match, both clubs of the user's match after beforeRound only (the live outcome
	 * overrides those who played).
	 */
	states: { playerId: number; state: PlayerState }[];
	/** Kept apart from `matches`, so that the lite read of the row can leave it out. */
	appearances: StoredAppearances;
	/** First world step the row plays (the game's step at start). */
	fromStep: number;
	/**
	 * Match model of the country's competitions at the row's start; missing in rows started before
	 * the coach points.
	 */
	models?: Record<number, MatchModel>;
	/**
	 * The other countries with matches in those steps, alphabetical: playOtherCountries plays them,
	 * finishRound needs their matches. Missing = none.
	 */
	otherCountries?: string[];
};

/** The matches of `otherCountries` in the row's steps, as playOtherCountries computes them. */
export type StoredOtherBackground = Pick<
	StoredBackground,
	"matches" | "appearances" | "states" | "models"
>;

export type LiveStatus = "live" | "finished";

export type LiveMatchRow = {
	gameId: number;
	fixtureId: number;
	/** Season of the game the row was started in. */
	seasonNo: number;
	/** Position of the user's match (a league or play-off position of CALENDAR). */
	round: number;
	seed: number;
	setup: LiveSetup;
	background: StoredBackground;
	/** Null or missing = not played yet (or no `background.otherCountries`). */
	otherBackground?: StoredOtherBackground | null;
	changes: LiveChange[];
	minute: number;
	status: LiveStatus;
};

/**
 * A live row read without `background.states` (the whole country, ~5000 entries),
 * `background.appearances` (every background match) and `otherBackground`: what the clock, changes,
 * exit and the view need. Only finish (claimFinish) reads them.
 */
export type LiveRowLite = Omit<
	LiveMatchRow,
	"background" | "otherBackground"
> & {
	background: Omit<StoredBackground, "states" | "appearances">;
};

export type FlowResult<T> =
	| ({ ok: true } & T)
	| { ok: false; error: AppErrorData };

const fail = (
	code: AppErrorData["code"],
	params?: AppErrorData["params"],
): { ok: false; error: AppErrorData } => ({
	ok: false,
	error: appError(code, params),
});

// --- start ------------------------------------------------------------------------------------

export type StartInput = {
	gameId: number;
	/** The user's club; null while he is unemployed (only idleStep and playStage then). */
	clubId: number | null;
	/** Current season of the game. */
	seasonNo: number;
	/** Position of the game (dugout_game.current_round, see CALENDAR). */
	step: number;
	/**
	 * Competition season of the user's league (the league shown while he is unemployed); its country
	 * is the user's country.
	 */
	ownCompetitionSeasonId: number;
	/** Every league of the world: the league calendar (fixtures of other competitions are ignored). */
	competitions: FlowCompetition[];
	/** The play-off competitions of the season; played in the play-off steps only. */
	playoffs?: FlowCompetition[];
	/**
	 * The cups of the season (their drawn rounds); each played at its own cup positions only, never
	 * part of `competitions`.
	 */
	cup?: CupFlowCompetition[];
	/** Results of the play-off matches already played (the first legs of the second legs). */
	playoffResults?: PlayedLeg[];
	/** Results of the first legs of the cup ties whose second leg is played at this position. */
	cupResults?: PlayedLeg[];
	/** Fixtures of the world season (or only of the steps to play), play-offs and cup included. */
	fixtures: FlowFixture[];
	/** Squad per club (base attributes), one club per player (worldSquads). */
	squads: Map<number, PlayerAttributes[]>;
	/** Stored player state of the game; missing = freshState. */
	states: Map<number, PlayerState>;
	/** Saved lineup of the game; null = AI proposal from available players. */
	lineup: LineupInput | null;
	/** Status of the existing game_live_match row, null when none. */
	existing: LiveStatus | null;
	/**
	 * Seed of the round (background matches of the user's country, live seed). The other countries
	 * draw from it only in a step without a live row, else from the live seed (playOtherCountries).
	 */
	seed: number;
	/** Coach tactic per AI club id; missing = DEFAULT_TACTIC. */
	tactics?: Map<number, Tactic>;
	/**
	 * Coach effect: attack and defense shift per club id (user's club included), from the coach
	 * points at the start of the row; missing = 0.
	 */
	ratingOffsets?: Map<number, number>;
};

/** The world of a start without its seed: what decides which matches are played. */
type WorldInput = Omit<StartInput, "seed">;

type EngineFixture = FlowFixture & RoundFixture;

/** The user's saved lineup for the engine, checked against his squad and the players' states. */
function ownLineupOf(
	input: StartInput,
): FlowResult<{ lineup: OwnLineup | null }> {
	if (!input.lineup || input.clubId === null) return { ok: true, lineup: null };
	const squad = input.squads.get(input.clubId) ?? [];
	const checked = validateLineup(
		input.lineup,
		new Set(squad.map((p) => p.playerId)),
	);
	if (!checked.ok) {
		return fail("savedLineupInvalid", { reason: checked.error });
	}
	const available = validateAvailability(input.lineup, squad, input.states);
	if (!available.ok) return available;
	return {
		ok: true,
		lineup: {
			tactic: {
				formation: input.lineup.formation as FormationId,
				style: input.lineup.style as Style,
			},
			eleven: input.lineup.starters,
			bench: input.lineup.bench,
		},
	};
}

/** A background match of world step `step` as the row stores it. */
function storedMatch(
	step: number,
	b: BackgroundMatch<EngineFixture>,
): StoredBackgroundMatch {
	return {
		fixtureId: b.fixture.fixtureId,
		competitionSeasonId: b.fixture.competitionSeasonId,
		step,
		homeClubId: b.fixture.homeClubId,
		awayClubId: b.fixture.awayClubId,
		homeGoals: b.homeGoals,
		awayGoals: b.awayGoals,
		...(b.extraTime ? { extraTime: true } : {}),
		...(b.penalties ? { penalties: b.penalties } : {}),
		ratings: b.ratings,
		goals: b.goals,
	};
}

const storedAppearance = (
	a: BackgroundAppearance,
	rating: number | null | undefined,
): StoredAppearance => [
	a.playerId,
	a.minutes,
	a.yellow ? 1 : 0,
	RED_CODES.indexOf(a.red),
	a.injured,
	ratingTenths(rating),
	STORED_STAT_KEYS.map((key) => a.stats[key]),
];

/** The matches of world step `step` and their appearances as the row stores them. */
function storedStep(
	step: number,
	played: BackgroundMatch<EngineFixture>[],
): Pick<StoredBackground, "matches" | "appearances"> {
	return {
		matches: played.map((b) => storedMatch(step, b)),
		appearances: Object.fromEntries(
			played.map((b) => {
				const stored = (a: BackgroundAppearance) =>
					storedAppearance(a, b.playerRatings[a.playerId]);
				return [
					b.fixture.fixtureId,
					{
						home: b.appearances.home.map(stored),
						away: b.appearances.away.map(stored),
					},
				];
			}),
		),
	};
}

/** The state of every squad player of the clubs in `fixtures` (players without a state skipped). */
function statesOfClubs(
	squads: StartInput["squads"],
	states: Map<number, PlayerState>,
	fixtures: FlowFixture[],
): StoredBackground["states"] {
	const clubs = new Set<number>();
	for (const f of fixtures) {
		clubs.add(f.homeClubId);
		clubs.add(f.awayClubId);
	}
	const out: StoredBackground["states"] = [];
	for (const clubId of clubs) {
		for (const p of squads.get(clubId) ?? []) {
			const state = states.get(p.playerId);
			if (state) out.push({ playerId: p.playerId, state });
		}
	}
	return out;
}

const modelsOf = (competitions: FlowCompetition[]) =>
	Object.fromEntries(
		competitions.map((c) => [c.competitionSeasonId, c.matchModel]),
	);

/**
 * The matches of one stage step (a play-off round or a cup round) and the match model of every
 * competition of the stage there.
 */
type StageStep = {
	/** By fixture id; knockout matches carry their knockout description. */
	fixtures: EngineFixture[];
	/** Per competition; without home advantage for a final (neutral pitch). */
	models: Record<number, MatchModel>;
	/** Rounds of the stage (yellow-card ban cutoffs of the stage's matches). */
	totalRounds: number;
};

/**
 * Goals of the first leg of the tie whose second leg is `f`, from the view of this match (its home
 * club was the away one); throws when that leg has no result.
 */
function firstLegOf(
	f: FlowFixture,
	fixtures: readonly FlowFixture[],
	results: readonly PlayedLeg[],
): NonNullable<Knockout["firstLeg"]> {
	const first = fixtures.find(
		(x) =>
			x.competitionSeasonId === f.competitionSeasonId &&
			x.round === f.round - 1 &&
			x.homeClubId === f.awayClubId &&
			x.awayClubId === f.homeClubId,
	);
	const result = results.find((r) => r.fixtureId === first?.fixtureId);
	if (!result) {
		throw new Error(
			`match-flow: no first leg result for fixture ${f.fixtureId}`,
		);
	}
	return { home: result.awayGoals, away: result.homeGoals };
}

/**
 * Play-off round `round` of `country`: the matches of that round of its play-off competitions
 * (`input`: the world of that country). A second leg gets the goals its clubs scored in the first
 * one (throws when that one has no result) and, in a tie decided by the seeding, the tie break
 * "home"; a final of one match is played on a neutral pitch. The odd rounds are first legs, the
 * even ones second legs (isSingleFinal: the last round of a country without a second leg for it).
 */
function playoffStepOf(
	input: WorldInput,
	country: string,
	round: number,
): StageStep {
	const competitions = new Map(
		(input.playoffs ?? []).map((c) => [c.competitionSeasonId, c]),
	);
	const final = isSingleFinal(round, country);
	const knockoutOf = (f: FlowFixture): Knockout | undefined => {
		if (final) return { neutral: true };
		if (round % 2 === 1) return undefined;
		return {
			firstLeg: firstLegOf(f, input.fixtures, input.playoffResults ?? []),
			...(f.seedDecides ? { tieBreak: "home" as const } : {}),
		};
	};
	const fixtures: EngineFixture[] = [];
	for (const f of input.fixtures) {
		const c = competitions.get(f.competitionSeasonId);
		if (!c || f.round !== round) continue;
		const knockout = knockoutOf(f);
		fixtures.push({
			...f,
			model: c.matchModel,
			totalRounds: c.totalRounds,
			...(knockout ? { knockout } : {}),
		});
	}
	fixtures.sort((a, b) => a.fixtureId - b.fixtureId);
	return {
		fixtures,
		models: modelsOf(
			[...competitions.values()].map((c) =>
				final ? { ...c, matchModel: neutralModel(c.matchModel) } : c,
			),
		),
		totalRounds: playoffRoundsOf(country),
	};
}

/**
 * Round `at.round` of cup `at.cup`: the matches of that cup only, with the knockout of its round
 * (CUP_RULES kind: League Cup penalties after 90' and the final on a neutral pitch with extra time;
 * FA Cup extra time every round, semi-final and final neutral; Copa del Rey extra time but in the
 * first leg of its semi-final; cup yellows never count). A second leg gets the goals its clubs scored
 * in the first one (throws when that one has no result).
 */
function cupStepOf(input: WorldInput, at: CupRound): StageStep {
	const competitions = new Map(
		(input.cup ?? [])
			.filter((c) => c.cup === at.cup)
			.map((c) => [c.competitionSeasonId, c]),
	);
	const { round } = at;
	const knockout = CUP_RULES[at.cup].kind(round);
	const secondLeg = CUP_RULES[at.cup].legOf(round) === 2;
	const fixtures: EngineFixture[] = [];
	for (const f of input.fixtures) {
		const c = competitions.get(f.competitionSeasonId);
		if (!c || f.round !== round) continue;
		fixtures.push({
			...f,
			model: c.matchModel,
			totalRounds: c.totalRounds,
			knockout: secondLeg
				? {
						...knockout,
						firstLeg: firstLegOf(f, input.fixtures, input.cupResults ?? []),
					}
				: knockout,
		});
	}
	fixtures.sort((a, b) => a.fixtureId - b.fixtureId);
	return {
		fixtures,
		models: modelsOf(
			[...competitions.values()].map((c) =>
				knockout.neutral ? { ...c, matchModel: neutralModel(c.matchModel) } : c,
			),
		),
		totalRounds: CUP_RULES[at.cup].rounds,
	};
}

/**
 * The stage of `country` at the game's position (a play-off or cup round); null at a league position
 * of the country and where only other countries play a cup. `input` is the world of that country (worldOfCountry).
 */
function stageStepOf(input: WorldInput, country: string): StageStep | null {
	const playoffRound = CALENDAR.playoffRoundOf(input.step, country);
	if (playoffRound !== null) {
		return playoffStepOf(input, country, playoffRound);
	}
	const cup = CALENDAR.cupsAt(input.step).find((at) =>
		input.cup?.some((c) => c.cup === at.cup),
	);
	return cup ? cupStepOf(input, cup) : null;
}

const involves = (f: FlowFixture, clubId: number | null) =>
	clubId !== null && (f.homeClubId === clubId || f.awayClubId === clubId);

/**
 * The league fixtures of the world played at positions `from`..`to` (CALENDAR league positions),
 * grouped by position (each league on the calendar of its country), each with its league's match
 * model and rounds, by fixture id. Fixtures of other competitions (play-offs, cup) and rounds outside a league's calendar are left out.
 */
export function leagueFixturesByStep(
	input: Pick<StartInput, "competitions" | "fixtures">,
	from: number,
	to: number,
): Map<number, EngineFixture[]> {
	const competitions = new Map(
		input.competitions.map((c) => [c.competitionSeasonId, c]),
	);
	const byStep = new Map<number, EngineFixture[]>();
	for (const f of input.fixtures) {
		const c = competitions.get(f.competitionSeasonId);
		if (!c || f.round < 1 || f.round > c.totalRounds) continue;
		const step = CALENDAR.positionOfLeagueStep(
			stepOfRound(f.round, c.totalRounds, c.country),
		);
		if (step < from || step > to) continue;
		const list = byStep.get(step) ?? [];
		list.push({ ...f, model: c.matchModel, totalRounds: c.totalRounds });
		byStep.set(step, list);
	}
	for (const list of byStep.values()) {
		list.sort((a, b) => a.fixtureId - b.fixtureId);
	}
	return byStep;
}

// --- countries --------------------------------------------------------------------------------

/** The competition of the user's league; undefined when it is not in the world. */
const ownCompetitionOf = (input: WorldInput): FlowCompetition | undefined =>
	input.competitions.find(
		(c) => c.competitionSeasonId === input.ownCompetitionSeasonId,
	);

/** The user's country; throws when his league is not in the world. */
function ownCountryOf(input: WorldInput): string {
	const own = ownCompetitionOf(input)?.country;
	if (own === undefined) {
		throw new Error(
			`match-flow: no competition ${input.ownCompetitionSeasonId} in game ${input.gameId}`,
		);
	}
	return own;
}

/** The world with the competitions of `country` only (fixtures of the others are ignored). */
function worldOfCountry<T extends WorldInput>(input: T, country: string): T {
	const of = <C extends FlowCompetition>(list: C[] | undefined) =>
		list?.filter((c) => c.country === country);
	return {
		...input,
		competitions: of(input.competitions) ?? [],
		playoffs: of(input.playoffs),
		cup: of(input.cup),
	};
}

/** What a country plays at positions `from`..`to`. */
type CountrySteps = {
	byStep: Map<number, EngineFixture[]>;
	models: Record<number, MatchModel>;
};

/**
 * The country's matches of the stage at the game's position, else its league matches of `from`..`to`.
 * One position can be a play-off round here and a league step in another country; a range of several
 * positions never reaches a play-off one (it ends before the next cup round).
 */
function countrySteps(
	input: WorldInput,
	country: string,
	from: number,
	to: number,
): CountrySteps {
	const world = worldOfCountry(input, country);
	const stage = stageStepOf(world, country);
	if (stage !== null) {
		return {
			byStep: new Map([[from, stage.fixtures]]),
			models: stage.models,
		};
	}
	return {
		byStep: leagueFixturesByStep(world, from, to),
		models: modelsOf(world.competitions),
	};
}

/** The countries besides `own` with a match at positions `from`..`to`, alphabetical. */
function otherCountriesOf(
	input: WorldInput,
	own: string,
	from: number,
	to: number,
): string[] {
	const countries = new Set(
		[
			...input.competitions,
			...(input.playoffs ?? []),
			...(input.cup ?? []),
		].map((c) => c.country),
	);
	countries.delete(own);
	return [...countries]
		.filter((country) =>
			[...countrySteps(input, country, from, to).byStep.values()].some(
				(fixtures) => fixtures.length > 0,
			),
		)
		.sort();
}

/** The random stream of a country other than the user's (his own is createRng(seed)). */
const countryRng = (country: string, seed: number): Rng =>
	createRng(hashString(`${country}|${seed}`));

/** Plays positions `from`..`to` in the background one by one, the states carried over. */
function playSteps(
	input: WorldInput,
	byStep: Map<number, EngineFixture[]>,
	from: number,
	to: number,
	rng: Rng,
): Pick<StoredBackground, "matches" | "appearances"> & {
	states: Map<number, PlayerState>;
} {
	const matches: StoredBackgroundMatch[] = [];
	const appearances: StoredAppearances = {};
	let states = input.states;
	for (let step = from; step <= to; step++) {
		// Every fixture carries its match model and rounds.
		const played = simulateBackgroundStep(
			input.squads,
			states,
			byStep.get(step) ?? [],
			rng,
			LIVE_MODEL,
			{ tactics: input.tactics, ratingOffsets: input.ratingOffsets },
		);
		states = played.states;
		const stored = storedStep(step, played.matches);
		matches.push(...stored.matches);
		Object.assign(appearances, stored.appearances);
	}
	return { matches, appearances, states };
}

/** Every match of a country at positions `from`..`to`, played in the background. */
function playCountry(
	input: WorldInput,
	country: string,
	from: number,
	to: number,
	rng: Rng,
): StoredOtherBackground {
	const { byStep, models } = countrySteps(input, country, from, to);
	const played = playSteps(input, byStep, from, to, rng);
	return {
		matches: played.matches,
		appearances: played.appearances,
		states: statesOfClubs(
			input.squads,
			played.states,
			[...byStep.values()].flat(),
		),
		models,
	};
}

/** The matches of several countries as one, in the given order. */
function joinCountries(parts: StoredOtherBackground[]): StoredOtherBackground {
	return {
		matches: parts.flatMap((p) => p.matches),
		appearances: Object.assign({}, ...parts.map((p) => p.appearances)),
		states: parts.flatMap((p) => p.states),
		models: Object.assign({}, ...parts.map((p) => p.models)),
	};
}

/**
 * Plays the other countries of a live row (`background.otherCountries`) in the row's steps, each
 * from its own stream of the row's seed. Pure: the world does not change during the match, so every
 * call for a row gives the same matches. `roundMoved` when `input` is no longer the world the row
 * was started from.
 */
export function playOtherCountries(
	input: WorldInput,
	row: Pick<LiveRowLite, "seasonNo" | "round" | "seed" | "background">,
): FlowResult<{ other: StoredOtherBackground }> {
	const { fromStep, otherCountries = [] } = row.background;
	if (input.seasonNo !== row.seasonNo || input.step !== fromStep) {
		return fail("roundMoved");
	}
	return {
		ok: true,
		other: joinCountries(
			otherCountries.map((country) =>
				playCountry(
					input,
					country,
					fromStep,
					row.round,
					countryRng(country, row.seed),
				),
			),
		),
	};
}

// --- start of the row -------------------------------------------------------------------------

/**
 * The new live row: the user's prepared match, every other match of his country in the row's steps
 * and the names of the other countries that play in them.
 */
function liveRow(
	input: StartInput,
	country: string,
	prepared: PreparedRound<EngineFixture>,
	step: number,
	matchModel: MatchModel,
	background: StoredOtherBackground,
): LiveMatchRow {
	const otherCountries = otherCountriesOf(input, country, input.step, step);
	return {
		gameId: input.gameId,
		fixtureId: prepared.fixture.fixtureId,
		seasonNo: input.seasonNo,
		round: step,
		seed: prepared.seed,
		setup: { ...prepared.setup, matchModel },
		background: {
			...background,
			fromStep: input.step,
			...(otherCountries.length > 0 ? { otherCountries } : {}),
		},
		changes: [],
		minute: 0,
		status: "live",
	};
}

/**
 * Prepares the round: from the game's step `s` to `t`, the next step with a match of the user's
 * league (CALENDAR.nextOwnPosition), every match of the user's country in steps s..t-1 is played in
 * the background step by step (simulateBackgroundStep, states carried over), then step t with the
 * user's match (prepareRound: saved lineup or AI from available players, the rival as AI). Each
 * match plays its league's round, match model and rounds. Stores the matches of all steps and the
 * state after them of every squad player of the clubs that played; the other countries are only
 * named (`background.otherCountries`, played by playOtherCountries). In a play-off step only that
 * step's play-off matches are played (s = t), and the same at a cup position with that cup round's
 * matches; `noOwnFixture` means the user has none there (playStage plays it).
 * Errors are codes (AppErrorData).
 */
export function startRound(
	input: StartInput,
): FlowResult<{ row: LiveMatchRow }> {
	if (input.existing === "live") return fail("matchInProgress");
	const { clubId } = input;
	if (clubId === null) return fail("unemployed");
	const ownCompetition = ownCompetitionOf(input);
	if (!ownCompetition) return fail("noOwnFixture");
	const { country } = ownCompetition;
	const ownWorld = worldOfCountry(input, country);
	const stage = stageStepOf(ownWorld, country);
	if (stage !== null) return startStageRound(input, clubId, country, stage);
	if (!CALENDAR.isLeaguePosition(input.step, country))
		return fail("noOwnFixture");
	const lastStep = CALENDAR.nextOwnPosition(
		input.step,
		ownCompetition.totalRounds,
		country,
	);
	const byStep = leagueFixturesByStep(ownWorld, input.step, lastStep);
	const ownStep = byStep.get(lastStep) ?? [];
	const own = ownStep.find(
		(f) =>
			f.competitionSeasonId === input.ownCompetitionSeasonId &&
			involves(f, clubId),
	);
	if (!own) return fail("noOwnFixture");

	const lineup = ownLineupOf(input);
	if (!lineup.ok) return lineup;

	const rng = createRng(input.seed);
	const earlier = playSteps(input, byStep, input.step, lastStep - 1, rng);
	const prepared = prepareRound(
		input.squads,
		earlier.states,
		ownStep,
		clubId,
		lineup.lineup,
		rng,
		{ ...LIVE_MODEL, match: ownCompetition.matchModel },
		{
			tactics: input.tactics,
			ratingOffsets: input.ratingOffsets,
			totalRounds: ownCompetition.totalRounds,
		},
	);
	const last = storedStep(lastStep, prepared.background);

	return {
		ok: true,
		row: liveRow(
			input,
			country,
			prepared,
			lastStep,
			ownCompetition.matchModel,
			{
				matches: [...earlier.matches, ...last.matches],
				appearances: { ...earlier.appearances, ...last.appearances },
				states: statesOfClubs(
					input.squads,
					prepared.states,
					[...byStep.values()].flat(),
				),
				models: modelsOf(ownWorld.competitions),
			},
		),
	};
}

/** startRound of a play-off or cup step: no league calendar, one step, the user's tie live. */
function startStageRound(
	input: StartInput,
	clubId: number,
	country: string,
	stage: StageStep,
): FlowResult<{ row: LiveMatchRow }> {
	const own = stage.fixtures.find((f) => involves(f, clubId));
	// A final's model has no home advantage, for the match and its coach points alike.
	const ownModel = own ? stage.models[own.competitionSeasonId] : undefined;
	if (!own || !ownModel) return fail("noOwnFixture");

	const lineup = ownLineupOf(input);
	if (!lineup.ok) return lineup;

	const prepared = prepareRound(
		input.squads,
		input.states,
		stage.fixtures,
		clubId,
		lineup.lineup,
		createRng(input.seed),
		{ ...LIVE_MODEL, match: ownModel },
		{
			tactics: input.tactics,
			ratingOffsets: input.ratingOffsets,
			totalRounds: stage.totalRounds,
		},
	);

	return {
		ok: true,
		row: liveRow(input, country, prepared, input.step, ownModel, {
			...storedStep(input.step, prepared.background),
			states: statesOfClubs(input.squads, prepared.states, stage.fixtures),
			models: stage.models,
		}),
	};
}

// --- advance / change -------------------------------------------------------------------------

/**
 * Last minute of the row's match with its changes so far: 90, or 120 for a knockout match with
 * extra time level (on aggregate) after 90 minutes (a cup match without it ends at 90, its
 * shootout included). Final once the row's minute has reached 90.
 */
export function endOfMatch(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes">,
): number {
	if (!row.setup.knockout) return FULL_TIME;
	return endMinuteOf(
		row.setup,
		playLive(row.setup, row.seed, row.changes, FULL_TIME).score,
	);
}

/**
 * Moves the match clock forward only (an earlier minute keeps the current one), max the end of the
 * match (endOfMatch), and appends explicit AI substitutions for the user's injured players left
 * unreplaced (F5/F12).
 */
export function advanceMatch(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes" | "minute" | "status">,
	toMinute: number,
): FlowResult<{ minute: number; changes: LiveChange[] }> {
	if (row.status !== "live") return fail("matchNotLive");
	const target = Math.min(
		lastMinuteOf(row.setup),
		Math.max(row.minute, Math.floor(toMinute)),
	);
	const changes = injuryAutoSubs(row.setup, row.seed, row.changes, target);
	// The end depends on the changes before minute 90, the ones just added included.
	const minute = Math.max(
		row.minute,
		Math.min(target, endOfMatch({ ...row, changes })),
	);
	return { ok: true, minute, changes };
}

export type PlayerChange =
	| { kind: "sub"; out: number; in: number }
	| { kind: "tactic"; formation: FormationId; style: Style };

/** The user's change at the current server minute (F6), validated by the engine. */
export function applyChange(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes" | "minute" | "status">,
	change: PlayerChange,
): FlowResult<{ changes: LiveChange[] }> {
	if (row.status !== "live") return fail("matchNotLive");
	const full: LiveChange =
		change.kind === "sub"
			? {
					minute: row.minute,
					by: "player",
					kind: "sub",
					out: change.out,
					in: change.in,
				}
			: {
					minute: row.minute,
					by: "player",
					kind: "tactic",
					formation: change.formation,
					style: change.style,
				};
	const checked = validateChange(row.setup, row.seed, row.changes, full);
	if (!checked.ok) return checked;
	return { ok: true, changes: [...row.changes, full] };
}

// --- exit / abandon ---------------------------------------------------------------------------

/** Minute of the AI takeover of the user's side, null when the user kept coaching. */
export function aiTakeover(changes: LiveChange[]): number | null {
	const t = changes.find((c) => c.kind === "takeover");
	return t ? t.minute : null;
}

/**
 * The user leaves the match: the AI takes over at the current minute and the clock goes to the end
 * of the match (90, or 120 after extra time; advanceMatch cuts the target to it). The takeover is appended before the advance, so the
 * AI fills injury vacancies from that minute. At the end of the match nothing is appended (there
 * is nothing left to coach).
 */
export function exitMatch(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes" | "minute" | "status">,
): FlowResult<{ minute: number; changes: LiveChange[] }> {
	if (row.status !== "live") return fail("matchNotLive");
	const coaching = row.minute < endOfMatch(row);
	const changes: LiveChange[] =
		coaching && aiTakeover(row.changes) === null
			? [...row.changes, { minute: row.minute, by: "ai", kind: "takeover" }]
			: row.changes;
	const next = advanceMatch({ ...row, changes }, EXTRA_TIME_END);
	if (!next.ok) return next;
	return { ok: true, minute: next.minute, changes: next.changes };
}

/** A live match untouched for this long is played out by the AI. */
export const ABANDON_AFTER_MINUTES = 30;

/** True when the live row was last updated at least ABANDON_AFTER_MINUTES before `now`. */
export function isAbandoned(updatedAt: Date, now: Date): boolean {
	return now.getTime() - updatedAt.getTime() >= ABANDON_AFTER_MINUTES * 60_000;
}

// --- view -------------------------------------------------------------------------------------

export type ClubName = { clubId: number; name: string };

/** A club of the season with its crest data (live table). */
export type SeasonClub = ClubName & {
	code?: string | null;
	logoUrl?: string | null;
	country?: string | null;
};

/** A game result of an earlier round (game_result joined with its fixture). */
export type PlayedResult = {
	fixtureId: number;
	homeClubId: number;
	awayClubId: number;
	homeGoals: number;
	awayGoals: number;
};

export type MatchViewEvent = {
	minute: number;
	side: Side | null;
	kind: LiveEventKind;
	playerId: number | null;
	playerName: string | null;
	inPlayerId?: number;
	inPlayerName?: string;
	by?: "player" | "ai";
	formation?: FormationId;
	style?: Style;
	/** penalty: goal or miss. */
	scored?: boolean;
	/** penalty: shootout score after this kick; shootoutEnd: the final one. */
	penalties?: { home: number; away: number };
	/** goal: the assisting player; missing without an assist. */
	assistPlayerId?: number;
	assistName?: string;
	/** goal, shot: from an in-match penalty (kind "penalty" is a kick of the shootout). */
	penalty?: boolean;
	/** shot */
	outcome?: ShotOutcome;
};

export type MatchViewKick = {
	side: Side;
	playerId: number | null;
	playerName: string | null;
	scored: boolean;
};

export type MatchViewPlayer = {
	playerId: number;
	name: string;
	/** Raw nationality name; null = unknown. */
	nationality: string | null;
	position: PlayerAttributes["position"];
	/** Pre-match overall (effectiveOverall), one decimal. */
	overall: number;
	/** Fitness 0-100: live fitness on the pitch (kickoff fitness minus the in-match drop), kickoff fitness on the bench. */
	fitness: number;
	/** Cards of this match: a yellow shown, and the dismissal kind (null = still on). */
	cards: { yellow: boolean; red: "second-yellow" | "red" | null };
	/** Season yellow cards counted toward a ban (before this match). */
	yellowCount: number;
	/** The next yellow count that brings a ban at this point of the season; null = none left. */
	yellowBanAt: number | null;
	/** Came on from the bench in this match. */
	cameOn: boolean;
	/** 0-based order of the side's substitution this player took part in (off or on); null = none. */
	subPair: number | null;
};

/** Short statistics of a player so far, as the line-ups show them. */
export type MatchViewPlayerStats = Pick<
	PlayerMatchStats,
	"goals" | "assists" | "shots" | "keyPasses" | "passes" | "passesOk" | "saves"
>;

/** A player who has been on the pitch: his rating and short statistics so far. */
export type MatchViewPerformance = {
	/** Rating so far (3.0-10.0, one decimal); null below 10 minutes of the 90. */
	rating: number | null;
	stats: MatchViewPlayerStats;
};

/** Statistics of a side so far (sums of its players). */
export type MatchViewSideStats = {
	/** Share of the passes of the match, 0-100 (the two sides sum to 100; 50 without passes). */
	possession: number;
	shots: number;
	shotsOn: number;
	keyPasses: number;
	passes: number;
	passesOk: number;
	/** passesOk / passes, 0-100; null without passes. */
	passAccuracy: number | null;
	tackles: number;
	fouls: number;
	yellow: number;
	/** Dismissals (straight red or second yellow). */
	red: number;
	saves: number;
};

export type MatchViewSide = {
	clubId: number;
	name: string;
	tactic: Tactic;
	subsLeft: number;
	/**
	 * Slots in formation order; value = current value on the pitch (fatigue and the substitute's
	 * boost applied).
	 */
	slots: ({
		role: Role;
		player: MatchViewPlayer | null;
		value: number;
		/** Live fitness 0-100 (the same number as player.fitness); null for an empty slot. */
		condition: number | null;
		/** 1 in the slot's position, OUT_OF_POSITION_FACTOR outside (shown apart from the fitness). */
		positionFactor: number;
		/**
		 * Current boost of a substitute in whole percent; null without one, when it rounds to 0 and
		 * after the match.
		 */
		impulse: number | null;
	} & (MatchViewPerformance | { rating: null; stats: null }))[];
	/** Bench players still able to come on. */
	bench: MatchViewPlayer[];
	/**
	 * Players who were on the pitch and left it (substituted, sent off, injured), in squad order,
	 * with the rating and statistics they left with.
	 */
	left: (MatchViewPlayer & MatchViewPerformance)[];
	stats: MatchViewSideStats;
	/** Injured players whose slot is still empty. */
	vacancies: number[];
	lambda: number;
};

export type MatchView = {
	gameId: number;
	round: number;
	fixtureId: number;
	minute: number;
	status: LiveStatus;
	finished: boolean;
	userSide: Side | null;
	/**
	 * Per formation, the player ids (null = empty slot) the user's side would have in its slots
	 * after a formation change, computed as the engine does; the current formation keeps the
	 * current slots. Null without a user side.
	 */
	formationPreview: Record<FormationId, (number | null)[]> | null;
	/**
	 * Per formation, attack and defense (one decimal) of the user's side in that formation's
	 * preview slots, each player at his current live value (fatigue and a substitute's boost in,
	 * injured and sent-off players already out), with the current style; without the coach's rating
	 * shift (equal for every formation). Null without a user side.
	 */
	formationStrength: Record<
		FormationId,
		{ attack: number; defense: number }
	> | null;
	/** Goals up to the current minute, without the shootout. */
	score: { home: number; away: number };
	/**
	 * Last minute of the match as far as the replayed minutes tell: 90 before minute 90, then 90 or
	 * 120 (extra time), so a running match does not give away that it goes to extra time.
	 */
	endMinute: number;
	/** Play-off match (world step after the league): the round ends a stage, not a league round. */
	playoff: boolean;
	/** The stage of a play-off match, the play-out against relegation included; null elsewhere. */
	playoffStage: PlayoffStage | null;
	/** Cup match: its cup and round; null outside the cup positions. */
	cup: {
		cup: CupId;
		round: number;
		/** League (api id) of each club this season; null when `matchView` got no map. */
		homeLeagueApiId: number | null;
		awayLeagueApiId: number | null;
	} | null;
	/** Play-off final: neutral pitch. */
	neutral: boolean;
	/** Second leg of a tie: `score` plus the first leg, for this match's home and away club. */
	aggregate?: { home: number; away: number };
	/**
	 * The shootout, only once the match has ended (at 120, or at 90 in a cup match without extra
	 * time): its score and the kicks in order. The screen reveals them one by one.
	 */
	penalties?: { home: number; away: number; kicks: MatchViewKick[] };
	home: MatchViewSide;
	away: MatchViewSide;
	/** Newest first. */
	events: MatchViewEvent[];
	/** Other matches of the round with the score at the current minute. */
	others: {
		fixtureId: number;
		home: ClubName;
		away: ClubName;
		homeGoals: number;
		awayGoals: number;
		/** Goals up to the current minute, oldest first. */
		goals: { minute: number; side: Side }[];
		/** Only once the clock has reached the end of that match: it went to extra time / its shootout. */
		extraTime?: boolean;
		penalties?: { home: number; away: number };
	}[];
	/** Live table: earlier rounds plus the current scores of this round; empty at a cup position. */
	table: StandingRow[];
	/** Zone per table position (index 0 = position 1); empty at a cup position. */
	zones: (ZoneKind | null)[];
};

const round1 = (x: number) => Math.round(x * 10) / 10;

/** The statistics of side `own` against `other`; possession is the share of the passes. */
/**
 * Possession % of both sides from their share of the passes: home rounded, away the rest, so the
 * two always sum to 100 (50/50 without passes).
 */
export function possessionShares(
	homePasses: number,
	awayPasses: number,
): { home: number; away: number } {
	const passes = homePasses + awayPasses;
	const home = passes > 0 ? Math.round((100 * homePasses) / passes) : 50;
	return { home, away: 100 - home };
}

function sideStats(
	own: PlayerMatchStats,
	possession: number,
): MatchViewSideStats {
	return {
		possession,
		shots: own.shots,
		shotsOn: own.shotsOn,
		keyPasses: own.keyPasses,
		passes: own.passes,
		passesOk: own.passesOk,
		passAccuracy:
			own.passes > 0 ? Math.round((100 * own.passesOk) / own.passes) : null,
		tackles: own.tackles,
		fouls: own.fouls,
		yellow: own.yellow,
		red: own.red,
		saves: own.saves,
	};
}

/**
 * The match screen at the row's minute: pure replay, no side effects. "Other matches" and the live
 * table hold only the matches of the row's step in the user's league (`competitionSeasonId`; null
 * = every competition of that step). In a play-off step `competitionSeasonId` is the play-off of
 * his league and the table is the final one: play-off matches do not count in it. At a cup position
 * `competitionSeasonId` is the cup and there is no table (nor zones). `leagueOfClub` (club id ->
 * league api id, cup positions only) gives `cup` the leagues of the two clubs.
 */
/** Slots of a formation as player ids (null = empty slot). */
export type SlotIds = { role: Role; playerId: number | null }[];

/**
 * Attack and defense (unrounded) of the user's side per formation: teamRatings of each
 * formation's slots, every player's overall replaced by his live value (`values`; a player
 * without one counts as an empty slot), with `style` for every formation.
 */
export function formationStrengthOf(
	slotsOf: Record<FormationId, SlotIds>,
	players: ReadonlyMap<number, PlayerAttributes>,
	values: ReadonlyMap<number, number>,
	style: Style,
): Record<FormationId, { attack: number; defense: number }> {
	const out = {} as Record<FormationId, { attack: number; defense: number }>;
	for (const f of Object.keys(FORMATIONS) as FormationId[]) {
		const slots: Slot[] = slotsOf[f].map((x) => {
			const p = x.playerId === null ? undefined : players.get(x.playerId);
			const v = x.playerId === null ? undefined : values.get(x.playerId);
			return {
				role: x.role,
				player: p && v !== undefined ? { ...p, overall: v } : null,
			};
		});
		out[f] = teamRatings(slots, { formation: f, style });
	}
	return out;
}

export function matchView(
	row: LiveRowLite,
	clubs: SeasonClub[],
	results: PlayedResult[],
	leagueApiId: number | null = null,
	competitionSeasonId: number | null = null,
	leagueOfClub: ReadonlyMap<number, number> = new Map(),
	/** The user's match belongs to the play-out against relegation. */
	playout = false,
	/** By player id; the setup does not hold it. */
	nationalities: ReadonlyMap<number, string | null> = new Map(),
): MatchView {
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const club = (clubId: number): ClubName => ({
		clubId,
		name: names.get(clubId) ?? `#${clubId}`,
	});
	const live = playLive(row.setup, row.seed, row.changes, row.minute);

	const players = new Map<number, PlayerAttributes>();
	for (const team of [row.setup.home, row.setup.away]) {
		for (const p of [...team.eleven, ...team.bench]) {
			if (p) players.set(p.playerId, p);
		}
	}
	const cardsOf = new Map<
		number,
		{ yellow: boolean; red: "second-yellow" | "red" | null }
	>();
	for (const e of live.events) {
		if (e.playerId === null) continue;
		if (e.kind !== "yellow" && e.kind !== "second-yellow" && e.kind !== "red")
			continue;
		const c = cardsOf.get(e.playerId) ?? { yellow: false, red: null };
		if (e.kind === "yellow") c.yellow = true;
		else if (e.kind === "second-yellow") {
			c.yellow = true;
			c.red = "second-yellow";
		} else c.red = "red";
		cardsOf.set(e.playerId, c);
	}
	// Substitutions: who came on, and the order (per side) of the substitution each player took part in.
	const cameOnIds = new Set<number>();
	const subPairOf = new Map<number, number>();
	const subCount = { home: 0, away: 0 };
	for (const e of live.events) {
		if (e.kind !== "sub" || !e.side || e.playerId === null) continue;
		if (e.inPlayerId === undefined) continue;
		const pair = subCount[e.side]++;
		subPairOf.set(e.playerId, pair);
		subPairOf.set(e.inPlayerId, pair);
		cameOnIds.add(e.inPlayerId);
	}
	const viewPlayer = (id: number, liveFit?: number): MatchViewPlayer | null => {
		const p = players.get(id);
		if (!p) return null;
		const yellowCount = row.setup.states[id]?.yellowCount ?? 0;
		return {
			playerId: id,
			name: p.name,
			nationality: nationalities.get(id) ?? null,
			position: p.position,
			overall: round1(p.overall),
			fitness: round1(liveFit ?? row.setup.states[id]?.fitness ?? 100),
			cards: cardsOf.get(id) ?? { yellow: false, red: null },
			yellowCount,
			yellowBanAt: nextYellowBan(
				yellowCount,
				row.setup.round,
				row.setup.totalRounds ?? 38,
			),
			cameOn: cameOnIds.has(id),
			subPair: subPairOf.get(id) ?? null,
		};
	};
	const nameOf = (id: number | null | undefined) =>
		id === null || id === undefined
			? null
			: (players.get(id)?.name ?? `#${id}`);
	/** Rating and short statistics of a player who has been on the pitch; null for the others. */
	const performance = (id: number): MatchViewPerformance | null => {
		const stats = live.stats.players[id];
		if (!stats) return null;
		return {
			rating: live.ratings[id] ?? null,
			stats: {
				goals: stats.goals,
				assists: stats.assists,
				shots: stats.shots,
				keyPasses: stats.keyPasses,
				passes: stats.passes,
				passesOk: stats.passesOk,
				saves: stats.saves,
			},
		};
	};

	const side = (s: Side): MatchViewSide => {
		const team = row.setup[s];
		const v: LiveSideView = live.sides[s];
		const onPitch = new Set(v.slots.map((slot) => slot.playerId));
		return {
			...club(team.clubId),
			tactic: v.tactic,
			subsLeft: v.subsLeft,
			slots: v.slots.map((slot) => {
				const player =
					slot.playerId === null
						? null
						: viewPlayer(slot.playerId, slot.fitness);
				const own = player ? players.get(player.playerId) : undefined;
				return {
					role: slot.role,
					player,
					value: round1(slot.value),
					condition: player ? Math.round(slot.fitness) : null,
					positionFactor:
						own && ROLE_POSITION[slot.role] !== own.position
							? OUT_OF_POSITION_FACTOR
							: 1,
					impulse: live.finished
						? null
						: Math.round(slot.impulse * 100) || null,
					...((player && performance(player.playerId)) ?? {
						rating: null,
						stats: null,
					}),
				};
			}),
			bench: v.bench.flatMap((id) => {
				const p = viewPlayer(id);
				return p ? [p] : [];
			}),
			left: [...team.eleven, ...team.bench].flatMap((p) => {
				if (!p || onPitch.has(p.playerId)) return [];
				const player = viewPlayer(p.playerId);
				const done = performance(p.playerId);
				return player && done ? [{ ...player, ...done }] : [];
			}),
			stats: sideStats(
				live.stats[s],
				possessionShares(live.stats.home.passes, live.stats.away.passes)[s],
			),
			vacancies: v.vacancies,
			lambda: Math.round(v.lambda * 100) / 100,
		};
	};

	const ownStep = row.background.matches.filter(
		(m) =>
			m.step === row.round &&
			(competitionSeasonId === null ||
				m.competitionSeasonId === competitionSeasonId),
	);
	// Once the user's match is over, the others are shown to their end, extra time included.
	const clock = live.finished ? EXTRA_TIME_END : live.minute;
	const others = ownStep.map((m) => {
		const goals = m.goals.filter((g) => g.minute <= clock);
		// A match ends at 120 after extra time, else at 90 (a cup shootout straight after 90').
		const over = clock >= (m.extraTime ? EXTRA_TIME_END : FULL_TIME);
		return {
			fixtureId: m.fixtureId,
			home: club(m.homeClubId),
			away: club(m.awayClubId),
			homeGoals: goals.filter((g) => g.side === "home").length,
			awayGoals: goals.filter((g) => g.side === "away").length,
			goals,
			// Its marks show only once the match is over.
			...(m.extraTime && over ? { extraTime: true } : {}),
			...(m.penalties && over ? { penalties: m.penalties } : {}),
		};
	});

	const roundFixtures = new Set([
		row.fixtureId,
		...ownStep.map((m) => m.fixtureId),
	]);
	const current: PlayedResult[] = [
		...others.map((o) => ({
			fixtureId: o.fixtureId,
			homeClubId: o.home.clubId,
			awayClubId: o.away.clubId,
			homeGoals: o.homeGoals,
			awayGoals: o.awayGoals,
		})),
		{
			fixtureId: row.fixtureId,
			homeClubId: row.setup.home.clubId,
			awayClubId: row.setup.away.clubId,
			homeGoals: live.score.home,
			awayGoals: live.score.away,
		},
	];
	const country =
		leagueApiId === null ? undefined : findCareerLeague(leagueApiId)?.country;
	const cupAt =
		(country === undefined ? null : CALENDAR.cupAt(row.round, country)) ??
		CALENDAR.cupsAt(row.round)[0] ??
		null;
	const cupRound = cupAt?.round ?? null;
	const playoffRound =
		country === undefined ? null : CALENDAR.playoffRoundOf(row.round, country);
	const playoff = playoffRound !== null;
	const played = playoff
		? results
		: [...results.filter((r) => !roundFixtures.has(r.fixtureId)), ...current];
	const table =
		cupRound !== null
			? []
			: buildStandings({
					clubs: clubs.map((c) => ({
						clubId: c.clubId,
						name: c.name,
						code: c.code ?? null,
						logoUrl: c.logoUrl ?? null,
						country: c.country ?? null,
					})),
					// Round order does not matter here: the live table shows no form.
					fixtures: played.map((r) => ({ ...r, round: 0 })),
					results: played,
					goals: [],
				}).table.all;

	const firstLeg = row.setup.knockout?.firstLeg;
	const shootout = live.outcome?.penalties;

	let formationPreview: MatchView["formationPreview"] = null;
	let formationStrength: MatchView["formationStrength"] = null;
	if (row.setup.userSide !== null) {
		const mine = live.sides[row.setup.userSide];
		const onPitch = mine.slots.flatMap((x) => {
			const p = x.playerId === null ? undefined : players.get(x.playerId);
			return p ? [p] : [];
		});
		const slotsOf = {} as Record<FormationId, SlotIds>;
		for (const f of Object.keys(FORMATIONS) as FormationId[]) {
			slotsOf[f] =
				f === mine.tactic.formation
					? mine.slots.map((x) => ({ role: x.role, playerId: x.playerId }))
					: bestElevenFor(onPitch, f).map((x) => ({
							role: x.role,
							playerId: x.player?.playerId ?? null,
						}));
		}
		formationPreview = {} as Record<FormationId, (number | null)[]>;
		for (const f of Object.keys(FORMATIONS) as FormationId[]) {
			formationPreview[f] = slotsOf[f].map((x) => x.playerId);
		}
		const values = new Map(
			mine.slots.flatMap((x) =>
				x.playerId === null ? [] : [[x.playerId, x.value] as const],
			),
		);
		const strength = formationStrengthOf(
			slotsOf,
			players,
			values,
			mine.tactic.style,
		);
		formationStrength = {} as Record<
			FormationId,
			{ attack: number; defense: number }
		>;
		for (const f of Object.keys(FORMATIONS) as FormationId[]) {
			formationStrength[f] = {
				attack: round1(strength[f].attack),
				defense: round1(strength[f].defense),
			};
		}
	}

	return {
		gameId: row.gameId,
		round: row.round,
		fixtureId: row.fixtureId,
		minute: live.minute,
		status: row.status,
		finished: live.finished,
		userSide: row.setup.userSide,
		formationPreview,
		formationStrength,
		score: live.score,
		endMinute:
			live.minute < FULL_TIME || (live.finished && live.minute === FULL_TIME)
				? FULL_TIME
				: EXTRA_TIME_END,
		playoff,
		playoffStage:
			country === undefined || playoffRound === null
				? null
				: playoffStageOf(playoffRound, country, playout),
		cup:
			cupAt === null
				? null
				: {
						cup: cupAt.cup,
						round: cupAt.round,
						homeLeagueApiId: leagueOfClub.get(row.setup.home.clubId) ?? null,
						awayLeagueApiId: leagueOfClub.get(row.setup.away.clubId) ?? null,
					},
		neutral: row.setup.knockout?.neutral ?? false,
		...(firstLeg
			? {
					aggregate: {
						home: live.score.home + firstLeg.home,
						away: live.score.away + firstLeg.away,
					},
				}
			: {}),
		...(shootout
			? {
					penalties: {
						...shootout,
						kicks: live.events.flatMap((e) =>
							e.kind === "penalty" && e.side
								? [
										{
											side: e.side,
											playerId: e.playerId,
											playerName: nameOf(e.playerId),
											scored: e.scored ?? false,
										},
									]
								: [],
						),
					},
				}
			: {}),
		home: side("home"),
		away: side("away"),
		events: live.events
			.map(
				(e): MatchViewEvent => ({
					minute: e.minute,
					side: e.side,
					kind: e.kind,
					playerId: e.playerId,
					playerName: nameOf(e.playerId),
					...(e.inPlayerId !== undefined
						? {
								inPlayerId: e.inPlayerId,
								inPlayerName: nameOf(e.inPlayerId) ?? `#${e.inPlayerId}`,
							}
						: {}),
					...(e.by ? { by: e.by } : {}),
					...(e.formation ? { formation: e.formation } : {}),
					...(e.style ? { style: e.style } : {}),
					...(e.scored !== undefined ? { scored: e.scored } : {}),
					...(e.penalties ? { penalties: e.penalties } : {}),
					...(e.assistPlayerId !== undefined && e.assistPlayerId !== null
						? {
								assistPlayerId: e.assistPlayerId,
								assistName: nameOf(e.assistPlayerId) ?? `#${e.assistPlayerId}`,
							}
						: {}),
					...(e.penalty ? { penalty: true } : {}),
					...(e.outcome ? { outcome: e.outcome } : {}),
				}),
			)
			.reverse(),
		others,
		table,
		zones:
			leagueApiId === null || cupRound !== null
				? []
				: zonesFor(leagueApiId, clubs.length),
	};
}

// --- finish -----------------------------------------------------------------------------------

/** A point of the game: world step `round` of season `seasonNo`. */
export type GamePosition = { seasonNo: number; round: number };

/**
 * Where the game goes after step `at`: the next step of the same season, up to CALENDAR.SEASON_END_POSITION
 * (the season is finished and waits for `startSeason`, which opens the next one).
 */
export function nextPosition(at: GamePosition): GamePosition {
	return {
		seasonNo: at.seasonNo,
		round: Math.min(at.round + 1, CALENDAR.SEASON_END_POSITION),
	};
}

/** A match of a finished round as the coach points read it. */
export type FinishedMatch = Omit<
	PointsMatch,
	"competitionSeasonId" | "playoff"
> & {
	/** Null for the user's match: the row does not store it (it is the home club's competition). */
	competitionSeasonId: number | null;
};

/** A result of a finished round as written to game_result. */
export type RoundResult = {
	fixtureId: number;
	/** Goals after 90 or 120 minutes (without the shootout). */
	homeGoals: number;
	awayGoals: number;
	/** Missing = 90 minutes. */
	extraTime?: boolean;
	/** Shootout score; both missing = no shootout. */
	homePens?: number;
	awayPens?: number;
};

export type RoundFinish = {
	/** Every match of the row's steps: the user's, then his country's, then the other countries'. */
	results: RoundResult[];
	/** The same matches with clubs, step and kickoff ratings (the user's from his setup). */
	matches: FinishedMatch[];
	/** Match models of the countries that played; missing in rows started before the coach points. */
	models?: StoredBackground["models"];
	/** Match model of the user's league (`setup.matchModel`); missing in older rows. */
	ownModel?: MatchModel;
	/** Goals of every match of the row's steps (as many per match as its result). */
	goals: RoundGoal[];
	/** State of every squad player of the clubs that played (live outcome over the background state). */
	states: { playerId: number; state: PlayerState }[];
	/** Every player on the pitch in a match of the row's steps, the user's match first. */
	appearances: RoundAppearance[];
	/** Per player of the user's match who played: cards and injury (for logs/tests). */
	played: {
		playerId: number;
		minutes: number;
		yellow: boolean;
		red: RedCard;
		injured: number;
	}[];
	/** The game's step when the row started (the guard of the game update). */
	from: GamePosition;
	/** Where the game moves. */
	next: GamePosition;
};

function resultOf(
	fixtureId: number,
	score: { home: number; away: number },
	extraTime: boolean | undefined,
	penalties: { home: number; away: number } | undefined,
): RoundResult {
	return {
		fixtureId,
		homeGoals: score.home,
		awayGoals: score.away,
		...(extraTime ? { extraTime: true } : {}),
		...(penalties
			? { homePens: penalties.home, awayPens: penalties.away }
			: {}),
	};
}

const backgroundResult = (m: StoredBackgroundMatch): RoundResult =>
	resultOf(
		m.fixtureId,
		{ home: m.homeGoals, away: m.awayGoals },
		m.extraTime,
		m.penalties,
	);

const backgroundFinished = ({
	goals: _goals,
	extraTime: _extraTime,
	...m
}: StoredBackgroundMatch): FinishedMatch => m;

const backgroundGoals = (matches: StoredBackgroundMatch[]): RoundGoal[] =>
	matches.flatMap((m) => numberGoals(m.fixtureId, m.goals));

/** The appearances of background matches, home before away. Throws for a match without them. */
function backgroundAppearances({
	matches,
	appearances,
}: Pick<StoredBackground, "matches" | "appearances">): RoundAppearance[] {
	return matches.flatMap((m) => {
		const sides = appearances[m.fixtureId];
		if (!sides) {
			throw new Error(`match-flow: no appearances of fixture ${m.fixtureId}`);
		}
		const of = (clubId: number, list: StoredAppearance[]) =>
			list.map(
				([
					playerId,
					minutes,
					yellow,
					red,
					injured,
					rating,
					stats,
				]): RoundAppearance => ({
					fixtureId: m.fixtureId,
					playerId,
					clubId,
					step: m.step,
					minutes,
					yellow: yellow === 1,
					red: RED_CODES[red] ?? "none",
					injured,
					...storedStatColumns(stats),
					rating: rating ?? null,
				}),
			);
		return [...of(m.homeClubId, sides.home), ...of(m.awayClubId, sides.away)];
	});
}

/** Goals after 90 or 120 minutes and, after a shootout, its score. */
export type MatchScore = {
	home: number;
	away: number;
	penalties?: { home: number; away: number };
};

/** The user's match of a live row with `score`, as the coach points read it. */
function ownMatch(
	row: Pick<LiveMatchRow, "fixtureId" | "round" | "setup">,
	score: MatchScore,
): FinishedMatch {
	return {
		fixtureId: row.fixtureId,
		competitionSeasonId: null,
		step: row.round,
		homeClubId: row.setup.home.clubId,
		awayClubId: row.setup.away.clubId,
		homeGoals: score.home,
		awayGoals: score.away,
		...(score.penalties ? { penalties: score.penalties } : {}),
		ratings: kickoffRatings(row.setup),
	};
}

/**
 * The part of a RoundFinish the coach points need, for the user's match alone: what the points
 * preview of the match screen computes from. finishRound builds the same match and models.
 */
export function previewFinish(
	row: LiveRowLite,
	score: MatchScore,
): Pick<RoundFinish, "matches" | "models" | "ownModel"> {
	return {
		matches: [ownMatch(row, score)],
		models: row.background.models,
		ownModel: row.setup.matchModel,
	};
}

/**
 * The background matches of the row, the other countries after the user's. Throws when the row names
 * other countries and `otherBackground` is missing: their matches would be lost.
 */
function backgroundOf(row: LiveMatchRow): StoredOtherBackground {
	const { otherCountries = [] } = row.background;
	if (otherCountries.length === 0) return row.background;
	if (!row.otherBackground) {
		throw new Error(
			`match-flow: no matches of ${otherCountries.join(", ")} in the live row of game ${row.gameId}`,
		);
	}
	return joinCountries([row.background, row.otherBackground]);
}

/**
 * What the end of the round writes; only at the end of the match (endOfMatch: 90, or 120 after
 * extra time): every match of the row's steps, the other countries' included (backgroundOf), the
 * states and the move from the row's first step to the step after the user's match.
 */
export function finishRound(row: LiveMatchRow): FlowResult<RoundFinish> {
	const end = endOfMatch(row);
	if (row.minute < end) return fail("matchStillRunning");
	const live = playLive(row.setup, row.seed, row.changes, end);
	const outcome = live.outcome;
	if (!outcome) return fail("matchStillRunning");

	const background = backgroundOf(row);
	const states = new Map(background.states.map((s) => [s.playerId, s.state]));
	for (const p of outcome.players) states.set(p.playerId, p.state);

	return {
		ok: true,
		results: [
			resultOf(row.fixtureId, live.score, outcome.extraTime, outcome.penalties),
			...background.matches.map(backgroundResult),
		],
		matches: [
			ownMatch(row, { ...live.score, penalties: outcome.penalties }),
			...background.matches.map(backgroundFinished),
		],
		models: background.models,
		ownModel: row.setup.matchModel,
		goals: [
			...numberGoals(
				row.fixtureId,
				live.events.flatMap((e) =>
					e.kind === "goal" && e.side
						? [
								{
									minute: e.minute,
									side: e.side,
									playerId: e.playerId,
									assistPlayerId: e.assistPlayerId ?? null,
									penalty: e.penalty === true,
								},
							]
						: [],
				),
			),
			...backgroundGoals(background.matches),
		],
		states: [...states].map(([playerId, state]) => ({ playerId, state })),
		appearances: [
			...outcome.players.map((p) => ({
				fixtureId: row.fixtureId,
				playerId: p.playerId,
				clubId: p.clubId,
				step: row.round,
				minutes: p.minutes,
				yellow: p.yellow,
				red: p.red,
				injured: p.injured,
				...statColumns(p.stats),
				rating: ratingTenths(p.rating),
			})),
			...backgroundAppearances(background),
		],
		played: outcome.players.map((p) => ({
			playerId: p.playerId,
			minutes: p.minutes,
			yellow: p.yellow,
			red: p.red,
			injured: p.injured,
		})),
		from: {
			seasonNo: row.seasonNo,
			round: row.background.fromStep,
		},
		next: nextPosition({ seasonNo: row.seasonNo, round: row.round }),
	};
}

/**
 * The game's position played fully in the background, every country at once (the user's first),
 * written as one step.
 */
function playPosition(input: StartInput): RoundFinish {
	const { step, seed } = input;
	const own = ownCountryOf(input);
	const played = joinCountries([
		playCountry(input, own, step, step, createRng(seed)),
		...otherCountriesOf(input, own, step, step).map((country) =>
			playCountry(input, country, step, step, countryRng(country, seed)),
		),
	]);
	const from = { seasonNo: input.seasonNo, round: step };
	return {
		results: played.matches.map(backgroundResult),
		matches: played.matches.map(backgroundFinished),
		models: played.models,
		goals: backgroundGoals(played.matches),
		states: played.states,
		appearances: backgroundAppearances(played),
		played: [],
		from,
		next: nextPosition(from),
	};
}

/**
 * Whether the game's position is played as a stage by a user of `country`: a play-off round of his
 * country or a cup position, also one where only another country has a cup.
 */
const isStagePosition = (input: WorldInput, country: string): boolean =>
	CALENDAR.isCupPosition(input.step) ||
	CALENDAR.playoffRoundOf(input.step, country) !== null;

/**
 * A play-off step of the user's country or a cup step (of any country) without his match: every match
 * of the position, in every country (another one may play its league there), played in the background
 * and written as one step (no live row). `notStagePosition` outside those positions
 * (isStagePosition), `stageHasOwnMatch` when the user has a match there
 * (startRound plays it).
 * `roundMoved` when `expected` (the position the caller saw) is no longer the game's. Throws when
 * no country has a match at the step.
 */
export function playStage(
	input: StartInput,
	expected?: GamePosition,
): FlowResult<RoundFinish> {
	if (
		expected &&
		(expected.seasonNo !== input.seasonNo || expected.round !== input.step)
	) {
		return fail("roundMoved");
	}
	if (input.existing === "live") return fail("matchInProgress");
	const own = ownCountryOf(input);
	if (!isStagePosition(input, own)) {
		return fail("notStagePosition");
	}
	const { step } = input;
	const fixtures = [own, ...otherCountriesOf(input, own, step, step)].flatMap(
		(country) => [...countrySteps(input, country, step, step).byStep.values()],
	);
	if (fixtures.flat().some((f) => involves(f, input.clubId))) {
		return fail("stageHasOwnMatch");
	}
	if (fixtures.flat().length === 0) {
		throw new Error(
			`match-flow: no stage matches in step ${input.step} of game ${input.gameId}`,
		);
	}
	return { ok: true, ...playPosition(input) };
}

/**
 * One position played fully in the background while the user has no club (the unemployed
 * career): at a play-off position of his country or a cup position the stage as playStage plays it, at a league
 * position every fixture of that position in every country, written as one step (no live
 * row, no user's match: `played` empty, no `ownModel`). `employed` when the user has a club,
 * `seasonOver` at CALENDAR.SEASON_END_POSITION (startSeason opens the next one), `roundMoved`
 * when `expected` is no longer the game's position, `matchInProgress` with a live row.
 */
export function idleStep(
	input: StartInput,
	expected?: GamePosition,
): FlowResult<RoundFinish> {
	if (input.clubId !== null) return fail("employed");
	if (
		expected &&
		(expected.seasonNo !== input.seasonNo || expected.round !== input.step)
	) {
		return fail("roundMoved");
	}
	if (input.existing === "live") return fail("matchInProgress");
	if (input.step >= CALENDAR.SEASON_END_POSITION) return fail("seasonOver");
	const own = ownCountryOf(input);
	if (isStagePosition(input, own)) {
		return playStage(input, expected);
	}
	return { ok: true, ...playPosition(input) };
}
