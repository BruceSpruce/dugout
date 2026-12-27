// The end of a season of a game: final tables, the play-off ties, the input of the world's
// promotions and relegations and the seeds of the next season. Pure functions, no DB; the SQL
// layer is load-transition.ts.

import {
	CAREER_LEAGUES,
	careerLeagueOf,
	findCareerLeague,
} from "~/engine/career-leagues";
import { leagueTable, type TableRow } from "~/engine/club-strength";
import { deriveSeed } from "~/engine/live-match";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
	type ClubMove,
	type PlayedLeg,
	playoffSemis,
	type Transition,
	type TransitionInput,
	tieWinner,
	transitionWorld,
} from "~/engine/season-transition";
import {
	type SpanishInput,
	type SpanishOutcomes,
	type SpanishTie,
	spanishFinals,
	spanishSemis,
} from "~/engine/spanish-transition";
import {
	isSingleFinal,
	PLAYOFF_ROUNDS,
	type PlayoffStage,
	playoffRoundsOf,
	playoffStageOf,
} from "~/engine/world-calendar";
import {
	SPANISH_GROUP_CENTRES,
	seniorClubKeyOf,
	spanishClubLocation,
} from "~/import/world/spain-clubs";

export type MatchResult = {
	fixtureId: number;
	homeGoals: number;
	awayGoals: number;
};

export type LeagueFixture = {
	fixtureId: number;
	leagueApiId: number;
	homeClubId: number;
	awayClubId: number;
};

export type ClubRef = {
	clubId: number;
	name: string;
	/** `club.source_key`: Spain's rules read the seat and the senior team of a club from it. */
	sourceKey?: string | null;
};

/**
 * `competition_season.squad_source` of a play-off competition: for promotion, or the play-out
 * against relegation (Spain). Both can hang under the same league id.
 */
export type PlayoffSource = "game_playoff" | "game_playout";

/** The stage of play-off round `round` of a competition, by the country of its league; null for none. */
export const playoffStageIn = (
	leagueApiId: number,
	squadSource: string,
	round: number,
): PlayoffStage | null =>
	playoffStageOf(round, countryOf(leagueApiId), squadSource === "game_playout");

/**
 * A play-off match of a season. Rounds 1 and 2 = the legs of the semi-finals (or of the play-out);
 * then in England 3 = the final, in Spain 3 and 4 = the legs of the final.
 */
export type PlayoffMatch = {
	fixtureId: number;
	/** The league holding the competition; in Spain not always that of the two clubs. */
	leagueApiId: number;
	squadSource: PlayoffSource;
	round: number;
	homeClubId: number;
	awayClubId: number;
	/** Null = not played yet. */
	result: {
		/** Goals after 90 or 120 minutes, without the shootout. */
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		penalties?: { home: number; away: number };
	} | null;
};

/** The result of a play-off match as the winners are computed from it. */
export type PlayoffResult = {
	leagueApiId: number;
	squadSource: PlayoffSource;
	round: number;
	homeClubId: number;
	awayClubId: number;
	homeGoals: number;
	awayGoals: number;
	/** Set after extra time: a level tie without a shootout is decided by the seeding only then. */
	extraTime?: boolean;
	penalties?: { home: number; away: number };
};

/** The played matches of `matches` in the shape of PlayoffResult. */
export function playoffResultsOf(matches: PlayoffMatch[]): PlayoffResult[] {
	return matches.flatMap(({ result, fixtureId: _fixtureId, ...m }) =>
		result
			? [
					{
						...m,
						homeGoals: result.homeGoals,
						awayGoals: result.awayGoals,
						...(result.extraTime ? { extraTime: true } : {}),
						...(result.penalties ? { penalties: result.penalties } : {}),
					},
				]
			: [],
	);
}

/**
 * Table per league (league api id) from its fixtures and the results of those fixtures; the order
 * of the standings screen (points, goal difference, goals for, name). Every club of the league's
 * fixtures has a row.
 */
export function finalTables(
	results: MatchResult[],
	fixtures: LeagueFixture[],
	clubs: ClubRef[],
): Map<number, TableRow[]> {
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const resultOf = new Map(results.map((r) => [r.fixtureId, r]));
	const byLeague = new Map<number, LeagueFixture[]>();
	for (const f of fixtures) {
		const list = byLeague.get(f.leagueApiId) ?? [];
		list.push(f);
		byLeague.set(f.leagueApiId, list);
	}
	return new Map(
		[...byLeague].map(([leagueApiId, list]) => {
			const ids = [
				...new Set(list.flatMap((f) => [f.homeClubId, f.awayClubId])),
			];
			const played = list.flatMap((f) => {
				const r = resultOf.get(f.fixtureId);
				return r
					? [{ ...f, homeGoals: r.homeGoals, awayGoals: r.awayGoals }]
					: [];
			});
			return [
				leagueApiId,
				leagueTable(
					played,
					ids.map((clubId) => ({
						clubId,
						name: names.get(clubId) ?? `#${clubId}`,
					})),
				),
			];
		}),
	);
}

/** Winner of a final (one match): the goals, else the shootout; throws when it has none. */
export function finalWinner(
	match: Omit<PlayoffResult, "leagueApiId" | "squadSource">,
): number {
	const { homeGoals, awayGoals, penalties } = match;
	if (homeGoals !== awayGoals) {
		return homeGoals > awayGoals ? match.homeClubId : match.awayClubId;
	}
	if (!penalties || penalties.home === penalties.away) {
		throw new Error("transition: level final without a shootout winner");
	}
	return penalties.home > penalties.away ? match.homeClubId : match.awayClubId;
}

const countryOf = (leagueApiId: number): string =>
	careerLeagueOf(leagueApiId).country;

const legOf = (
	m: Omit<PlayoffResult, "leagueApiId" | "squadSource">,
): PlayedLeg => ({
	home: m.homeClubId,
	away: m.awayClubId,
	homeGoals: m.homeGoals,
	awayGoals: m.awayGoals,
	extraTime: m.extraTime,
	penalties: m.penalties,
});

/** The winners of the decided ties whose first legs are in round `firstRound`. */
function tieWinners(results: PlayoffResult[], firstRound: number): number[] {
	return results
		.filter((r) => r.round === firstRound)
		.flatMap((first) => {
			const second = results.find(
				(r) =>
					r.round === firstRound + 1 &&
					r.leagueApiId === first.leagueApiId &&
					r.homeClubId === first.awayClubId &&
					r.awayClubId === first.homeClubId,
			);
			return second ? [tieWinner(legOf(first), legOf(second))] : [];
		});
}

/** Who won the decided ties of Spain's play-offs. */
export function spanishOutcomesOf(results: PlayoffResult[]): SpanishOutcomes {
	const own = (source: PlayoffSource) =>
		results.filter(
			(r) => r.squadSource === source && countryOf(r.leagueApiId) === "Spain",
		);
	return {
		semis: tieWinners(own("game_playoff"), 1),
		finals: tieWinners(own("game_playoff"), 3),
		playout: tieWinners(own("game_playout"), 1),
	};
}

/** Winner of every English play-off final played, by league. */
const englishWinners = (results: PlayoffResult[]): [number, number][] =>
	results
		.filter((r) => isSingleFinal(r.round, countryOf(r.leagueApiId)))
		.map((r) => [r.leagueApiId, finalWinner(r)]);

/** The clubs that won a promotion play-off (never the play-out against relegation). */
export const promotionWinners = (results: PlayoffResult[]): Set<number> =>
	new Set([
		...englishWinners(results).map(([, clubId]) => clubId),
		...spanishOutcomesOf(results).finals,
	]);

/**
 * What Spain's rules need, from the final tables of a season; null for a career without Spain.
 * Throws with the club's name for a club without a known seat or whose senior team is missing.
 */
export function spanishInputOf(
	finals: Map<number, TableRow[]>,
	clubs: ClubRef[],
	seed: number,
): SpanishInput | null {
	const tables = [...finals].filter(
		([leagueApiId]) => findCareerLeague(leagueApiId)?.country === "Spain",
	);
	if (tables.length === 0) return null;
	const refOf = new Map(clubs.map((c) => [c.clubId, c]));
	const idOf = new Map(
		clubs.flatMap((c): [string, number][] =>
			c.sourceKey ? [[c.sourceKey, c.clubId]] : [],
		),
	);
	const seniors = new Map<number, number>();
	const locations: [
		number,
		NonNullable<ReturnType<typeof spanishClubLocation>>,
	][] = [];
	for (const { clubId } of tables.flatMap(([, rows]) => rows)) {
		const ref = refOf.get(clubId);
		const name = ref?.name ?? `#${clubId}`;
		const key = ref?.sourceKey;
		if (!key) throw new Error(`transition: club ${name} has no source key`);
		const location = spanishClubLocation(key);
		if (!location) {
			throw new Error(`transition: no location of club ${name} (${key})`);
		}
		locations.push([clubId, location]);
		const seniorKey = seniorClubKeyOf(key);
		if (seniorKey === undefined) continue;
		const senior = idOf.get(seniorKey);
		if (senior === undefined) {
			throw new Error(
				`transition: the senior team ${seniorKey} of club ${name} is not in the season`,
			);
		}
		seniors.set(clubId, senior);
	}
	return {
		tables: Object.fromEntries(tables),
		seniors,
		locations: new Map(locations),
		centres: SPANISH_GROUP_CENTRES,
		seed,
	};
}

/**
 * The input of transitionWorld from a finished season: the final table of every league, the
 * winner of every English play-off final (a league without a final has none, and transitionWorld
 * rejects that) and, in a career with Spain, its club data and play-offs. `seed` draws the pool
 * groups and Spain's pairs (transitionSeed).
 */
export function transitionInputOf(
	results: MatchResult[],
	fixtures: LeagueFixture[],
	playoffResults: PlayoffResult[],
	clubs: ClubRef[],
	seed: number,
): TransitionInput {
	const finals = finalTables(results, fixtures, clubs);
	const spain = spanishInputOf(finals, clubs, seed);
	return {
		tables: Object.fromEntries(
			[...finals].map(([leagueApiId, rows]) => [
				leagueApiId,
				rows.map((r) => r.clubId),
			]),
		),
		playoffWinners: Object.fromEntries(englishWinners(playoffResults)),
		seed,
		...(spain
			? { spain: { input: spain, outcomes: spanishOutcomesOf(playoffResults) } }
			: {}),
	};
}

/** The matches and clubs of a finished season (SeasonOutcome of load-transition.ts). */
export type FinishedSeason = {
	results: MatchResult[];
	fixtures: LeagueFixture[];
	playoffs: PlayoffMatch[];
	clubs: ClubRef[];
};

/**
 * The transition after a finished season, with the final tables it came from (club ids, champion
 * first). The one place it is computed: the start of the next season, the evaluation of the goals
 * and the summary must agree. `seed` = transitionSeed of that season.
 */
export function worldTransitionOf(
	season: FinishedSeason,
	seed: number,
): Transition & Pick<TransitionInput, "tables"> {
	const input = transitionInputOf(
		season.results,
		season.fixtures,
		playoffResultsOf(season.playoffs),
		season.clubs,
		seed,
	);
	return { tables: input.tables, ...transitionWorld(input) };
}

/**
 * Reserve teams that went down only because their senior team did, from a place that keeps a club
 * up: their coaches are not blamed (no relegation penalty, no risk of the sack for it). One that
 * finished in a relegation place would have gone down anyway.
 */
export function blamelessRelegations({
	tables,
	dragged,
}: Pick<
	ReturnType<typeof worldTransitionOf>,
	"tables" | "dragged"
>): Set<number> {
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

/** The leagues of the career world with a promotion play-off. */
export const PLAYOFF_LEAGUES: number[] = CAREER_LEAGUES.map(
	(l) => l.leagueApiId,
).filter((id) => CAREER_RULES[id as CareerLeagueId].playoff);

/**
 * Whether every promotion play-off of the season's world has been played to the end; a career from
 * before Spain has none of its leagues. (Spain's play-out ends before its finals.)
 */
export function playoffsDecided(
	playoffResults: PlayoffResult[],
	leagueApiIds: Iterable<number>,
): boolean {
	const present = new Set(leagueApiIds);
	return PLAYOFF_LEAGUES.filter(
		(id) => present.has(id) || countryOf(id) === "England",
	).every((id) =>
		playoffResults.some(
			(r) =>
				r.leagueApiId === id &&
				r.squadSource === "game_playoff" &&
				r.round === playoffRoundsOf(countryOf(id)),
		),
	);
}

/** A match to be created: its round and clubs. */
export type NewMatch = { round: number; home: number; away: number };

/**
 * Both legs of both semi-finals from the final table (club ids, champion first): the first legs in
 * round 1 (playoffSemis), the second ones in round 2 with the clubs swapped.
 */
export function semiFinalMatches(
	leagueApiId: number,
	table: number[],
): NewMatch[] {
	const pairs = playoffSemis(leagueApiId, table);
	return [
		...pairs.map((p) => ({ round: 1, home: p.home, away: p.away })),
		...pairs.map((p) => ({ round: 2, home: p.away, away: p.home })),
	];
}

/** The matches of one Spanish play-off competition of a stage, to be created. */
export type SpanishPlayoffPlan = {
	leagueApiId: number;
	squadSource: PlayoffSource;
	/** `seedDecides`: level after extra time, the home club of the second leg goes through. */
	matches: (NewMatch & { seedDecides: boolean })[];
};

/** Both legs of `ties` per competition, the first ones in round `firstRound`. */
function spanishPlans(
	ties: SpanishTie[],
	firstRound: number,
): SpanishPlayoffPlan[] {
	const plans = new Map<string, SpanishPlayoffPlan & { ties: SpanishTie[] }>();
	for (const tie of ties) {
		const squadSource: PlayoffSource =
			tie.kind === "playout" ? "game_playout" : "game_playoff";
		const key = `${squadSource}:${tie.hostLeagueId}`;
		const plan = plans.get(key) ?? {
			leagueApiId: tie.hostLeagueId,
			squadSource,
			matches: [],
			ties: [],
		};
		plan.ties.push(tie);
		plans.set(key, plan);
	}
	return [...plans.values()].map(({ ties: own, ...plan }) => {
		const leg = (round: number, swap: boolean) =>
			own.map(({ home, away, tieBreak }) => ({
				round,
				home: swap ? away : home,
				away: swap ? home : away,
				seedDecides: tieBreak === "seed",
			}));
		return {
			...plan,
			matches: [...leg(firstRound, false), ...leg(firstRound + 1, true)],
		};
	});
}

/** Spain's semi-finals and play-out (rounds 1 and 2) from the final tables. */
export const spanishSemiPlans = (input: SpanishInput): SpanishPlayoffPlan[] =>
	spanishPlans(spanishSemis(input), 1);

/** Spain's finals (rounds 3 and 4) from the played semi-finals. */
export const spanishFinalPlans = (
	input: SpanishInput,
	results: PlayoffResult[],
): SpanishPlayoffPlan[] =>
	spanishPlans(spanishFinals(input, spanishOutcomesOf(results).semis), 3);

export type PlayoffTie = {
	/** The first leg and, when it exists, the second one (clubs swapped). */
	legs: PlayoffMatch[];
	/** Null until both legs are played. */
	winnerClubId: number | null;
};

/**
 * Goals of a two-legged tie over its played legs, from the view of the first leg's home and away
 * club (`legs` = first leg, then the second one with the clubs swapped); null before the first leg.
 */
export function aggregateOf(
	legs: PlayoffMatch[],
): { home: number; away: number } | null {
	const [first, second] = legs;
	if (!first?.result) return null;
	return {
		home: first.result.homeGoals + (second?.result?.awayGoals ?? 0),
		away: first.result.awayGoals + (second?.result?.homeGoals ?? 0),
	};
}

/**
 * The two-legged ties of one play-off competition whose first legs are in round `firstRound`, in the
 * order those were created.
 */
function tiesOf(matches: PlayoffMatch[], firstRound = 1): PlayoffTie[] {
	return matches
		.filter((m) => m.round === firstRound)
		.sort((a, b) => a.fixtureId - b.fixtureId)
		.map((first) => {
			const second = matches.find(
				(m) =>
					m.round === firstRound + 1 &&
					m.homeClubId === first.awayClubId &&
					m.awayClubId === first.homeClubId,
			);
			const legs = second ? [first, second] : [first];
			const played = (m: PlayoffMatch) =>
				m.result && legOf({ ...m, ...m.result });
			const a = played(first);
			const b = second ? played(second) : null;
			return { legs, winnerClubId: a && b ? tieWinner(a, b) : null };
		});
}

/**
 * The final of one English league's play-off from its semi-finals: the winners of the first and the second
 * tie (the first one is listed as the home club; the pitch is neutral). Throws while a tie has no
 * winner.
 */
export function finalMatchOf(matches: PlayoffMatch[]): NewMatch {
	const [home, away] = tiesOf(matches).map((t) => t.winnerClubId);
	if (
		home === null ||
		home === undefined ||
		away === null ||
		away === undefined
	) {
		throw new Error("transition: the semi-finals are not decided");
	}
	return { round: PLAYOFF_ROUNDS, home, away };
}

export type PlayoffLadder = {
	leagueApiId: number;
	squadSource: PlayoffSource;
	/** The semi-finals; of a play-out its ties (no final follows). */
	semis: PlayoffTie[];
	/** The final of one match (England); null before it exists and for a two-legged one. */
	final: (PlayoffMatch & { winnerClubId: number | null }) | null;
	/** The final of two legs (Spain); null before it exists and for a single one. */
	finalTie: PlayoffTie | null;
};

/**
 * Every play-off competition with matches in `matches`, by league api id, the play-out after the
 * promotion play-off. In Segunda Federación a finalist can come from another competition.
 */
export function playoffLadders(matches: PlayoffMatch[]): PlayoffLadder[] {
	const leagues = [...new Set(matches.map((m) => m.leagueApiId))].sort(
		(a, b) => a - b,
	);
	return leagues.flatMap((leagueApiId) =>
		(["game_playoff", "game_playout"] as const).flatMap((squadSource) => {
			const own = matches.filter(
				(m) => m.leagueApiId === leagueApiId && m.squadSource === squadSource,
			);
			if (own.length === 0) return [];
			const final = own.find((m) =>
				isSingleFinal(m.round, countryOf(leagueApiId)),
			);
			return [
				{
					leagueApiId,
					squadSource,
					semis: tiesOf(own),
					final: final
						? {
								...final,
								winnerClubId: final.result
									? finalWinner({ ...final, ...final.result })
									: null,
							}
						: null,
					finalTie: final ? null : (tiesOf(own, 3)[0] ?? null),
				},
			];
		}),
	);
}

/**
 * How an English club of a finished season moves: its final place in its league and whether it won
 * that league's play-off (the rules of transitionWorld for one club). Null = it stays, also for a
 * league outside the career world. In Spain the place alone does not tell (reserve teams): take the
 * move from worldTransitionOf.
 */
export function moveOfClub(
	leagueApiId: number,
	position: number,
	wonPlayoff: boolean,
): ClubMove["kind"] | null {
	const rules = CAREER_RULES[leagueApiId as CareerLeagueId];
	if (!rules || position < 1) return null;
	if (position <= rules.promoted) return "promoted";
	if (wonPlayoff) return "playoff";
	const size = CAREER_LEAGUE_SIZES[leagueApiId as CareerLeagueId];
	return position > size - rules.relegated ? "relegated" : null;
}

// --- seeds and keys -------------------------------------------------------------------------

/** Key of the pool-group draw, apart from the league ids that key the schedules. */
const TRANSITION_KEY = 0x7a45;

/** Seed of the pool-group draw at the end of season `seasonNo` (the same on every retry). */
export const transitionSeed = (gameId: number, seasonNo: number): number =>
	deriveSeed(gameId, seasonNo, TRANSITION_KEY);

/** Seed of one league's schedule in season `seasonNo`. */
export const scheduleSeed = (
	gameId: number,
	seasonNo: number,
	leagueApiId: number,
): number => deriveSeed(gameId, seasonNo, leagueApiId);

/** `fixture.source_key` of a league match of a competition of a game. */
export const leagueSourceKey = (
	gameId: number,
	seasonNo: number,
	leagueApiId: number,
	match: NewMatch,
): string =>
	`game:${gameId}:${seasonNo}:${leagueApiId}:${match.round}:${match.home}`;

/** Ending of the source key of a tie that the seeding decides when it is level after extra time. */
export const SEED_SUFFIX = ":seed";

/**
 * `fixture.source_key` of a play-off match. A play-out has its own prefix (it can share the league,
 * round and home club with a play-off), and SEED_SUFFIX carries the tie break to the match.
 */
export const playoffSourceKey = (
	gameId: number,
	seasonNo: number,
	leagueApiId: number,
	match: NewMatch & { seedDecides?: boolean },
	squadSource: PlayoffSource = "game_playoff",
): string =>
	`game:${gameId}:${seasonNo}:${leagueApiId}:${squadSource === "game_playout" ? "pl" : "po"}:${match.round}:${match.home}${match.seedDecides ? SEED_SUFFIX : ""}`;
