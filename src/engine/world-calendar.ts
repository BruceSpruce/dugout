// The world calendar of a career: the league steps of the world are WORLD_STEPS. A country plays its
// leagues in steps 1..lastLeagueStepOf(country) and its promotion play-offs right after them
// (COUNTRY_SEASONS). A league with R rounds plays round r in step ceil(r * lastStep / R), so it
// pauses in lastStep - R steps and plays its last round in the country's last step, like every other
// league of the country; the numbers of rounds whose even spread would pause before a cup round have
// their own pauses. A "position" is the place in the season (dugout_game.current_round): the league
// steps with cup rounds inserted after some of them (calendarOf), then the play-offs and the season
// end. Position 0 (SEASON_START_POSITION) comes before league step 1: only a cup round "after step 0"
// (the Community Shield) is played there, and it moves no other position. Positions are the same for
// every country, but one position can be a league step in one country and a play-off round in
// another, so what is played there is always asked per country.
// Pure module: no imports outside src/engine/.

import {
	CAREER_COUNTRIES,
	type CareerCountry,
	isMarketCountry,
} from "./career-leagues";

/** League steps of a world season (of the country with the longest one). */
export const WORLD_STEPS = 46;

/**
 * Play-off rounds of a country without its own entry in COUNTRY_SEASONS, England among them: two
 * semi-final legs and the final. For any other country read playoffRoundsOf.
 */
export const PLAYOFF_ROUNDS = 3;

/** The end of a country's season. */
type CountrySeason = {
	/** Last league step: every league of the country plays its last round there. */
	readonly lastStep: number;
	/** Rounds of its play-offs, one position each, the last one right before the season end; 0 = none. */
	readonly playoffRounds: number;
	/**
	 * Steps without a match per number of rounds, for the numbers whose even spread would pause in
	 * the step of a cup slot (CUP_SLOTS).
	 */
	readonly pauses: Readonly<Record<number, readonly number[]>>;
};

/** A country without its own entry (England; the test country of career:smoke --split-country). */
const STANDARD_SEASON: CountrySeason = {
	lastStep: WORLD_STEPS,
	playoffRounds: PLAYOFF_ROUNDS,
	// The even spread of 34 rounds would pause in 16, 20, 31, 39 and 43: those come one step later.
	pauses: { 34: [1, 4, 8, 12, 17, 21, 24, 27, 32, 35, 40, 44] },
};

/** A country played in the background only: one league with the pauses of England and no play-offs. */
const BACKGROUND_SEASON: CountrySeason = {
	...STANDARD_SEASON,
	playoffRounds: 0,
};

const COUNTRY_SEASONS: ReadonlyMap<string, CountrySeason> = new Map([
	...CAREER_COUNTRIES.filter((c) => !isMarketCountry(c)).map(
		(c): [string, CountrySeason] => [c, BACKGROUND_SEASON],
	),
	[
		"Spain",
		{
			lastStep: 45,
			// Both the semi-finals and the final have two legs.
			playoffRounds: 4,
			// Even spread moved off the cup slots; there is no step in which every league pauses.
			pauses: {
				34: [3, 6, 10, 14, 18, 23, 27, 32, 35, 38, 42],
				38: [3, 10, 17, 23, 29, 35, 42],
				42: [8, 24, 38],
			},
		},
	],
]);

const seasonOf = (country: string): CountrySeason =>
	COUNTRY_SEASONS.get(country) ?? STANDARD_SEASON;

/**
 * Whether play-off round `round` of a country is a final of one match on a neutral pitch: the last
 * round, when the rounds before it are pairs of legs (England). In Spain the final has two legs.
 */
export const isSingleFinal = (round: number, country: string): boolean =>
	round === playoffRoundsOf(country) && round % 2 === 1;

/**
 * What a play-off match is: a leg of a semi-final, the single final (England), a leg of a two-legged
 * one (Spain) or a leg of the play-out against relegation (`round.playoffs.stage.*`).
 */
export type PlayoffStage =
	| "semi1"
	| "semi2"
	| "final"
	| "final1"
	| "final2"
	| "playout1"
	| "playout2";

/**
 * The stage of play-off round `round` of a country, `playout` = in its play-out against relegation
 * (two rounds); null for a round it does not have.
 */
export function playoffStageOf(
	round: number,
	country: string,
	playout = false,
): PlayoffStage | null {
	if (playout) return (["playout1", "playout2"] as const)[round - 1] ?? null;
	if (round > playoffRoundsOf(country)) return null;
	if (isSingleFinal(round, country)) return "final";
	return (["semi1", "semi2", "final1", "final2"] as const)[round - 1] ?? null;
}

/** The last league step of a country (46 without its own entry). */
export const lastLeagueStepOf = (country: string): number =>
	seasonOf(country).lastStep;

/** The number of play-off rounds of a country (3 without its own entry). */
export const playoffRoundsOf = (country: string): number =>
	seasonOf(country).playoffRounds;

const checkRounds = (totalRounds: number, lastStep: number) => {
	if (
		!Number.isInteger(totalRounds) ||
		totalRounds < 1 ||
		totalRounds > lastStep
	) {
		throw new Error(
			`world-calendar: totalRounds ${totalRounds} outside 1..${lastStep}`,
		);
	}
};

/** Per season: step of round r at index r - 1, for the numbers of rounds in its `pauses`. */
const PAUSED_STEPS = new Map(
	[STANDARD_SEASON, ...COUNTRY_SEASONS.values()].map((season) => [
		season,
		new Map(
			Object.entries(season.pauses).map(([totalRounds, pauses]) => [
				Number(totalRounds),
				Array.from({ length: season.lastStep }, (_, i) => i + 1).filter(
					(step) => !pauses.includes(step),
				),
			]),
		),
	]),
);

/** World step of round `round` (1..totalRounds) of a league of `country` with `totalRounds` rounds. */
export function stepOfRound(
	round: number,
	totalRounds: number,
	country: string,
): number {
	const season = seasonOf(country);
	checkRounds(totalRounds, season.lastStep);
	return (
		PAUSED_STEPS.get(season)?.get(totalRounds)?.[round - 1] ??
		Math.ceil((round * season.lastStep) / totalRounds)
	);
}

/** Rounds a league of `country` with `totalRounds` rounds plays in world step `step` (0 or 1 of them). */
export function roundsAtStep(
	step: number,
	totalRounds: number,
	country: string,
): number[] {
	const round = roundAtStep(step, totalRounds, country);
	return round <= totalRounds &&
		stepOfRound(round, totalRounds, country) === step
		? [round]
		: [];
}

/**
 * The nearest step >= `step` in which a league of `country` with `ownTotalRounds` rounds plays;
 * throws for a step outside 1..lastLeagueStepOf(country) (every league has a match in the last one).
 */
export function nextOwnStep(
	step: number,
	ownTotalRounds: number,
	country: string,
): number {
	const last = lastLeagueStepOf(country);
	if (!Number.isInteger(step) || step < 1 || step > last) {
		throw new Error(`world-calendar: step ${step} outside 1..${last}`);
	}
	for (let s = step; s <= last; s++) {
		if (roundsAtStep(s, ownTotalRounds, country).length > 0) return s;
	}
	throw new Error("world-calendar: no round in the last step");
}

/**
 * The first round of a league of `country` that is not played before world step `step`: the
 * league's current round at that step (totalRounds + 1 when its season is over).
 */
export function roundAtStep(
	step: number,
	totalRounds: number,
	country: string,
): number {
	checkRounds(totalRounds, lastLeagueStepOf(country));
	let r = 1;
	while (r <= totalRounds && stepOfRound(r, totalRounds, country) < step) r++;
	return r;
}

// --- positions: league steps with cup rounds between them -----------------------------------

/** Competition id (API-Football) of the League Cup. */
export const LEAGUE_CUP_ID = 48;
/** Competition id (API-Football) of the FA Cup. */
export const FA_CUP_ID = 45;
/** Competition id (API-Football) of the Copa del Rey. */
export const COPA_DEL_REY_ID = 143;
/** Competition id (API-Football) of the Community Shield. */
export const COMMUNITY_SHIELD_ID = 528;
/** Competition id (API-Football) of the Supercopa de España. */
export const SUPERCOPA_ID = 556;
/** A cup of the career, by its competition id. */
export type CupId =
	| typeof LEAGUE_CUP_ID
	| typeof FA_CUP_ID
	| typeof COPA_DEL_REY_ID
	| typeof COMMUNITY_SHIELD_ID
	| typeof SUPERCOPA_ID;

/**
 * The super cups: their clubs and pairs follow from the season before (super-cups.ts), so no round
 * is drawn. Everything outside this module reads it as CupRules.superCup.
 */
export const isSuperCup = (cup: CupId): boolean =>
	cup === COMMUNITY_SHIELD_ID || cup === SUPERCOPA_ID;

/** The country whose clubs play each cup. */
export const CUP_COUNTRY: Readonly<Record<CupId, CareerCountry>> = {
	[LEAGUE_CUP_ID]: "England",
	[FA_CUP_ID]: "England",
	[COPA_DEL_REY_ID]: "Spain",
	[COMMUNITY_SHIELD_ID]: "England",
	[SUPERCOPA_ID]: "Spain",
};

/**
 * League steps after which the League Cup rounds 1..7 are played. Leagues of 34, 38, 42 and 46
 * rounds play in each of these steps (PL pauses in 1, 6, 12, 18, 24, 29, 35, 41), so a live league
 * row never has to cover a cup round.
 */
export const LEAGUE_CUP_AFTER_LEAGUE_STEPS: readonly number[] = [
	2, 5, 9, 15, 22, 30, 36,
];

/**
 * League steps after which the FA Cup rounds 1..9 (Q, R1-R5, QF, SF, F) are played; distinct
 * from the League Cup slots and played by leagues of 34, 38, 42 and 46 rounds (calendar tests).
 */
export const FA_CUP_AFTER_LEAGUE_STEPS: readonly number[] = [
	11, 16, 20, 26, 31, 34, 39, 43, 45,
];

/**
 * League steps after which the Copa del Rey rounds 1..9 are played (7 and 8 = the legs of the
 * semi-final). Every one of them is also a slot of an English cup, so the Copa adds no position to
 * the season and the careers from before it keep their calendar; every Spanish league plays in each
 * of them (calendar tests).
 */
export const COPA_DEL_REY_AFTER_LEAGUE_STEPS: readonly number[] = [
	5, 11, 16, 22, 26, 31, 36, 39, 45,
];

/** The Community Shield is played before league step 1. */
export const COMMUNITY_SHIELD_AFTER_LEAGUE_STEPS: readonly number[] = [0];

/**
 * League steps after which the semi-finals and the final of the Supercopa de España are played:
 * slots of English cups without a Copa del Rey round, so it adds no position either.
 */
export const SUPERCOPA_AFTER_LEAGUE_STEPS: readonly number[] = [15, 20];

/** Slot lists of every cup (round k after slots[k - 1]). */
export const CUP_SLOTS: Readonly<Record<CupId, readonly number[]>> = {
	[LEAGUE_CUP_ID]: LEAGUE_CUP_AFTER_LEAGUE_STEPS,
	[FA_CUP_ID]: FA_CUP_AFTER_LEAGUE_STEPS,
	[COPA_DEL_REY_ID]: COPA_DEL_REY_AFTER_LEAGUE_STEPS,
	[COMMUNITY_SHIELD_ID]: COMMUNITY_SHIELD_AFTER_LEAGUE_STEPS,
	[SUPERCOPA_ID]: SUPERCOPA_AFTER_LEAGUE_STEPS,
};

/**
 * Position a season starts at: that of a cup round "after step 0". The summer (windows, messages,
 * spells) holds this position; careers from before it have 1 there, so read "summer" as
 * isSummerPosition.
 */
export const SEASON_START_POSITION = 0;

/** Position of league step 1; a season without the Community Shield starts here. */
export const FIRST_LEAGUE_POSITION = 1;

/** Whether a stored position is that of a summer, of a career from before position 0 too. */
export const isSummerPosition = (position: number): boolean =>
	position <= FIRST_LEAGUE_POSITION;

/**
 * Positions between the draw of a cup round and the round itself: a round is drawn and shown one
 * league step before it is played (no two cup positions are consecutive, so the draw position is
 * always a league position).
 */
export const CUP_DRAW_LEAD = 1;

/** A cup round: cup `cup`, round 1..cupRounds(cup). */
export type CupRound = { readonly cup: CupId; readonly round: number };

/** The positions of a season with the rounds of some cups between the league steps. */
export type WorldCalendar = {
	/** Cups with at least one round in this calendar, by competition id ascending. */
	readonly cups: readonly CupId[];
	/** League steps after which the rounds of `cup` are played (round k after slots[k - 1]); [] for a cup without slots. */
	cupSlots(cup: CupId): readonly number[];
	/** Rounds of `cup` in this calendar (0 for a cup without slots). */
	cupRounds(cup: CupId): number;
	/** Positions of the play-off rounds of a country with PLAYOFF_ROUNDS of them (England). */
	readonly PLAYOFF_POSITIONS: {
		readonly semi1: number;
		readonly semi2: number;
		readonly final: number;
	};
	/** Position of a finished season: nothing is played, the next season waits to be started. */
	readonly SEASON_END_POSITION: number;
	/** Position of league step `step` (1..WORLD_STEPS). */
	positionOfLeagueStep(step: number): number;
	/**
	 * World league step at `position`; null at a cup position and after the last step. In a country
	 * whose leagues have ended it is a play-off position: isLeaguePosition tells them apart.
	 */
	leagueStepOf(position: number): number | null;
	/**
	 * Cup and round the clubs of `country` play at `position`; null elsewhere (two cups of one country
	 * never share a position).
	 */
	cupAt(position: number, country: string): CupRound | null;
	/** Every cup round played at `position`, by country (CAREER_COUNTRIES); [] elsewhere. */
	cupsAt(position: number): readonly CupRound[];
	/** True when a cup round of any country is played at `position`. */
	isCupPosition(position: number): boolean;
	/** Position of round `round` (1..cupRounds(cup)) of `cup`; throws outside. */
	positionOfCupRound(cup: CupId, round: number): number;
	/**
	 * Position at which round `round` of `cup` is drawn and revealed: CUP_DRAW_LEAD positions before
	 * its cup position (always a league position). A super cup has no draw, its round is known from
	 * here on: round 1 the same lead (at least the season start), a later one right after the round
	 * before. Throws like positionOfCupRound.
	 */
	cupDrawPosition(cup: CupId, round: number): number;
	/** Play-off round (1..playoffRoundsOf) of `country` at `position`; null outside its play-offs. */
	playoffRoundOf(position: number, country: string): number | null;
	/** Position of play-off round `round` (1..playoffRoundsOf) of `country`. */
	positionOfPlayoffRound(round: number, country: string): number;
	/** True when `position` is a league step of `country`. */
	isLeaguePosition(position: number, country: string): boolean;
	/**
	 * The league step at `position`, at a cup position the league step after it, after the last
	 * league position WORLD_STEPS + 1 (the step a league's current round is read at; in a country
	 * whose leagues have ended every such step gives totalRounds + 1); step 1 at the season start,
	 * throws below it.
	 */
	upcomingLeagueStep(position: number): number;
	/**
	 * The nearest league position >= `position` (a league position of `country`) at which a league of
	 * `country` with `ownTotalRounds` rounds plays. It never crosses a cup position: throws when the
	 * league has no match before the next cup round (calendar tests prove it cannot happen for 34,
	 * 38, 42 and 46 rounds, in Spain 34, 38 and 42).
	 */
	nextOwnPosition(
		position: number,
		ownTotalRounds: number,
		country: string,
	): number;
};

const isStep = (step: number) =>
	Number.isInteger(step) && step >= 1 && step <= WORLD_STEPS;

const CUP_IDS: readonly CupId[] = [
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	COPA_DEL_REY_ID,
	COMMUNITY_SHIELD_ID,
	SUPERCOPA_ID,
];

/** Place of a cup's country in CAREER_COUNTRIES. */
const countryOrder = (cup: CupId): number =>
	CAREER_COUNTRIES.indexOf(CUP_COUNTRY[cup]);

/**
 * The calendar with the rounds of each cup after its league steps `cups[cup]` (strictly
 * increasing, each in 0..WORLD_STEPS - 1; step 0 = before the leagues, at SEASON_START_POSITION,
 * which moves no other position; the steps of the cups of one country distinct, cups of two
 * countries can share a step and then its position). With `{}` the positions equal the world steps
 * (play-offs 47-49, end 50).
 */
export function calendarOf(
	cups: Partial<Record<CupId, readonly number[]>>,
): WorldCalendar {
	const slotsOf = new Map<CupId, number[]>();
	for (const key of Object.keys(cups)) {
		const cup = Number(key) as CupId;
		if (!CUP_IDS.includes(cup)) {
			throw new Error(`world-calendar: unknown cup ${key}`);
		}
		const list = cups[cup] ?? [];
		for (const [i, step] of list.entries()) {
			const previous = i === 0 ? -1 : (list[i - 1] as number);
			if (!Number.isInteger(step) || step <= previous || step >= WORLD_STEPS) {
				throw new Error(
					`world-calendar: cup ${cup} slots ${list.join(",")} not increasing in 0..${WORLD_STEPS - 1}`,
				);
			}
		}
		if (list.length > 0) slotsOf.set(cup, [...list]);
	}
	/** The cup rounds after each league step that has any, by country. */
	const roundsAfter = new Map<number, CupRound[]>();
	for (const cup of [...slotsOf.keys()].sort(
		(a, b) => countryOrder(a) - countryOrder(b),
	)) {
		for (const [i, step] of (slotsOf.get(cup) ?? []).entries()) {
			const rounds = roundsAfter.get(step) ?? [];
			if (rounds.some((r) => CUP_COUNTRY[r.cup] === CUP_COUNTRY[cup])) {
				throw new Error(
					`world-calendar: two cups of ${CUP_COUNTRY[cup]} after league step ${step}`,
				);
			}
			rounds.push({ cup, round: i + 1 });
			roundsAfter.set(step, rounds);
		}
	}
	/** League steps followed by a cup position, ascending: one position each (step 0 adds none). */
	const cupSteps = [...roundsAfter.keys()]
		.filter((step) => step > 0)
		.sort((a, b) => a - b);
	const cupPositions = cupSteps.map((step, i) => step + i + 1);
	const cupsByPosition = new Map<number, readonly CupRound[]>(
		cupSteps.map((step, i) => [
			cupPositions[i] as number,
			roundsAfter.get(step) ?? [],
		]),
	);
	const beforeLeagues = roundsAfter.get(0);
	if (beforeLeagues) cupsByPosition.set(SEASON_START_POSITION, beforeLeagues);
	/** Cup positions before league step `step`. */
	const cupsBefore = (step: number) => cupSteps.filter((s) => s < step).length;
	const lastLeague = WORLD_STEPS + cupSteps.length;
	const playoffs = {
		semi1: lastLeague + 1,
		semi2: lastLeague + 2,
		final: lastLeague + PLAYOFF_ROUNDS,
	} as const;
	const seasonEnd = lastLeague + PLAYOFF_ROUNDS + 1;
	/** Position before the first play-off round of the country: its play-offs end the season. */
	const beforePlayoffs = (country: string) =>
		seasonEnd - 1 - playoffRoundsOf(country);

	const positionOfLeagueStep = (step: number): number => {
		if (!isStep(step)) {
			throw new Error(`world-calendar: step ${step} outside 1..${WORLD_STEPS}`);
		}
		return step + cupsBefore(step);
	};
	const cupsAt = (position: number): readonly CupRound[] =>
		cupsByPosition.get(position) ?? [];
	const cupAt = (position: number, country: string): CupRound | null =>
		cupsAt(position).find((r) => CUP_COUNTRY[r.cup] === country) ?? null;
	const leagueStepOf = (position: number): number | null => {
		if (!Number.isInteger(position) || position < 1 || position > lastLeague) {
			return null;
		}
		if (cupsByPosition.has(position)) return null;
		return position - cupPositions.filter((p) => p < position).length;
	};
	const isLeaguePosition = (position: number, country: string): boolean => {
		const step = leagueStepOf(position);
		return step !== null && step <= lastLeagueStepOf(country);
	};
	const nextOwnPosition = (
		position: number,
		ownTotalRounds: number,
		country: string,
	) => {
		const step = leagueStepOf(position);
		if (step === null || !isLeaguePosition(position, country)) {
			throw new Error(
				`world-calendar: position ${position} is not a league step of ${country}`,
			);
		}
		const own = nextOwnStep(step, ownTotalRounds, country);
		const next = positionOfLeagueStep(own);
		if (cupPositions.some((p) => p > position && p < next)) {
			throw new Error(
				`world-calendar: a league of ${ownTotalRounds} rounds has no step between position ${position} and the next cup round`,
			);
		}
		return next;
	};
	const cupSlots = (cup: CupId): readonly number[] => slotsOf.get(cup) ?? [];
	const positionOfCupRound = (cup: CupId, round: number): number => {
		const step = cupSlots(cup)[round - 1];
		const p =
			step === undefined
				? undefined
				: step === 0
					? SEASON_START_POSITION
					: cupPositions[cupSteps.indexOf(step)];
		if (p === undefined) {
			throw new Error(
				`world-calendar: cup ${cup} round ${round} outside 1..${cupSlots(cup).length}`,
			);
		}
		return p;
	};

	return {
		cups: [...slotsOf.keys()].sort((a, b) => a - b),
		cupSlots,
		cupRounds: (cup) => cupSlots(cup).length,
		PLAYOFF_POSITIONS: playoffs,
		SEASON_END_POSITION: seasonEnd,
		positionOfLeagueStep,
		leagueStepOf,
		cupAt,
		cupsAt,
		isCupPosition: (position) => cupsByPosition.has(position),
		positionOfCupRound,
		cupDrawPosition: (cup, round) => {
			const position = positionOfCupRound(cup, round);
			if (!isSuperCup(cup)) return position - CUP_DRAW_LEAD;
			return round === 1
				? Math.max(SEASON_START_POSITION, position - CUP_DRAW_LEAD)
				: positionOfCupRound(cup, round - 1) + 1;
		},
		playoffRoundOf: (position, country) => {
			const round = position - beforePlayoffs(country);
			return Number.isInteger(round) &&
				round >= 1 &&
				round <= playoffRoundsOf(country)
				? round
				: null;
		},
		positionOfPlayoffRound: (round, country) => {
			const rounds = playoffRoundsOf(country);
			if (!Number.isInteger(round) || round < 1 || round > rounds) {
				throw new Error(
					`world-calendar: play-off round ${round} of ${country} outside 1..${rounds}`,
				);
			}
			return beforePlayoffs(country) + round;
		},
		isLeaguePosition,
		upcomingLeagueStep: (position) => {
			if (!Number.isInteger(position) || position < SEASON_START_POSITION) {
				throw new Error(
					`world-calendar: position ${position} below ${SEASON_START_POSITION}`,
				);
			}
			for (let p = position; p <= lastLeague; p++) {
				const step = leagueStepOf(p);
				if (step !== null) return step;
			}
			return WORLD_STEPS + 1;
		},
		nextOwnPosition,
	};
}

/**
 * The active calendar of every career: the whole app reads positions through it. The Community
 * Shield at position 0, the Supercopa de España at 20 and 27, League Cup rounds at positions 3, 7, 12, 20, 30, 40, 49, FA Cup rounds (Q, R1-R5, QF, SF, F) at 15, 22, 27, 35,
 * 42, 46, 53, 58, 61, Copa del Rey rounds at 7, 15, 22, 30, 35, 42, 49, 53, 61; season end 66. England: the last league step at 62, play-offs 63-65; Spain: the
 * last league step at 60, play-offs 62-65.
 */
export const CALENDAR: WorldCalendar = calendarOf(CUP_SLOTS);

/** Whether every league of a country has played its last round before a position, with or without play-offs. */
export const isLeagueOver = (position: number, country: string): boolean =>
	position > CALENDAR.positionOfLeagueStep(lastLeagueStepOf(country));

/**
 * The position against which drawn cup rounds are revealed: the position of the human's upcoming
 * own league match while he has a club (`ownTotalRounds` set) and the game stands at a league
 * position of his league's `country` (his step write covers every position up to that match), else
 * the step itself.
 */
export function revealPosition(
	step: number,
	ownTotalRounds: number | null,
	country: string,
	calendar: WorldCalendar = CALENDAR,
): number {
	return ownTotalRounds !== null && calendar.isLeaguePosition(step, country)
		? calendar.nextOwnPosition(step, ownTotalRounds, country)
		: step;
}

// --- coach windows ----------------------------------------------------------------------------

/** League steps played before the winter coach window (the window runs after this step). */
export const WINTER_WINDOW_AFTER_LEAGUE_STEP = 23;

/**
 * Whether a step write from position `from` to position `next` runs the winter coach window: its
 * range contains the position of league step WINTER_WINDOW_AFTER_LEAGUE_STEP (a write can cover
 * more than one step when the user's league pauses).
 */
export function isWinterWindowWrite(
	from: number,
	next: number,
	calendar: WorldCalendar = CALENDAR,
): boolean {
	const p = calendar.positionOfLeagueStep(WINTER_WINDOW_AFTER_LEAGUE_STEP);
	return from <= p && next > p;
}
