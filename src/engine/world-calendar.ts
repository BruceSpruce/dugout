// The world calendar of a career: every league of the world plays its season in WORLD_STEPS
// steps. A league with R <= WORLD_STEPS rounds plays round r in step ceil(r * WORLD_STEPS / R), so
// it pauses in WORLD_STEPS - R steps and plays its last round in the last step, like every other
// league. A league of 34 rounds has its own pauses (PAUSES), to play before every cup round. A "position" is the place in the season (dugout_game.current_round): the league steps
// with cup rounds inserted after some of them (calendarOf), then the play-offs and the season end.
// Pure module: no imports outside src/engine/.

/** Steps of a world season. */
export const WORLD_STEPS = 46;

/** Rounds of a play-off competition: two semi-final legs and the final. */
export const PLAYOFF_ROUNDS = 3;

const checkRounds = (totalRounds: number) => {
	if (
		!Number.isInteger(totalRounds) ||
		totalRounds < 1 ||
		totalRounds > WORLD_STEPS
	) {
		throw new Error(
			`world-calendar: totalRounds ${totalRounds} outside 1..${WORLD_STEPS}`,
		);
	}
};

/**
 * Steps without a match, for the numbers of rounds whose even spread would pause in the step of a
 * cup slot (CUP_SLOTS): 34 rounds would pause in 16, 20, 31, 39 and 43, so those five pauses come
 * one step later.
 */
const PAUSES: Readonly<Record<number, readonly number[]>> = {
	34: [1, 4, 8, 12, 17, 21, 24, 27, 32, 35, 40, 44],
};

/** Step of round r at index r - 1, for the numbers of rounds in PAUSES. */
const PAUSED_STEPS = new Map(
	Object.entries(PAUSES).map(([totalRounds, pauses]) => [
		Number(totalRounds),
		Array.from({ length: WORLD_STEPS }, (_, i) => i + 1).filter(
			(step) => !pauses.includes(step),
		),
	]),
);

/** World step of round `round` (1..totalRounds) of a league with `totalRounds` rounds. */
export function stepOfRound(round: number, totalRounds: number): number {
	checkRounds(totalRounds);
	return (
		PAUSED_STEPS.get(totalRounds)?.[round - 1] ??
		Math.ceil((round * WORLD_STEPS) / totalRounds)
	);
}

/** Rounds a league with `totalRounds` rounds plays in world step `step` (0 or 1 of them). */
export function roundsAtStep(step: number, totalRounds: number): number[] {
	const round = roundAtStep(step, totalRounds);
	return round <= totalRounds && stepOfRound(round, totalRounds) === step
		? [round]
		: [];
}

/**
 * The nearest step >= `step` in which a league with `ownTotalRounds` rounds plays; throws for a
 * step outside 1..WORLD_STEPS (the last step always has a match of every league).
 */
export function nextOwnStep(step: number, ownTotalRounds: number): number {
	if (!Number.isInteger(step) || step < 1 || step > WORLD_STEPS) {
		throw new Error(`world-calendar: step ${step} outside 1..${WORLD_STEPS}`);
	}
	for (let s = step; s <= WORLD_STEPS; s++) {
		if (roundsAtStep(s, ownTotalRounds).length > 0) return s;
	}
	throw new Error("world-calendar: no round in the last step");
}

/**
 * The first round of a league that is not played before world step `step`: the league's
 * current round at that step (totalRounds + 1 when the season is over).
 */
export function roundAtStep(step: number, totalRounds: number): number {
	checkRounds(totalRounds);
	let r = 1;
	while (r <= totalRounds && stepOfRound(r, totalRounds) < step) r++;
	return r;
}

// --- positions: league steps with cup rounds between them -----------------------------------

/** Competition id (API-Football) of the League Cup. */
export const LEAGUE_CUP_ID = 48;
/** Competition id (API-Football) of the FA Cup. */
export const FA_CUP_ID = 45;
/** A cup of the career, by its competition id. */
export type CupId = typeof LEAGUE_CUP_ID | typeof FA_CUP_ID;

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

/** Slot lists of every cup (round k after slots[k - 1]). */
export const CUP_SLOTS: Readonly<Record<CupId, readonly number[]>> = {
	[LEAGUE_CUP_ID]: LEAGUE_CUP_AFTER_LEAGUE_STEPS,
	[FA_CUP_ID]: FA_CUP_AFTER_LEAGUE_STEPS,
};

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
	/** Position of the play-off rounds, after the last league step and every cup round. */
	readonly PLAYOFF_POSITIONS: {
		readonly semi1: number;
		readonly semi2: number;
		readonly final: number;
	};
	/** Position of a finished season: nothing is played, the next season waits to be started. */
	readonly SEASON_END_POSITION: number;
	/** Position of league step `step` (1..WORLD_STEPS). */
	positionOfLeagueStep(step: number): number;
	/** League step played at `position`; null at a cup, play-off or end position. */
	leagueStepOf(position: number): number | null;
	/** Cup and round played at `position`; null elsewhere (two cups never share a position). */
	cupAt(position: number): CupRound | null;
	/** True when a cup round is played at `position`. */
	isCupPosition(position: number): boolean;
	/** Position of round `round` (1..cupRounds(cup)) of `cup`; throws outside. */
	positionOfCupRound(cup: CupId, round: number): number;
	/**
	 * Position at which round `round` of `cup` is drawn and revealed: CUP_DRAW_LEAD positions before
	 * its cup position (always a league position); throws like positionOfCupRound.
	 */
	cupDrawPosition(cup: CupId, round: number): number;
	/** Play-off round (1..PLAYOFF_ROUNDS) played at `position`; null outside the play-offs. */
	playoffRoundOf(position: number): number | null;
	/** Position of play-off round `round` (1..PLAYOFF_ROUNDS). */
	positionOfPlayoffRound(round: number): number;
	/** True when a league step is played at `position`. */
	isLeaguePosition(position: number): boolean;
	/**
	 * The league step at `position`, at a cup position the league step after it, after the last
	 * league position WORLD_STEPS + 1 (the step a league's current round is read at); throws below 1.
	 */
	upcomingLeagueStep(position: number): number;
	/**
	 * The nearest league position >= `position` (a league position) at which a league with
	 * `ownTotalRounds` rounds plays. It never crosses a cup position: throws when the league has
	 * no match before the next cup round (calendar tests prove it cannot happen for 34, 38, 42, 46).
	 */
	nextOwnPosition(position: number, ownTotalRounds: number): number;
};

const isStep = (step: number) =>
	Number.isInteger(step) && step >= 1 && step <= WORLD_STEPS;

const CUP_IDS: readonly CupId[] = [FA_CUP_ID, LEAGUE_CUP_ID];

/**
 * The calendar with the rounds of each cup after its league steps `cups[cup]` (strictly
 * increasing, each in 1..WORLD_STEPS - 1; the steps of all cups distinct). With `{}` the positions
 * equal the world steps (play-offs 47-49, end 50).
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
			const previous = i === 0 ? 0 : (list[i - 1] as number);
			if (!Number.isInteger(step) || step <= previous || step >= WORLD_STEPS) {
				throw new Error(
					`world-calendar: cup ${cup} slots ${list.join(",")} not increasing in 1..${WORLD_STEPS - 1}`,
				);
			}
		}
		if (list.length > 0) slotsOf.set(cup, [...list]);
	}
	/** Every cup round, in the order of its league step. */
	const all = [...slotsOf.entries()]
		.flatMap(([cup, list]) =>
			list.map((step, i) => ({ cup, round: i + 1, step })),
		)
		.sort((a, b) => a.step - b.step);
	for (const [i, slot] of all.entries()) {
		if (i > 0 && all[i - 1]?.step === slot.step) {
			throw new Error(
				`world-calendar: two cups after league step ${slot.step}`,
			);
		}
	}
	const cupPositions = all.map((slot, i) => slot.step + i + 1);
	const cupByPosition = new Map<number, CupRound>(
		all.map((slot, i) => [
			cupPositions[i] as number,
			{ cup: slot.cup, round: slot.round },
		]),
	);
	/** Cup rounds played before league step `step`. */
	const cupsBefore = (step: number) => all.filter((s) => s.step < step).length;
	const lastLeague = WORLD_STEPS + all.length;
	const playoffs = {
		semi1: lastLeague + 1,
		semi2: lastLeague + 2,
		final: lastLeague + PLAYOFF_ROUNDS,
	} as const;

	const positionOfLeagueStep = (step: number): number => {
		if (!isStep(step)) {
			throw new Error(`world-calendar: step ${step} outside 1..${WORLD_STEPS}`);
		}
		return step + cupsBefore(step);
	};
	const cupAt = (position: number): CupRound | null =>
		cupByPosition.get(position) ?? null;
	const leagueStepOf = (position: number): number | null => {
		if (!Number.isInteger(position) || position < 1 || position > lastLeague) {
			return null;
		}
		if (cupByPosition.has(position)) return null;
		return position - cupPositions.filter((p) => p < position).length;
	};
	const nextOwnPosition = (position: number, ownTotalRounds: number) => {
		const step = leagueStepOf(position);
		if (step === null) {
			throw new Error(
				`world-calendar: position ${position} is not a league step`,
			);
		}
		const own = nextOwnStep(step, ownTotalRounds);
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
		const i = all.findIndex((s) => s.cup === cup && s.round === round);
		const p = cupPositions[i];
		if (!Number.isInteger(round) || p === undefined) {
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
		SEASON_END_POSITION: lastLeague + PLAYOFF_ROUNDS + 1,
		positionOfLeagueStep,
		leagueStepOf,
		cupAt,
		isCupPosition: (position) => cupByPosition.has(position),
		positionOfCupRound,
		cupDrawPosition: (cup, round) =>
			positionOfCupRound(cup, round) - CUP_DRAW_LEAD,
		playoffRoundOf: (position) => {
			const round = position - lastLeague;
			return Number.isInteger(round) && round >= 1 && round <= PLAYOFF_ROUNDS
				? round
				: null;
		},
		positionOfPlayoffRound: (round) => {
			if (!Number.isInteger(round) || round < 1 || round > PLAYOFF_ROUNDS) {
				throw new Error(
					`world-calendar: play-off round ${round} outside 1..${PLAYOFF_ROUNDS}`,
				);
			}
			return lastLeague + round;
		},
		isLeaguePosition: (position) => leagueStepOf(position) !== null,
		upcomingLeagueStep: (position) => {
			if (!Number.isInteger(position) || position < 1) {
				throw new Error(`world-calendar: position ${position} below 1`);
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
 * The active calendar of every career: the whole app reads positions through it. League Cup rounds
 * at positions 3, 7, 12, 20, 30, 40, 49, FA Cup rounds (Q, R1-R5, QF, SF, F) at 15, 22, 27, 35,
 * 42, 46, 53, 58, 61; the last league step at 62, play-offs 63-65, season end 66.
 */
export const CALENDAR: WorldCalendar = calendarOf(CUP_SLOTS);

/**
 * The position against which drawn cup rounds are revealed: the position of the human's upcoming
 * own league match while he has a club (`ownTotalRounds` set) and the game stands at a league
 * position (his step write covers every position up to that match), else the step itself.
 */
export function revealPosition(
	step: number,
	ownTotalRounds: number | null,
	calendar: WorldCalendar = CALENDAR,
): number {
	return ownTotalRounds !== null && calendar.isLeaguePosition(step)
		? calendar.nextOwnPosition(step, ownTotalRounds)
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
