// Development spread report: the career world played for several seasons with promotion and
// relegation, variant A without player development (attributes fixed) and variant B with it
// (developPlayer after every season: age, season ratings, the coach development offset from the
// rank of his season result over the squad expectation in his league, balanced training). Per season
// and tier: points spread, mean overall, promoted clubs going straight back down, clubs changing
// tier; gate on the points spread and the immediate relegations of B against A.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	ATTRIBUTE_IDS,
	type AttributeId,
	aggregateAttributes,
	type PlayerAttributes,
} from "./attributes";
import { careerLeagueOf } from "./career-leagues";
import { type FixtureResult, leagueTable } from "./club-strength";
import { deriveSeed } from "./live-match";
import {
	MATCH_MODEL,
	type MatchModel,
	outcomeProbabilities,
	type Ratings,
} from "./match";
import {
	ageAt,
	coachDevelopmentOffsets,
	DEVELOPMENT_MODEL,
	developPlayer,
	STREAM_DEVELOPMENT,
} from "./player-development";
import { createRng } from "./rng";
import { doubleRoundRobin } from "./schedule";
import {
	leagueStats,
	type SeasonEngine,
	type SeasonFixture,
	simulateSeasonDetailed,
} from "./season";
import {
	CAREER_RULES,
	type CareerLeagueId,
	type ClubMove,
	type Transition,
	transitionWorld,
} from "./season-transition";
import {
	type SpanishInput,
	type SpanishTableRow,
	spanishSeededOutcomes,
} from "./spanish-transition";
import type { Tactic } from "./tactics";

/** Gate: mean points std of B per tier at most this, or at most A + POINTS_STD_MARGIN. */
export const POINTS_STD_MAX = 21;
export const POINTS_STD_MARGIN = 1.5;
/** Gate: share of promoted clubs relegated straight back, B within ± this of A (percentage points). */
export const IMMEDIATE_RELEGATION_MARGIN_PP = 10;

/** Calendar year of season 1 (the age of a player in season s is taken on 1 July of year + s - 1). */
export const DEFAULT_FIRST_YEAR = 2024;

/** Sub-keys of the run seed. */
const KEY_FIXTURES = 1;
const KEY_TRANSITION = 2;

/** One league of the career world at the start (season 1). */
export type DevelopmentLeague = {
	leagueApiId: CareerLeagueId;
	/** Career tier of the league (1-4, pool groups 5). */
	tier: number;
	clubs: { clubId: number; name: string }[];
	/** Match model of the league (follows the league, not the club); missing = MATCH_MODEL. */
	model?: MatchModel;
};

export type DevelopmentReportInput = {
	/** Every league of the career world (CAREER_LEAGUE_SIZES clubs each). */
	leagues: DevelopmentLeague[];
	/** Squad per club id at the start of the career; a club keeps its squad when it changes league. */
	squads: Map<number, PlayerAttributes[]>;
	/** Tactic per club id (its coach's formation); missing = DEFAULT_TACTIC. */
	tactics?: Map<number, Tactic>;
	/** Birth date per player id; missing or null = unknown age (DEVELOPMENT_MODEL.unknownAge). */
	birthDates: Map<number, string | null>;
	/** Set when `leagues` has those of Spain: what its season end needs about the clubs. */
	spain?: Pick<SpanishInput, "seniors" | "locations" | "centres"> & {
		/**
		 * Start place of the clubs in their league (startPlaces), the Copa del Rey of season 1 orders them
		 * by it; missing = their place in `clubs` of the league.
		 */
		startPlaces?: ReadonlyMap<number, { position: number }>;
	};
};

export type DevelopmentReportOptions = {
	seasons?: number;
	runs?: number;
	seed?: number;
	/** Year of season 1; default DEFAULT_FIRST_YEAR. */
	firstYear?: number;
	/** How matches are played (SeasonOptions.engine); missing = the event engine. */
	engine?: SeasonEngine;
	now?: () => number;
};

/** Measurements of one tier in one season of one run. */
export type TierSeason = {
	/** Mean of the leagues' points std (the pool groups are one tier). */
	pointsStd: number;
	/** Mean overall of the tier's squad players at the end of the season (after development). */
	meanOverall: number;
	/** Clubs promoted into the tier at the end of the previous season, and how many went down now. */
	promoted: number;
	promotedRelegated: number;
	/** Clubs of the tier and how many of them change tier at the end of the season. */
	clubs: number;
	moved: number;
};

export type WorldRun = {
	/** [season index][tier] measurements. */
	seasons: Map<number, TierSeason>[];
	/** Squads after the last season. */
	squads: Map<number, PlayerAttributes[]>;
	/**
	 * Variant B only: mean overall of all players after the last season with the rank offsets of
	 * the coaches (`rank`, the squads of B) and, on the same season ratings, with coach offset 0 for
	 * every club (`zero`, informational); null also without the shadow world.
	 */
	coachInfo: { rank: number; zero: number } | null;
};

/** A league's season as simulateWorld played it (the per-season hook). */
export type WorldLeagueSeason = {
	leagueApiId: CareerLeagueId;
	tier: number;
	/** Clubs of the league this season. */
	clubIds: number[];
	/** Rounds of the league (2 x (clubs - 1)). */
	totalRounds: number;
	/** Results in the order played (round ascending), with their league round. */
	results: (FixtureResult & { round: number })[];
	/** Final table: club ids, champion first. */
	table: number[];
};

/** One season of a world run, handed to `onSeason` after transitionWorld. */
export type WorldSeason = {
	/** Season number, 1-based. */
	season: number;
	leagues: WorldLeagueSeason[];
	/** Mean kickoff ratings of every club over its league matches of the season. */
	ratings: Map<number, Ratings>;
	/** Promotions and relegations at the end of the season. */
	moves: ClubMove[];
	/** Clubs of every league next season. */
	nextLeagues: Record<number, number[]>;
	/** Spanish reserve teams sent down because their senior team came down to their tier. */
	dragged: Transition["dragged"];
};

/** One league's season as the `afterMatches` hook gets it: the kickoff ratings per match. */
export type PlayedLeague = WorldLeagueSeason & {
	/** Kickoff ratings of both sides, parallel to `results`. */
	matchRatings: { home: Ratings; away: Ratings }[];
};

/** A season's leagues after the matches and before the development (the per-season training hook). */
export type WorldPlayed = {
	/** Season number, 1-based. */
	season: number;
	leagues: PlayedLeague[];
	/** The squads the season was played with (do not mutate). */
	squads: Map<number, PlayerAttributes[]>;
};

/** The world before the matches of a season: its composition and squads (the summer hook). */
export type WorldBeforeSeason = {
	/** Season number, 2 or later. */
	season: number;
	leagues: { leagueApiId: CareerLeagueId; tier: number; clubIds: number[] }[];
	/** The squads after the last development (do not mutate). */
	squads: Map<number, PlayerAttributes[]>;
	/** Rated appearances in the finished season by player id (league matches; missing: 0). */
	ratedApps: ReadonlyMap<number, number>;
};

const withValues = (
	p: PlayerAttributes,
	values: PlayerAttributes["values"],
): PlayerAttributes => ({
	...p,
	...aggregateAttributes(values, p.position),
	values,
});

const mean = (xs: number[]) =>
	xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;

/**
 * Adds to `target` the attribute changes `after` made to `before` (players whose object differs,
 * found by id, so also those who changed clubs; `target` keeps its own grouping by club),
 * clamped to 99.9 on the 0.1 grid; players of `target` that did not change stay the same object.
 */
function carryChanges(
	target: Map<number, PlayerAttributes[]>,
	before: Map<number, PlayerAttributes[]>,
	after: Map<number, PlayerAttributes[]>,
): Map<number, PlayerAttributes[]> {
	const was = new Map<number, PlayerAttributes>();
	for (const squad of before.values()) {
		for (const p of squad) was.set(p.playerId, p);
	}
	const changes = new Map<number, [AttributeId, number][]>();
	for (const squad of after.values()) {
		for (const p of squad) {
			const old = was.get(p.playerId);
			if (!old || old === p) continue;
			const diffs: [AttributeId, number][] = [];
			for (const id of ATTRIBUTE_IDS) {
				const d = p.values[id] - old.values[id];
				if (d !== 0) diffs.push([id, d]);
			}
			if (diffs.length > 0) changes.set(p.playerId, diffs);
		}
	}
	return new Map(
		[...target].map(([clubId, squad]) => [
			clubId,
			squad.map((p) => {
				const diffs = changes.get(p.playerId);
				if (!diffs) return p;
				const values = { ...p.values };
				for (const [id, d] of diffs) {
					values[id] = Math.min(99.9, Math.round((values[id] + d) * 10) / 10);
				}
				return withValues(p, values);
			}),
		]),
	);
}

/** Rated appearances of a season and the sum of their ratings by player id. */
export type SeasonRatings = Map<number, { apps: number; sum: number }>;

/** The `onAppearance` of a season that adds up the ratings in `ratings`. */
export const ratingsCollector =
	(ratings: SeasonRatings) =>
	(playerId: number, _clubId: number, rating: number | null): void => {
		if (rating === null) return;
		const r = ratings.get(playerId);
		if (r) {
			r.apps++;
			r.sum += rating;
		} else ratings.set(playerId, { apps: 1, sum: rating });
	};

/** Result of a club over the squad expectation in a season (input of coachDevelopmentOffsets). */
export type CoachSeason = {
	clubId: number;
	league: number;
	seasonResult: number;
};

/**
 * One season of one league: a double round-robin of `clubIds`, schedule and matches from the run
 * seed. With `develop` also the season result of every club over the squad part of the expected
 * score, Σ (score - (p.home + 0.5 p.draw)) with outcomeProbabilities on the kickoff ratings.
 */
export function playLeagueSeason(input: {
	league: DevelopmentLeague;
	clubIds: number[];
	names: ReadonlyMap<number, string>;
	/** Season number, 1-based. */
	season: number;
	runSeed: number;
	squads: Map<number, PlayerAttributes[]>;
	tactics?: Map<number, Tactic>;
	engine?: SeasonEngine;
	develop: boolean;
	onAppearance?: (
		playerId: number,
		clubId: number,
		rating: number | null,
	) => void;
	onKickoff?: (f: SeasonFixture, home: Ratings, away: Ratings) => void;
}): {
	clubs: { clubId: number; name: string }[];
	fixtures: SeasonFixture[];
	/** In the order played. */
	results: FixtureResult[];
	seats: CoachSeason[];
} {
	const { league, clubIds, season, runSeed, develop, onKickoff } = input;
	const id = league.leagueApiId;
	const clubs = clubIds.map((clubId) => ({
		clubId,
		name: input.names.get(clubId) ?? `#${clubId}`,
	}));
	const fixtures: SeasonFixture[] = doubleRoundRobin(
		clubIds,
		deriveSeed(runSeed, season, id, KEY_FIXTURES),
	);
	// Squad part of the home side's expected result, in the order the matches are played.
	const squadHome: number[] = [];
	const model = league.model ?? MATCH_MODEL;
	const atKickoff = (f: SeasonFixture, home: Ratings, away: Ratings) => {
		onKickoff?.(f, home, away);
		if (develop) {
			const p = outcomeProbabilities(home, away, model);
			squadHome.push(p.home + 0.5 * p.draw);
		}
	};
	const { results } = simulateSeasonDetailed(
		fixtures,
		input.squads,
		createRng(deriveSeed(runSeed, season, id)),
		{
			...(league.model ? { model: league.model } : {}),
			...(input.tactics ? { tactics: input.tactics } : {}),
			...(input.engine ? { engine: input.engine } : {}),
			...(input.onAppearance ? { onAppearance: input.onAppearance } : {}),
			...(develop || onKickoff ? { onKickoff: atKickoff } : {}),
		},
	);
	if (!develop) return { clubs, fixtures, results, seats: [] };
	const result = new Map(clubIds.map((c) => [c, 0]));
	for (const [i, r] of results.entries()) {
		const squad = squadHome[i];
		if (squad === undefined) {
			throw new Error("development-report: no kickoff for a match");
		}
		const score =
			r.homeGoals > r.awayGoals ? 1 : r.homeGoals === r.awayGoals ? 0.5 : 0;
		result.set(r.homeClubId, (result.get(r.homeClubId) ?? 0) + score - squad);
		result.set(
			r.awayClubId,
			(result.get(r.awayClubId) ?? 0) + (1 - score) - (1 - squad),
		);
	}
	const seats = [...result].map(([clubId, seasonResult]) => ({
		clubId,
		league: id,
		seasonResult,
	}));
	return { clubs, fixtures, results, seats };
}

/** developPlayer for every player after a season (balanced training), each from his own stream. */
export function developSquads(
	from: Map<number, PlayerAttributes[]>,
	opts: {
		season: number;
		/** Year of the season: ages are taken on its 1 July. */
		year: number;
		runSeed: number;
		birthDates: ReadonlyMap<number, string | null>;
		ratings: SeasonRatings;
		coachOffsetOf: (clubId: number) => number;
	},
): Map<number, PlayerAttributes[]> {
	return new Map(
		[...from].map(([clubId, squad]) => [
			clubId,
			squad.map((p) => {
				const r = opts.ratings.get(p.playerId);
				const { values } = developPlayer(
					{
						values: p.values,
						position: p.position,
						age: ageAt(opts.birthDates.get(p.playerId) ?? null, opts.year),
						ratedApps: r?.apps ?? 0,
						avgRating: r ? r.sum / r.apps : null,
						coachOffset: opts.coachOffsetOf(clubId),
						focusShares: { balanced: 1 },
						potential: p.potential ?? null,
						overall: p.overall,
					},
					createRng(
						deriveSeed(
							opts.runSeed,
							STREAM_DEVELOPMENT,
							opts.season,
							p.playerId,
						),
					),
				);
				return withValues(p, values);
			}),
		]),
	);
}

/**
 * One run of the world: `seasons` seasons of every league (double round-robin of its current
 * clubs, schedule from the run seed), the play-off winner = the best placed club of the play-off
 * places (as the promotion report's boundary; in Spain the higher placed club of every tie,
 * spanishSeededOutcomes), transitionWorld between seasons. With `develop`
 * every player develops after each season (balanced training) from the ratings of his season's
 * matches and his club coach's offset: coachDevelopmentOffsets per league of the season results
 * Σ (score - (p.home + 0.5 p.draw)) with outcomeProbabilities on the kickoff ratings of each
 * match (`coachMax`, default DEVELOPMENT_MODEL.coachMax). Same `runSeed` = same season 1 in both
 * variants.
 */
export function simulateWorld(
	input: DevelopmentReportInput,
	opts: {
		seasons: number;
		runSeed: number;
		develop: boolean;
		firstYear?: number;
		engine?: SeasonEngine;
		/** Offset of the best / worst coach of a league; default DEVELOPMENT_MODEL.coachMax. */
		coachMax?: number;
		/**
		 * False: no shadow world (coachInfo null). It follows the players of the start by id, so a run
		 * whose hooks add or remove players has to switch it off. Default true.
		 */
		shadow?: boolean;
		/** Called after every season (after transitionWorld); uses no rng. */
		onSeason?: (season: WorldSeason) => void;
		/**
		 * Called after the matches of every season and before its development, with the leagues'
		 * results and per-match kickoff ratings (collected only when set; no rng); returns the
		 * squads after the hook's changes (a new map; players it leaves alone keep their object).
		 * The attribute changes go to the shadow world of variant B too; moves between clubs do not
		 * (it develops everybody with coach 0 and only its mean over all players is read).
		 */
		afterMatches?: (played: WorldPlayed) => Map<number, PlayerAttributes[]>;
		/**
		 * Called before the matches of every season from the second on, with the leagues after the
		 * promotions and relegations and the rated appearances of the finished season (variant B; no
		 * rng); returns the squads to play it with, under the rules of `afterMatches`. With `shadow`
		 * false it may also add and remove players; it then adds the birth dates of the new ones to
		 * `input.birthDates`, which is read again after every season.
		 */
		beforeSeason?: (
			world: WorldBeforeSeason,
		) => Map<number, PlayerAttributes[]>;
	},
): WorldRun {
	const coachMax = opts.coachMax ?? DEVELOPMENT_MODEL.coachMax;
	const firstYear = opts.firstYear ?? DEFAULT_FIRST_YEAR;
	const leagueById = new Map(input.leagues.map((l) => [l.leagueApiId, l]));
	const names = new Map(
		input.leagues.flatMap((l) => l.clubs.map((c) => [c.clubId, c.name])),
	);
	const tierOf = (leagueApiId: number) =>
		leagueById.get(leagueApiId as CareerLeagueId)?.tier ?? 0;
	let composition = new Map<number, number[]>(
		input.leagues.map((l) => [l.leagueApiId, l.clubs.map((c) => c.clubId)]),
	);
	let squads = new Map(input.squads);
	// Shadow world of variant B: the same development with coach 0 (no effect on the matches).
	let shadow =
		opts.develop && opts.shadow !== false ? new Map(input.squads) : null;
	let promotedInto = new Map<number, number>();
	const seasons: Map<number, TierSeason>[] = [];
	// Ratings of the season being played; until the next one starts, of the finished one.
	let ratings: SeasonRatings = new Map();

	for (let s = 1; s <= opts.seasons; s++) {
		if (opts.beforeSeason && s > 1) {
			const after = opts.beforeSeason({
				season: s,
				leagues: input.leagues.map((l) => ({
					leagueApiId: l.leagueApiId,
					tier: l.tier,
					clubIds: [...(composition.get(l.leagueApiId) ?? [])],
				})),
				squads,
				ratedApps: new Map([...ratings].map(([id, r]) => [id, r.apps])),
			});
			if (shadow) shadow = carryChanges(shadow, squads, after);
			squads = after;
		}
		ratings = new Map();
		const onAppearance = opts.develop ? ratingsCollector(ratings) : undefined;

		const tables: Record<number, number[]> = {};
		const spanishTables: Record<number, SpanishTableRow[]> = {};
		const playoffWinners: Record<number, number> = {};
		const stdOf = new Map<number, number>();
		const leagueSeasons: WorldLeagueSeason[] = [];
		const playedLeagues: PlayedLeague[] = [];
		const collect = Boolean(opts.onSeason || opts.afterMatches);
		const ratingSums = new Map<
			number,
			{ attack: number; defense: number; n: number }
		>();
		// Variant B: season result over the squad expectation per club, per league.
		const coachSeats: CoachSeason[] = [];
		for (const league of input.leagues) {
			const id = league.leagueApiId;
			const clubIds = composition.get(id) ?? [];
			// Fixtures in the order played and the clubs' kickoff ratings (the per-season hook).
			const played: SeasonFixture[] = [];
			const matchRatings: PlayedLeague["matchRatings"] = [];
			const addRatings = (clubId: number, r: Ratings) => {
				const sum = ratingSums.get(clubId);
				if (sum) {
					sum.attack += r.attack;
					sum.defense += r.defense;
					sum.n++;
				} else
					ratingSums.set(clubId, {
						attack: r.attack,
						defense: r.defense,
						n: 1,
					});
			};
			const { clubs, fixtures, results, seats } = playLeagueSeason({
				league,
				clubIds,
				names,
				season: s,
				runSeed: opts.runSeed,
				squads,
				develop: opts.develop,
				...(input.tactics ? { tactics: input.tactics } : {}),
				...(opts.engine ? { engine: opts.engine } : {}),
				...(onAppearance ? { onAppearance } : {}),
				...(collect
					? {
							onKickoff: (f, home, away) => {
								played.push(f);
								addRatings(f.homeClubId, home);
								addRatings(f.awayClubId, away);
								if (opts.afterMatches) matchRatings.push({ home, away });
							},
						}
					: {}),
			});
			coachSeats.push(...seats);
			const rows = leagueTable(results, clubs);
			const table = rows.map((r) => r.clubId);
			tables[id] = table;
			const isSpain = careerLeagueOf(id).country === "Spain";
			if (isSpain) spanishTables[id] = rows;
			const playoff = CAREER_RULES[id].playoff;
			if (playoff && !isSpain) {
				const winner = table[playoff[0] - 1];
				if (winner !== undefined) playoffWinners[id] = winner;
			}
			stdOf.set(id, leagueStats(results, clubs).pointsStd);
			if (collect) {
				const leagueSeason: WorldLeagueSeason = {
					leagueApiId: id,
					tier: league.tier,
					clubIds: [...clubIds],
					totalRounds: fixtures.reduce((m, f) => Math.max(m, f.round), 0),
					results: results.map((r, i) => {
						const f = played[i];
						if (!f)
							throw new Error("development-report: no kickoff for a match");
						return { ...r, round: f.round };
					}),
					table,
				};
				leagueSeasons.push(leagueSeason);
				if (opts.afterMatches) {
					playedLeagues.push({ ...leagueSeason, matchRatings });
				}
			}
		}

		if (opts.afterMatches) {
			const after = opts.afterMatches({
				season: s,
				leagues: playedLeagues,
				squads,
			});
			if (shadow) shadow = carryChanges(shadow, squads, after);
			squads = after;
		}

		if (opts.develop) {
			const year = firstYear + s - 1;
			const offsets = coachDevelopmentOffsets(coachSeats, coachMax);
			const develop = (
				from: Map<number, PlayerAttributes[]>,
				coachOffsetOf: (clubId: number) => number,
			) =>
				developSquads(from, {
					season: s,
					year,
					runSeed: opts.runSeed,
					birthDates: input.birthDates,
					ratings,
					coachOffsetOf,
				});
			squads = develop(squads, (clubId) => offsets.get(clubId) ?? 0);
			if (shadow) shadow = develop(shadow, () => 0);
		}

		const transitionSeed = deriveSeed(opts.runSeed, s, KEY_TRANSITION);
		const spanishInput = input.spain && {
			...input.spain,
			tables: spanishTables,
			seed: transitionSeed,
		};
		const transition = transitionWorld({
			tables,
			playoffWinners,
			seed: transitionSeed,
			...(spanishInput
				? {
						spain: {
							input: spanishInput,
							outcomes: spanishSeededOutcomes(spanishInput),
						},
					}
				: {}),
		});
		const leftTier = new Map<number, number>();
		const relegated = new Set<number>();
		const nextPromotedInto = new Map<number, number>();
		for (const m of transition.moves) {
			const from = tierOf(m.from);
			const to = tierOf(m.to);
			if (from !== to) leftTier.set(m.clubId, from);
			if (m.kind === "relegated") relegated.add(m.clubId);
			else nextPromotedInto.set(m.clubId, to);
		}

		const byTier = new Map<number, TierSeason>();
		const tiers = [...new Set(input.leagues.map((l) => l.tier))].sort(
			(a, b) => a - b,
		);
		for (const tier of tiers) {
			const leagues = input.leagues.filter((l) => l.tier === tier);
			const clubIds = leagues.flatMap(
				(l) => composition.get(l.leagueApiId) ?? [],
			);
			const overall = clubIds.flatMap((c) =>
				(squads.get(c) ?? []).map((p) => p.overall),
			);
			const promoted = clubIds.filter((c) => promotedInto.get(c) === tier);
			byTier.set(tier, {
				pointsStd: mean(leagues.map((l) => stdOf.get(l.leagueApiId) ?? 0)),
				meanOverall: mean(overall),
				promoted: promoted.length,
				promotedRelegated: promoted.filter((c) => relegated.has(c)).length,
				clubs: clubIds.length,
				moved: clubIds.filter((c) => leftTier.has(c)).length,
			});
		}
		seasons.push(byTier);
		opts.onSeason?.({
			season: s,
			leagues: leagueSeasons,
			ratings: new Map(
				[...ratingSums].map(([clubId, r]) => [
					clubId,
					{ attack: r.attack / r.n, defense: r.defense / r.n },
				]),
			),
			moves: transition.moves,
			nextLeagues: transition.leagues,
			dragged: transition.dragged,
		});
		composition = new Map(
			Object.entries(transition.leagues).map(([id, ids]) => [Number(id), ids]),
		);
		promotedInto = nextPromotedInto;
	}

	const allOverall = (m: Map<number, PlayerAttributes[]>) =>
		mean([...m.values()].flatMap((sq) => sq.map((p) => p.overall)));
	return {
		seasons,
		squads,
		coachInfo: shadow
			? { rank: allOverall(squads), zero: allOverall(shadow) }
			: null,
	};
}

/** Sums of one (season, tier) over the runs. */
type Pooled = {
	pointsStd: number[];
	meanOverall: number[];
	promoted: number;
	promotedRelegated: number;
	clubs: number;
	moved: number;
};

function pool(runs: WorldRun[], seasons: number): Map<number, Pooled>[] {
	const out: Map<number, Pooled>[] = [];
	for (let s = 0; s < seasons; s++) {
		const byTier = new Map<number, Pooled>();
		for (const run of runs) {
			for (const [tier, m] of run.seasons[s] ?? []) {
				let p = byTier.get(tier);
				if (!p) {
					p = {
						pointsStd: [],
						meanOverall: [],
						promoted: 0,
						promotedRelegated: 0,
						clubs: 0,
						moved: 0,
					};
					byTier.set(tier, p);
				}
				p.pointsStd.push(m.pointsStd);
				p.meanOverall.push(m.meanOverall);
				p.promoted += m.promoted;
				p.promotedRelegated += m.promotedRelegated;
				p.clubs += m.clubs;
				p.moved += m.moved;
			}
		}
		out.push(byTier);
	}
	return out;
}

const pct = (num: number, den: number) => (den > 0 ? (num / den) * 100 : null);
const f = (v: number | null, d = 1) => (v === null ? "—" : v.toFixed(d));
const verdict = (ok: boolean) => (ok ? "PASS" : "FAIL");

export type DevelopmentTierSummary = {
	tier: number;
	pointsStdA: number;
	pointsStdB: number;
	/** Immediate relegation of promoted clubs over all seasons, per cent; null = none promoted. */
	immediateA: number | null;
	immediateB: number | null;
	stdOk: boolean;
};

export type DevelopmentReport = {
	lines: string[];
	exitCode: number;
	failed: string[];
	tiers: DevelopmentTierSummary[];
	/** Pooled share of promoted clubs relegated straight back over tiers and seasons, per cent. */
	immediate: { a: number | null; b: number | null; ok: boolean };
	coachInfo: { rank: number; zero: number };
	runsA: WorldRun[];
	runsB: WorldRun[];
};

/**
 * `runs` runs of the world for `seasons` seasons, A without and B with development (the same seed
 * per run), and the gate: per tier the mean points std of B <= POINTS_STD_MAX or <= A +
 * POINTS_STD_MARGIN; the pooled share of promoted clubs relegated straight back in B within
 * ± IMMEDIATE_RELEGATION_MARGIN_PP of A. Exit 1 on FAIL.
 */
export function buildDevelopmentReport(
	input: DevelopmentReportInput,
	opts: DevelopmentReportOptions = {},
): DevelopmentReport {
	const seasons = opts.seasons ?? 10;
	const runs = opts.runs ?? 5;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const t0 = now();

	const runsA: WorldRun[] = [];
	const runsB: WorldRun[] = [];
	for (let r = 1; r <= runs; r++) {
		const runSeed = deriveSeed(seed, r);
		const common = {
			seasons,
			runSeed,
			...(opts.firstYear !== undefined ? { firstYear: opts.firstYear } : {}),
			...(opts.engine ? { engine: opts.engine } : {}),
		};
		runsA.push(simulateWorld(input, { ...common, develop: false }));
		runsB.push(simulateWorld(input, { ...common, develop: true }));
	}
	const a = pool(runsA, seasons);
	const b = pool(runsB, seasons);
	const tiers = [...new Set(input.leagues.map((l) => l.tier))].sort(
		(x, y) => x - y,
	);

	const rows: string[] = [];
	for (let s = 0; s < seasons; s++) {
		for (const tier of tiers) {
			const pa = a[s]?.get(tier);
			const pb = b[s]?.get(tier);
			if (!pa || !pb) continue;
			rows.push(
				`${String(s + 1).padStart(3)} ${String(tier).padStart(4)} ${f(mean(pa.pointsStd)).padStart(6)} ${f(mean(pb.pointsStd)).padStart(6)} ${f(mean(pa.meanOverall)).padStart(6)} ${f(mean(pb.meanOverall)).padStart(6)} ${f(pct(pa.promotedRelegated, pa.promoted), 0).padStart(6)} ${f(pct(pb.promotedRelegated, pb.promoted), 0).padStart(6)} ${f(pct(pa.moved, pa.clubs), 0).padStart(6)} ${f(pct(pb.moved, pb.clubs), 0).padStart(6)}`,
			);
		}
	}

	const failed: string[] = [];
	const summaries: DevelopmentTierSummary[] = [];
	const summaryRows: string[] = [];
	let immA = [0, 0];
	let immB = [0, 0];
	for (const tier of tiers) {
		const all = (x: Map<number, Pooled>[]) =>
			x.flatMap((m) => {
				const p = m.get(tier);
				return p ? [p] : [];
			});
		const ta = all(a);
		const tb = all(b);
		const stdA = mean(ta.flatMap((p) => p.pointsStd));
		const stdB = mean(tb.flatMap((p) => p.pointsStd));
		const sum = (xs: Pooled[], k: "promoted" | "promotedRelegated") =>
			xs.reduce((acc, p) => acc + p[k], 0);
		const [na, da] = [sum(ta, "promotedRelegated"), sum(ta, "promoted")];
		const [nb, db] = [sum(tb, "promotedRelegated"), sum(tb, "promoted")];
		immA = [(immA[0] ?? 0) + na, (immA[1] ?? 0) + da];
		immB = [(immB[0] ?? 0) + nb, (immB[1] ?? 0) + db];
		const stdOk = stdB <= POINTS_STD_MAX || stdB <= stdA + POINTS_STD_MARGIN;
		if (!stdOk) failed.push(`std pkt poziom ${tier}`);
		const immediateA = pct(na, da);
		const immediateB = pct(nb, db);
		summaries.push({
			tier,
			pointsStdA: stdA,
			pointsStdB: stdB,
			immediateA,
			immediateB,
			stdOk,
		});
		summaryRows.push(
			`${String(tier).padStart(6)} ${f(stdA).padStart(6)} ${f(stdB).padStart(6)} ${verdict(stdOk).padStart(6)} ${f(immediateA).padStart(7)} ${f(immediateB).padStart(7)} ${`${nb}/${db}`.padStart(9)}`,
		);
	}
	const immediateA = pct(immA[0] ?? 0, immA[1] ?? 0);
	const immediateB = pct(immB[0] ?? 0, immB[1] ?? 0);
	const immOk =
		immediateA === null ||
		immediateB === null ||
		Math.abs(immediateB - immediateA) <= IMMEDIATE_RELEGATION_MARGIN_PP;
	if (!immOk) failed.push("natychmiastowe spadki");

	const coachInfo = {
		rank: mean(runsB.map((r) => r.coachInfo?.rank ?? 0)),
		zero: mean(runsB.map((r) => r.coachInfo?.zero ?? 0)),
	};

	const lines = [
		`rozjazd siły: sezonów ${seasons}, przebiegów ${runs}, seed ${seed}, ${Math.round(now() - t0)} ms; A bez rozwoju, B z rozwojem (trener: ranga wyniku w lidze ±${DEVELOPMENT_MODEL.coachMax}, trening zrównoważony)`,
		"std = odchylenie punktów, ovr = średni overall kadr po sezonie, spadek = % beniaminków spadających od razu, zmiana = % klubów zmieniających poziom",
		`sez. poz. ${"std A".padStart(6)} ${"std B".padStart(6)} ${"ovr A".padStart(6)} ${"ovr B".padStart(6)} ${"spd A".padStart(6)} ${"spd B".padStart(6)} ${"zm A".padStart(6)} ${"zm B".padStart(6)}`,
		...rows,
		`sezony 1–${seasons}: bramka std B ≤ ${POINTS_STD_MAX} albo ≤ A + ${POINTS_STD_MARGIN}`,
		`poziom ${"std A".padStart(6)} ${"std B".padStart(6)} ${"wynik".padStart(6)} ${"spd A %".padStart(7)} ${"spd B %".padStart(7)} ${"B n".padStart(9)}`,
		...summaryRows,
		`natychmiastowe spadki beniaminków (poziomy razem): A ${f(immediateA)}% (${immA[0]}/${immA[1]}), B ${f(immediateB)}% (${immB[0]}/${immB[1]}), dopuszczalne ±${IMMEDIATE_RELEGATION_MARGIN_PP} pp → ${verdict(immOk)}`,
		`informacyjnie (bez bramki): średni overall piłkarza po ${seasons} sezonach w B, trener z rangi: ${f(coachInfo.rank, 2)}, trener 0 (te same oceny): ${f(coachInfo.zero, 2)}, różnica ${f(coachInfo.rank - coachInfo.zero, 2)}`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return {
		lines,
		exitCode: failed.length === 0 ? 0 : 1,
		failed,
		tiers: summaries,
		immediate: { a: immediateA, b: immediateB, ok: immOk },
		coachInfo,
		runsA,
		runsB,
	};
}
