// The end of a career season: promotion and relegation rules of the career world (2024/25), the
// English playoff pairs and the leagues of the next season. Spain has rules of its own (reserve
// teams, regional groups): spanish-transition.ts works out its part. The leagues played in the
// background only keep their clubs. The league table zones are derived from these rules
// (src/server/game/league-zones.ts).
// Pure module: no imports outside src/engine/.

import { CAREER_LEAGUES, isMarketCountry } from "./career-leagues";
import { createRng } from "./rng";
import {
	type BlockedReserve,
	type DraggedReserve,
	SPANISH_RULES,
	type SpanishInput,
	type SpanishOutcomes,
	spanishTransition,
} from "./spanish-transition";

/**
 * League ids of the career world: the tiers of England and its pool groups A and B, then those of
 * Spain (La Liga, Segunda, 2 + 5 Federación groups, 5 pool groups), then the background leagues
 * (Serie A, Bundesliga, Ligue 1, Eredivisie, Primeira Liga).
 */
export type CareerLeagueId =
	| 39
	| 40
	| 41
	| 42
	| 900001
	| 900002
	| 140
	| 141
	| 435
	| 436
	| 875
	| 876
	| 877
	| 878
	| 879
	| 900011
	| 900012
	| 900013
	| 900014
	| 900015
	| 135
	| 78
	| 61
	| 88
	| 94;

export type LeagueRules = {
	/** Places from the top that go up directly. */
	promoted: number;
	/** Table places (1-based, inclusive) playing off for one more promotion. */
	playoff?: [from: number, to: number];
	/** Places from the bottom that go down. */
	relegated: number;
	/** Table places playing off against relegation, just above the ones that go down. */
	playout?: [from: number, to: number];
};

/** The rules of a Spanish league of `tier`; the reserve teams can shift its places. */
const spanish = (tier: keyof typeof SPANISH_RULES): LeagueRules => {
	const { promoted, playoff, relegated, playout } = SPANISH_RULES[tier];
	return {
		promoted,
		...(playoff ? { playoff } : {}),
		relegated,
		...(playout ? { playout } : {}),
	};
};

/** A league of the background: nobody goes up or down. */
const CLOSED: LeagueRules = { promoted: 0, relegated: 0 };

export const CAREER_RULES: Record<CareerLeagueId, LeagueRules> = {
	39: { promoted: 0, relegated: 3 },
	40: { promoted: 2, playoff: [3, 6], relegated: 3 },
	41: { promoted: 2, playoff: [3, 6], relegated: 4 },
	42: { promoted: 3, playoff: [4, 7], relegated: 2 },
	900001: { promoted: 1, relegated: 0 },
	900002: { promoted: 1, relegated: 0 },
	140: spanish(1),
	141: spanish(2),
	435: spanish(3),
	436: spanish(3),
	875: spanish(4),
	876: spanish(4),
	877: spanish(4),
	878: spanish(4),
	879: spanish(4),
	900011: spanish(5),
	900012: spanish(5),
	900013: spanish(5),
	900014: spanish(5),
	900015: spanish(5),
	135: CLOSED,
	78: CLOSED,
	61: CLOSED,
	88: CLOSED,
	94: CLOSED,
};

/** Clubs per league; promotion and relegation keep it. */
export const CAREER_LEAGUE_SIZES: Record<CareerLeagueId, number> = {
	39: 20,
	40: 24,
	41: 24,
	42: 24,
	900001: 24,
	900002: 24,
	140: 20,
	141: 22,
	435: 20,
	436: 20,
	875: 18,
	876: 18,
	877: 18,
	878: 18,
	879: 18,
	900011: 18,
	900012: 18,
	900013: 18,
	900014: 18,
	900015: 18,
	135: 20,
	78: 18,
	61: 18,
	88: 18,
	94: 18,
};

/** The leagues of a country, top tier first. */
const leaguesOf = (country: string) =>
	CAREER_LEAGUES.filter((l) => l.country === country).map(
		(l) => l.leagueApiId as CareerLeagueId,
	);
const ENGLAND = leaguesOf("England");
const SPAIN = leaguesOf("Spain");
/** The leagues of the countries played in the background only. */
const BACKGROUND = CAREER_LEAGUES.filter(
	(l) => !isMarketCountry(l.country),
).map((l) => l.leagueApiId as CareerLeagueId);

/** The league a promoted English club goes to. */
const ABOVE: Partial<Record<CareerLeagueId, CareerLeagueId>> = {
	40: 39,
	41: 40,
	42: 41,
	900001: 42,
	900002: 42,
};

/** The league a relegated English club goes to; League Two relegates into the pool groups instead. */
const BELOW: Partial<Record<CareerLeagueId, CareerLeagueId>> = {
	39: 40,
	40: 41,
	41: 42,
};

const POOL_LEAGUES: [CareerLeagueId, CareerLeagueId] = [900001, 900002];

export type ClubMove = {
	clubId: number;
	from: CareerLeagueId;
	to: CareerLeagueId;
	/**
	 * promoted = directly from the table, playoff = as the playoff winner (in Spain also in the place
	 * of a winner who may not go up).
	 */
	kind: "promoted" | "playoff" | "relegated";
};

export type TransitionInput = {
	/**
	 * Final table per league: club ids, champion first. The English leagues are required; the Spanish
	 * ones are all there or none of them (a career from before its country); a background league without
	 * a table is not in the career.
	 */
	tables: Record<number, number[]>;
	/** Playoff winner per English league with a playoff (40, 41, 42). */
	playoffWinners: Record<number, number>;
	/** Draws which League Two relegated club joins which pool group. */
	seed: number;
	/** The same Spanish tables with what its rules need, and its play-offs; set when `tables` has Spain. */
	spain?: { input: SpanishInput; outcomes: SpanishOutcomes };
};

export type Transition = {
	/** Clubs of every league next season, by ascending club id. */
	leagues: Record<number, number[]>;
	/**
	 * Clubs changing their tier, by the league left (country, then top tier first), then by final
	 * table place. A Spanish club can also change only its regional group: read the league of the next
	 * season from `leagues`.
	 */
	moves: ClubMove[];
	/** Spanish reserve teams that missed a promotion because of their senior team. */
	blocked: BlockedReserve[];
	/** Spanish reserve teams sent down because their senior team came down to their tier. */
	dragged: DraggedReserve[];
};

function tableOf(
	tables: Record<number, number[]>,
	leagueApiId: CareerLeagueId,
): number[] {
	const table = tables[leagueApiId];
	const size = CAREER_LEAGUE_SIZES[leagueApiId];
	if (table?.length !== size) {
		throw new Error(
			`season-transition: league ${leagueApiId} needs a table of ${size} clubs, got ${table?.length ?? 0}`,
		);
	}
	return table;
}

/** Promotions and relegations of the whole world; deterministic for the same input. */
export function transitionWorld(input: TransitionInput): Transition {
	const hasSpain = SPAIN.some((id) => input.tables[id] !== undefined);
	const background = BACKGROUND.filter((id) => input.tables[id] !== undefined);
	const world = [...ENGLAND, ...(hasSpain ? SPAIN : []), ...background];
	const all = world.flatMap((id) => tableOf(input.tables, id));
	if (new Set(all).size !== all.length) {
		throw new Error("season-transition: a club is in two table places");
	}
	const england = transitionEngland(input);
	// The same clubs again.
	const kept = Object.fromEntries(
		background.map((id) => [
			id,
			[...tableOf(input.tables, id)].sort((x, y) => x - y),
		]),
	);
	if (!hasSpain) {
		return {
			leagues: { ...england.leagues, ...kept },
			moves: england.moves,
			blocked: [],
			dragged: [],
		};
	}
	if (!input.spain) {
		throw new Error("season-transition: no play-offs and club data of Spain");
	}
	const spain = spanishTransition(input.spain.input, input.spain.outcomes);
	return {
		leagues: { ...england.leagues, ...spain.leagues, ...kept },
		moves: [...england.moves, ...spain.moves],
		blocked: spain.blocked,
		dragged: spain.dragged,
	};
}

/**
 * Reserve teams that went down only because their senior team did, from a place that keeps a club
 * up: their coaches are not blamed (no relegation penalty, no risk of the sack for it). One that
 * finished in a relegation place would have gone down anyway.
 */
export function blamelessRelegations({
	tables,
	dragged,
}: Pick<TransitionInput, "tables"> & Pick<Transition, "dragged">): Set<number> {
	return new Set(
		dragged
			.filter(
				({ clubId, leagueApiId }) =>
					(tables[leagueApiId] ?? []).indexOf(clubId) <
					CAREER_LEAGUE_SIZES[leagueApiId] -
						CAREER_RULES[leagueApiId].relegated,
			)
			.map((d) => d.clubId),
	);
}

function transitionEngland(
	input: TransitionInput,
): Pick<Transition, "leagues" | "moves"> {
	// One League Two relegated club per pool group, in a drawn order.
	const [a, b] = POOL_LEAGUES;
	const groups = createRng(input.seed)() < 0.5 ? [a, b] : [b, a];

	const moves: ClubMove[] = [];
	for (const from of ENGLAND) {
		const table = tableOf(input.tables, from);
		const { promoted, playoff, relegated } = CAREER_RULES[from];
		const up = ABOVE[from];
		if (up !== undefined) {
			for (const clubId of table.slice(0, promoted)) {
				moves.push({ clubId, from, to: up, kind: "promoted" });
			}
			if (playoff) {
				const clubId = input.playoffWinners[from];
				if (
					clubId === undefined ||
					!table.slice(playoff[0] - 1, playoff[1]).includes(clubId)
				) {
					throw new Error(
						`season-transition: playoff winner ${clubId} of league ${from} is not in places ${playoff[0]}-${playoff[1]}`,
					);
				}
				moves.push({ clubId, from, to: up, kind: "playoff" });
			}
		}
		table.slice(table.length - relegated).forEach((clubId, i) => {
			const to = BELOW[from] ?? (groups[i] as CareerLeagueId);
			moves.push({ clubId, from, to, kind: "relegated" });
		});
	}

	const moved = new Set(moves.map((m) => m.clubId));
	const leagues: Record<number, number[]> = {};
	for (const id of ENGLAND) {
		leagues[id] = [
			...tableOf(input.tables, id).filter((clubId) => !moved.has(clubId)),
			...moves.filter((m) => m.to === id).map((m) => m.clubId),
		].sort((x, y) => x - y);
	}
	return { leagues, moves };
}

/** Two club ids of one playoff match. */
export type PlayoffPair = { home: number; away: number };

/**
 * First legs of both semi-finals from the final table: best against worst playoff place, then the
 * two in between; the lower placed club is at home (the second leg swaps). The English play-offs;
 * those of Spain are spanishSemis. Throws for a league without a playoff.
 */
export function playoffSemis(
	leagueApiId: number,
	table: number[],
): PlayoffPair[] {
	const playoff = CAREER_RULES[leagueApiId as CareerLeagueId]?.playoff;
	if (!playoff) {
		throw new Error(`season-transition: league ${leagueApiId} has no playoff`);
	}
	const [from, to] = playoff;
	const at = (place: number): number => {
		const clubId = table[place - 1];
		if (clubId === undefined) {
			throw new Error(`season-transition: no club in place ${place}`);
		}
		return clubId;
	};
	return [
		{ home: at(to), away: at(from) },
		{ home: at(to - 1), away: at(from + 1) },
	];
}

/** A played leg of a two-legged tie, from the view of its own home and away club. */
export type PlayedLeg = PlayoffPair & {
	/** Goals after 90 or 120 minutes, without the shootout. */
	homeGoals: number;
	awayGoals: number;
	/** The leg went to extra time. */
	extraTime?: boolean;
	/** Shootout score of a second leg (as LiveOutcome and BackgroundMatch carry it). */
	penalties?: { home: number; away: number };
};

/**
 * Club id winning the tie: more goals over both legs (no away-goals rule), else the shootout of
 * the second leg. Level after extra time without a shootout = the tie break "home" of a Knockout:
 * the home club of the second leg. Throws when the legs are not mirrored or the tie has no winner.
 */
export function tieWinner(leg1: PlayedLeg, leg2: PlayedLeg): number {
	if (leg2.home !== leg1.away || leg2.away !== leg1.home) {
		throw new Error("season-transition: the second leg must swap the clubs");
	}
	// Both sides from the view of the second leg.
	const home = leg2.homeGoals + leg1.awayGoals;
	const away = leg2.awayGoals + leg1.homeGoals;
	if (home !== away) return home > away ? leg2.home : leg2.away;
	const pens = leg2.penalties;
	if (!pens && leg2.extraTime) return leg2.home;
	if (!pens || pens.home === pens.away) {
		throw new Error("season-transition: level tie without a shootout winner");
	}
	return pens.home > pens.away ? leg2.home : leg2.away;
}
