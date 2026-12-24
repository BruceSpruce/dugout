// Paid training balance report: the career world chained over several seasons (simulateWorld, as
// the development and market reports), variant A without paid training and B with the AI coaches'
// sessions (paid-training.ts), both with player development. Prints per tier the sessions, the
// spending, the coaches' points, the squads' strength and the points spread, and gates the price
// and the AI frequency; an always-training club per tier (up to the season limit) shows
// whether a session is worth its price.
// Proxies of the career ledger: the coaches' points are replayed per league step (stepOfRound) from
// the start points of the club's strength place (seedPoints) with pointsOfWrite on the kickoff
// ratings of the played matches, a coach stays with his club (no market, no coach effect on the
// matches); sessions are decided per league step on the running balance, their gains are applied at
// the end of the season (before the development, not during it), injuries are only counted on fresh
// states (an undercount); cup, play-off and season bonuses are left out.
// The transfers report (transfers-report.ts) reuses the replay with `transfers`: the AI coaches also
// trade in both windows on the same balances (simulateTrainingRun). With `generations` (both the
// transfers and the generations report) old players retire and academy players join every summer.
// The pure engine part is one function per run and variant (a plain, serialisable result) and one
// that summarises and gates; running the independent runs in parallel is the caller's business.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	type AttributeId,
	aggregateAttributes,
	type PlayerAttributes,
} from "./attributes";
import { coachRatingOffset } from "./coach-effect";
import { type CoachWindow, median } from "./coach-market";
import { type PointsMatch, pointsOfWrite, seedPoints } from "./coach-points";
import {
	DEFAULT_FIRST_YEAR,
	type DevelopmentReportInput,
	IMMEDIATE_RELEGATION_MARGIN_PP,
	POINTS_STD_MARGIN,
	POINTS_STD_MAX,
	simulateWorld,
} from "./development-report";
import {
	birthDateOrAssumed,
	drawPotential,
	GENERATIONS,
	planGenerations,
	potentialStars,
	STREAM_POTENTIAL,
} from "./generations";
import { deriveSeed } from "./live-match";
import { MATCH_MODEL } from "./match";
import {
	aiChoice,
	canAfford,
	PAID_TRAINING,
	runSession,
	STREAM_TRAINING,
	sessionPrice,
	type TrainingStates,
} from "./paid-training";
import { ageAt, DEVELOPMENT_MODEL } from "./player-development";
import { createRng, type Rng } from "./rng";
import type { SeasonEngine } from "./season";
import { bestElevenFor, DEFAULT_TACTIC, teamRatings } from "./tactics";
import {
	leagueFloors,
	type PlannedTransfer,
	planTransferWindow,
	STREAM_TRANSFERS,
	TRANSFERS,
} from "./transfers";
import {
	stepOfRound,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
	WORLD_STEPS,
} from "./world-calendar";

/**
 * Gate: AI sessions per employed coach and season, tiers 1-4 together, within this range. It was
 * 2-8 while a session cost 0.125 of the stakes; at three times the price and gain a third of the
 * sessions is the same spending and effect.
 */
export const AI_SESSIONS_RANGE = { min: 2 / 3, max: 8 / 3 } as const;
/** Gate: mean overall of B per tier after the last season at most A + this. */
export const OVERALL_MARGIN = 1.5;
/** Gate: median coach points of B per tier 1-4 after the last season at least this share of A. */
export const MEDIAN_POINTS_MIN_SHARE = 0.5;
/** Gate: the always-training clubs' squad overall after the last season at most A + this. */
export const TRACKED_OVERALL_MARGIN = 5;

/** Sub-key of the run seed for the luck of the points replay (simulateWorld uses 1 and 2). */
const KEY_POINTS = 31;

const FRESH_STATES: TrainingStates = new Map();

export type TrainingVariant = "A" | "B";

/** Measurements of one tier in one season (the world run's TierSeason). */
export type TierMeasure = {
	tier: number;
	pointsStd: number;
	meanOverall: number;
	promoted: number;
	promotedRelegated: number;
	clubs: number;
	moved: number;
};

/** Training of one tier in one season; the always-training clubs are not counted here. */
export type TierTraining = {
	tier: number;
	/** Coaches of the tier (every club has one). */
	coaches: number;
	sessions: number;
	/** Points spent. */
	spent: number;
	/** Players injured by team sessions. */
	injuries: number;
	/** Coach points at the end of the season, one per coach. */
	points: number[];
};

/** One season of an always-training club (the same club is followed in A, where it never trains). */
export type TrackedSeason = {
	tier: number;
	sessions: number;
	spent: number;
	/** Coach points at the end of the season's matches. */
	points: number;
	/** Ratings of the best eleven and mean overall of the squad after the season's development. */
	attack: number;
	defense: number;
	overall: number;
};

export type TrackedClub = {
	clubId: number;
	/** Tier of the club in season 1 (1-4). */
	startTier: number;
	seasons: TrackedSeason[];
};

/** Transfers of the clubs of one tier in one window; a transfer counts for the buyer's tier. */
export type TierTransfers = {
	season: number;
	window: CoachWindow;
	tier: number;
	/** Purchases of the tier's clubs. */
	count: number;
	/** Points its clubs paid for them. */
	spent: number;
	/** Points its clubs got for their sales. */
	earned: number;
	/** Purchases by the way the player goes: from a lower, the same or a higher tier. */
	upTier: number;
	sameTier: number;
	downTier: number;
	/** The same three for the players up to GENERATIONS.prospectMaxAge. */
	youngUp: number;
	youngSame: number;
	youngDown: number;
};

/** Squads of one tier as they start a season (after the summer). */
export type TierSquads = {
	tier: number;
	/** Mean overall and age over the best elevens of its clubs. */
	elevenOverall: number;
	elevenAge: number;
	/** Players up to GENERATIONS.prospectMaxAge with a potential, by stars (1-5). */
	stars: number[];
};

/** Retired and joined players of the clubs of one tier in the summer before `season`. */
export type TierGenerations = {
	season: number;
	tier: number;
	clubs: number;
	retired: number;
	joined: number;
};

/** Squad sizes over the clubs, at the start, after every generations step and every window. */
export type SquadSizes = {
	min: number;
	max: number;
	/**
	 * Clubs that a window or a generations step took out of the bounds of TRANSFERS.squad, or further
	 * out of them.
	 */
	outOfBounds: number;
};

/** One run of one variant: plain data only. */
export type TrainingRun = {
	variant: TrainingVariant;
	runSeed: number;
	/** [season index][tier] measurements of the world. */
	seasons: TierMeasure[][];
	/** [season index][tier] training of the AI coaches. */
	training: TierTraining[][];
	tracked: TrackedClub[];
	/** Lowest balance right after paying a session or a transfer; Infinity = nothing paid. */
	minBalanceAfterPay: number;
	/** A row per window and tier; empty without transfers. */
	transfers: TierTransfers[];
	squadSizes: SquadSizes;
	/** [season index][tier] squads at the start of the season. */
	squads: TierSquads[][];
	/** A row per summer and tier; empty without generations. */
	generations: TierGenerations[];
};

const mean = (xs: number[]) =>
	xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;

/** Strength of a squad: mean overall of its eleven best players. */
const strengthOf = (squad: readonly PlayerAttributes[]) =>
	mean(
		[...squad]
			.sort((a, b) => b.overall - a.overall || a.playerId - b.playerId)
			.slice(0, 11)
			.map((p) => p.overall),
	);

/**
 * The clubs that train at every step they can afford until the season limit: per tier 1-4 the club
 * in the middle of its league by strength at the start (first league of the tier). Same in both
 * variants.
 */
export function trackedClubs(
	input: DevelopmentReportInput,
): Map<number, number> {
	const out = new Map<number, number>();
	for (const tier of [1, 2, 3, 4]) {
		const league = input.leagues.find((l) => l.tier === tier);
		if (!league) continue;
		const ranked = league.clubs
			.map((c) => ({
				clubId: c.clubId,
				strength: strengthOf(input.squads.get(c.clubId) ?? []),
			}))
			.sort((a, b) => b.strength - a.strength || a.clubId - b.clubId);
		const mid = ranked[Math.floor(ranked.length / 2)];
		if (mid) out.set(mid.clubId, tier);
	}
	return out;
}

/** An rng whose first draw is 0 (the chance roll of aiChoice passes), then `rng`. */
function firstDrawZero(rng: Rng): Rng {
	let first = true;
	return () => {
		if (first) {
			first = false;
			return 0;
		}
		return rng();
	};
}

type Squads = Map<number, PlayerAttributes[]>;
type SessionGains = Map<number, { attribute: AttributeId; tenths: number }[]>;

/**
 * The squads after the moves (in their order; the player goes to the end of the new squad). Throws
 * when a player is not in the squad he leaves. Clubs without a move keep their array.
 */
export function applyTransfers(
	squads: Squads,
	moves: readonly Pick<
		PlannedTransfer,
		"playerId" | "fromClubId" | "toClubId"
	>[],
): Squads {
	const out = new Map(squads);
	for (const { playerId, fromClubId, toClubId } of moves) {
		const from = out.get(fromClubId) ?? [];
		const player = from.find((p) => p.playerId === playerId);
		if (!player) {
			throw new Error(
				`training-report: player ${playerId} is not in club ${fromClubId}`,
			);
		}
		out.set(
			fromClubId,
			from.filter((p) => p !== player),
		);
		out.set(toClubId, [
			...(out.get(toClubId) ?? []),
			{ ...player, clubId: toClubId },
		]);
	}
	return out;
}

/** The squads with the session gains of a season, by player wherever he plays; clamped to 99.9. */
export function applyGains(squads: Squads, gains: SessionGains): Squads {
	if (gains.size === 0) return squads;
	return new Map(
		[...squads].map(([clubId, squad]) => [
			clubId,
			squad.map((p) => {
				const list = gains.get(p.playerId);
				if (!list) return p;
				const values = { ...p.values };
				for (const g of list) {
					values[g.attribute] = Math.min(
						99.9,
						Math.round(values[g.attribute] * 10 + g.tenths) / 10,
					);
				}
				return {
					...p,
					...aggregateAttributes(values, p.position),
					values,
				};
			}),
		]),
	);
}

/**
 * Whether a window or a generations step left the squad outside the bounds without the squad being
 * so before it.
 */
function brokeBounds(
	before: readonly PlayerAttributes[],
	after: readonly PlayerAttributes[],
): boolean {
	const { min, max, positions } = TRANSFERS.squad;
	const below = (floor: number, was: number, is: number) =>
		is < floor && is < was;
	if (below(min, before.length, after.length)) return true;
	if (after.length > max && after.length > before.length) return true;
	return Object.entries(positions).some(([position, floor]) => {
		const count = (squad: readonly PlayerAttributes[]) =>
			squad.filter((p) => p.position === position).length;
		return below(floor, count(before), count(after));
	});
}

const isProspect = (age: number | null) =>
	age !== null && age <= GENERATIONS.prospectMaxAge;

/**
 * The world with a potential for every player and with known birth dates (birthDateOrAssumed), in
 * new maps: the run adds the academy players to them.
 */
function withPotentials(
	input: DevelopmentReportInput,
	year: number,
	runSeed: number,
): DevelopmentReportInput {
	const birthDates = new Map(input.birthDates);
	const squads: Squads = new Map();
	for (const [clubId, squad] of input.squads) {
		squads.set(
			clubId,
			squad.map((p) => {
				const born = birthDateOrAssumed(birthDates.get(p.playerId) ?? null);
				birthDates.set(p.playerId, born);
				const { overall, position, playerId } = p;
				const potential = drawPotential(
					{ overall, position, age: ageAt(born, year) },
					createRng(deriveSeed(runSeed, STREAM_POTENTIAL, 1, playerId)),
				);
				return { ...p, potential };
			}),
		);
	}
	return { ...input, squads, birthDates };
}

type SquadMetrics = { attack: number; defense: number; overall: number };

/**
 * One run of one variant: the world for `seasons` seasons with development; every season's
 * matches are replayed into the coach points per league step, and in B the AI coaches (and the
 * always-training clubs) buy sessions before the matches of a step.
 * With `transfers` nobody trains always (in either variant) and in B the AI coaches also trade: in
 * the summer window before every season from the second on, and in the winter window on the running
 * balances in the server's order (matches of the step, training for the next step, transfers). A
 * player bought in the winter trains with his new club at once but plays for it only from the next
 * season (the matches of the season are already played when the points are replayed).
 * With `generations` (either variant) the players of the start get a potential, and every summer from
 * the second season on planGenerations retires players and adds the academy ones before the transfer
 * window; the matches of the last season still to miss are not simulated (nobody is injured).
 */
export function simulateTrainingRun(
	input: DevelopmentReportInput,
	opts: {
		seasons: number;
		runSeed: number;
		variant: TrainingVariant;
		transfers?: boolean;
		generations?: boolean;
		firstYear?: number;
		engine?: SeasonEngine;
		/**
		 * Called with the squads after every summer (generations, transfers) and after the matches of
		 * every season.
		 */
		onSquads?: (
			season: number,
			at: "summer" | "end",
			squads: Map<number, PlayerAttributes[]>,
		) => void;
	},
): TrainingRun {
	const withGenerations = opts.generations === true;
	const yearOf = (season: number) =>
		(opts.firstYear ?? DEFAULT_FIRST_YEAR) + season - 1;
	/** The world of the run: with generations its own squads and birth dates, which grow. */
	const world = withGenerations
		? withPotentials(input, yearOf(1), opts.runSeed)
		: input;
	const withTraining = opts.variant === "B";
	const withTransfers = withTraining && opts.transfers === true;
	const tactics = input.tactics ?? new Map();
	const tracked = opts.transfers
		? new Map<number, number>()
		: trackedClubs(input);
	const models = new Map(
		input.leagues.map((l) => [l.leagueApiId as number, l.model ?? MATCH_MODEL]),
	);
	const leagueTiers = new Map(
		input.leagues.map((l) => [l.leagueApiId as number, l.tier]),
	);
	const tiers = [...new Set(input.leagues.map((l) => l.tier))].sort(
		(a, b) => a - b,
	);
	const points = new Map<number, number>();
	const training: TierTraining[][] = [];
	const trackedSeasons = new Map<
		number,
		Omit<TrackedSeason, keyof SquadMetrics>[]
	>([...tracked.keys()].map((id) => [id, []]));
	const trackedMetrics = new Map<number, SquadMetrics[]>(
		[...tracked.keys()].map((id) => [id, []]),
	);
	let fixtureId = 0;
	let minBalance = Number.POSITIVE_INFINITY;

	const transfers: TierTransfers[] = [];
	const squadRows: TierSquads[][] = [];
	const generations: TierGenerations[] = [];
	let lastPlayerId = 0;
	for (const squad of input.squads.values()) {
		for (const p of squad) lastPlayerId = Math.max(lastPlayerId, p.playerId);
	}
	const sizes = [...input.squads.values()].map((squad) => squad.length);
	const squadSizes: SquadSizes = {
		min: Math.min(...sizes),
		max: Math.max(...sizes),
		outOfBounds: 0,
	};
	const formations = new Map(
		[...input.squads.keys()].map((clubId) => [
			clubId,
			(tactics.get(clubId) ?? DEFAULT_TACTIC).formation,
		]),
	);

	const measureSizes = (before: Squads, after: Squads) => {
		for (const [clubId, squad] of after) {
			squadSizes.min = Math.min(squadSizes.min, squad.length);
			squadSizes.max = Math.max(squadSizes.max, squad.length);
			if (brokeBounds(before.get(clubId) ?? [], squad)) {
				squadSizes.outOfBounds++;
			}
		}
	};
	const agesOf = (squads: Squads, season: number) => {
		const ages = new Map<number, number | null>();
		for (const squad of squads.values()) {
			for (const p of squad) {
				ages.set(
					p.playerId,
					ageAt(world.birthDates.get(p.playerId) ?? null, yearOf(season)),
				);
			}
		}
		return ages;
	};

	/** The summer of the generations before `season`: the squads without the retired, with the new. */
	const runSummer = (
		season: number,
		tierOf: ReadonlyMap<number, number>,
		squads: Squads,
		ratedApps: ReadonlyMap<number, number>,
	): Squads => {
		const { retired, joined } = planGenerations({
			clubs: [...tierOf].map(([clubId, tier]) => ({ clubId, tier })),
			squads,
			ages: agesOf(squads, season),
			ratedApps,
			injuredFor: new Map(),
			seasonYear: yearOf(season),
			seedOf: (stream, id) => deriveSeed(opts.runSeed, stream, season, id),
		});
		const rows = new Map<number, TierGenerations>(
			tiers.map((tier) => [
				tier,
				{ season, tier, clubs: 0, retired: 0, joined: 0 },
			]),
		);
		const rowOf = (clubId: number) => rows.get(tierOf.get(clubId) ?? 0);
		for (const clubId of tierOf.keys()) {
			const row = rowOf(clubId);
			if (row) row.clubs++;
		}
		const gone = new Set(retired.map((p) => p.playerId));
		for (const p of retired) {
			const row = rowOf(p.clubId);
			if (row) row.retired++;
		}
		const after: Squads = new Map(
			[...squads].map(([clubId, squad]) => [
				clubId,
				squad.filter((p) => !gone.has(p.playerId)),
			]),
		);
		for (const { no: _no, age: _age, birthDate, ...player } of joined) {
			const playerId = ++lastPlayerId;
			world.birthDates.set(playerId, birthDate);
			after
				.get(player.clubId)
				?.push({ ...player, playerId, name: `#${playerId}` });
			const row = rowOf(player.clubId);
			if (row) row.joined++;
		}
		generations.push(...rows.values());
		measureSizes(squads, after);
		return after;
	};

	/** Best elevens and stars per tier of the squads a season is played with. */
	const recordTiers = (
		season: number,
		tierOf: ReadonlyMap<number, number>,
		squads: Squads,
	) => {
		const ages = agesOf(squads, season);
		squadRows.push(
			tiers.map((tier) => {
				const overalls: number[] = [];
				const elevenAges: number[] = [];
				const stars = [0, 0, 0, 0, 0];
				for (const [clubId, t] of tierOf) {
					if (t !== tier) continue;
					const squad = squads.get(clubId) ?? [];
					const formation = formations.get(clubId) ?? DEFAULT_TACTIC.formation;
					for (const { player } of bestElevenFor([...squad], formation)) {
						if (!player) continue;
						overalls.push(player.overall);
						elevenAges.push(
							ages.get(player.playerId) ?? DEVELOPMENT_MODEL.unknownAge,
						);
					}
					for (const { playerId, potential, overall } of squad) {
						const age = ages.get(playerId) ?? null;
						if (potential == null || !isProspect(age)) continue;
						const i = potentialStars(potential, overall) - 1;
						stars[i] = (stars[i] ?? 0) + 1;
					}
				}
				return {
					tier,
					elevenOverall: mean(overalls),
					elevenAge: mean(elevenAges),
					stars,
				};
			}),
		);
	};

	/** Plays a transfer window on the balances of the replay; the squads after it. */
	const runWindow = (
		season: number,
		window: CoachWindow,
		tierOf: ReadonlyMap<number, number>,
		squads: Squads,
	): Squads => {
		const byTier = new Map<number, Squads>();
		for (const [clubId, tier] of tierOf) {
			const clubs = byTier.get(tier) ?? new Map();
			byTier.set(tier, clubs.set(clubId, squads.get(clubId) ?? []));
		}
		const moves = planTransferWindow(
			{
				window,
				clubs: [...tierOf].map(([clubId, tier]) => ({
					clubId,
					coachId: clubId,
					tier,
					points: points.get(clubId) ?? 0,
					formation: formations.get(clubId) ?? DEFAULT_TACTIC.formation,
				})),
				squads,
				ages: agesOf(squads, season),
				injuredIds: new Set(),
				floors: leagueFloors(byTier, formations),
			},
			createRng(
				deriveSeed(
					opts.runSeed,
					STREAM_TRANSFERS,
					season,
					window === "summer" ? 1 : 2,
				),
			),
		);
		const rows = new Map<number, TierTransfers>(
			tiers.map((tier) => [
				tier,
				{
					season,
					window,
					tier,
					count: 0,
					spent: 0,
					earned: 0,
					upTier: 0,
					sameTier: 0,
					downTier: 0,
					youngUp: 0,
					youngSame: 0,
					youngDown: 0,
				},
			]),
		);
		for (const m of moves) {
			const balance = (points.get(m.toClubId) ?? 0) - m.price;
			points.set(m.toClubId, balance);
			minBalance = Math.min(minBalance, balance);
			points.set(m.fromClubId, (points.get(m.fromClubId) ?? 0) + m.income);
			const bought = rows.get(m.buyerTier);
			if (bought) {
				bought.count++;
				bought.spent += m.price;
				const young = isProspect(m.age) ? 1 : 0;
				if (m.buyerTier < m.sellerTier) {
					bought.upTier++;
					bought.youngUp += young;
				} else if (m.buyerTier === m.sellerTier) {
					bought.sameTier++;
					bought.youngSame += young;
				} else {
					bought.downTier++;
					bought.youngDown += young;
				}
			}
			const sold = rows.get(m.sellerTier);
			if (sold) sold.earned += m.income;
		}
		transfers.push(...rows.values());
		const after = applyTransfers(squads, moves);
		measureSizes(squads, after);
		return after;
	};

	const recordSquads = (squads: Map<number, PlayerAttributes[]>) => {
		for (const [clubId, list] of trackedMetrics) {
			const squad = squads.get(clubId) ?? [];
			const tactic = tactics.get(clubId) ?? DEFAULT_TACTIC;
			const r = teamRatings(
				bestElevenFor([...squad], tactic.formation),
				tactic,
			);
			list.push({
				attack: r.attack,
				defense: r.defense,
				overall: mean(squad.map((p) => p.overall)),
			});
		}
	};

	const afterMatches = (
		played: Parameters<
			NonNullable<Parameters<typeof simulateWorld>[1]["afterMatches"]>
		>[0],
	) => {
		const { season, leagues, squads } = played;
		// The squads of the running step: the winter window changes them.
		let current = squads;
		// The squads of the previous season after its development.
		if (season > 1) recordSquads(squads);
		const tierOf = new Map<number, number>();
		for (const l of leagues) for (const c of l.clubIds) tierOf.set(c, l.tier);
		recordTiers(season, tierOf, squads);
		if (season === 1) {
			for (const l of leagues) {
				const ranked = [...l.clubIds].sort(
					(a, b) =>
						strengthOf(squads.get(b) ?? []) - strengthOf(squads.get(a) ?? []) ||
						a - b,
				);
				for (const [i, clubId] of ranked.entries()) {
					points.set(
						clubId,
						seedPoints({ tier: l.tier, position: i + 1, clubs: ranked.length }),
					);
				}
			}
		}

		const byStep = new Map<number, PointsMatch[]>();
		for (const l of leagues) {
			for (const [i, r] of l.results.entries()) {
				const ratings = l.matchRatings[i];
				const step = stepOfRound(r.round, l.totalRounds);
				const list = byStep.get(step) ?? [];
				list.push({
					fixtureId: ++fixtureId,
					competitionSeasonId: l.leagueApiId,
					step,
					homeClubId: r.homeClubId,
					awayClubId: r.awayClubId,
					homeGoals: r.homeGoals,
					awayGoals: r.awayGoals,
					playoff: false,
					...(ratings ? { ratings } : {}),
				});
				byStep.set(step, list);
			}
		}

		const stats = new Map(
			[...tierOf.keys()].map((c) => [
				c,
				{ sessions: 0, spent: 0, injuries: 0 },
			]),
		);
		const gains: SessionGains = new Map();
		for (let step = 1; step <= WORLD_STEPS; step++) {
			if (withTraining) {
				for (const [clubId, tier] of tierOf) {
					const balance = points.get(clubId) ?? 0;
					const used = stats.get(clubId)?.sessions ?? 0;
					const squad = current.get(clubId) ?? [];
					const rng = createRng(
						deriveSeed(opts.runSeed, STREAM_TRAINING, season, step, clubId),
					);
					let choice = null;
					if (tracked.has(clubId)) {
						if (canAfford(balance, tier)) {
							choice = aiChoice(
								{
									points: Number.POSITIVE_INFINITY,
									tier,
									used,
									squad,
									states: FRESH_STATES,
								},
								firstDrawZero(rng),
							);
							// firstDrawZero consumed the chance roll; the session continues on rng.
						}
					} else {
						choice = aiChoice(
							{ points: balance, tier, used, squad, states: FRESH_STATES },
							rng,
						);
					}
					if (!choice) continue;
					const price = sessionPrice(tier);
					const result = runSession(
						{ choice, squad, states: FRESH_STATES },
						rng,
					);
					points.set(clubId, balance - price);
					minBalance = Math.min(minBalance, balance - price);
					const s = stats.get(clubId);
					if (s) {
						s.sessions++;
						s.spent += price;
						s.injuries += result.injuries.length;
					}
					for (const g of result.gains) {
						const list = gains.get(g.playerId) ?? [];
						list.push({ attribute: g.attribute, tenths: g.tenths });
						gains.set(g.playerId, list);
					}
				}
			}
			if (withTransfers && step === WINTER_WINDOW_AFTER_LEAGUE_STEP + 1) {
				current = runWindow(season, "winter", tierOf, current);
			}
			const matches = byStep.get(step) ?? [];
			if (matches.length === 0) continue;
			const seats = new Map<number, { coachId: number; points: number }>();
			for (const m of matches) {
				for (const clubId of [m.homeClubId, m.awayClubId]) {
					seats.set(clubId, {
						coachId: clubId,
						points: points.get(clubId) ?? 0,
					});
				}
			}
			const { points: after } = pointsOfWrite({
				matches,
				seats,
				models,
				tiers: leagueTiers,
				seed: deriveSeed(opts.runSeed, season, KEY_POINTS),
			});
			for (const [coachId, p] of after) points.set(coachId, p);
		}

		const rows: TierTraining[] = tiers.map((tier) => {
			const clubs = [...tierOf]
				.filter(([c, t]) => t === tier && !tracked.has(c))
				.map(([c]) => c);
			return {
				tier,
				coaches: clubs.length,
				sessions: clubs.reduce((n, c) => n + (stats.get(c)?.sessions ?? 0), 0),
				spent: clubs.reduce((n, c) => n + (stats.get(c)?.spent ?? 0), 0),
				injuries: clubs.reduce((n, c) => n + (stats.get(c)?.injuries ?? 0), 0),
				points: clubs.map((c) => points.get(c) ?? 0),
			};
		});
		training.push(rows);
		for (const [clubId, list] of trackedSeasons) {
			const s = stats.get(clubId);
			list.push({
				tier: tierOf.get(clubId) ?? 0,
				sessions: s?.sessions ?? 0,
				spent: s?.spent ?? 0,
				points: points.get(clubId) ?? 0,
			});
		}

		const after = applyGains(current, gains);
		opts.onSquads?.(season, "end", after);
		return after;
	};

	const run = simulateWorld(world, {
		seasons: opts.seasons,
		runSeed: opts.runSeed,
		develop: true,
		...(opts.firstYear !== undefined ? { firstYear: opts.firstYear } : {}),
		...(opts.engine ? { engine: opts.engine } : {}),
		...(withGenerations ? { shadow: false } : {}),
		afterMatches,
		...(withTransfers || withGenerations
			? {
					beforeSeason: ({ season, leagues, squads, ratedApps }) => {
						const tierOf = new Map(
							leagues.flatMap((l) => l.clubIds.map((c) => [c, l.tier])),
						);
						let after = squads;
						if (withGenerations) {
							after = runSummer(season, tierOf, after, ratedApps);
						}
						if (withTransfers) {
							after = runWindow(season, "summer", tierOf, after);
						}
						opts.onSquads?.(season, "summer", after);
						return after;
					},
				}
			: {}),
	});
	recordSquads(run.squads);

	return {
		variant: opts.variant,
		runSeed: opts.runSeed,
		seasons: run.seasons.map((m) =>
			[...m].map(([tier, t]) => ({
				tier,
				pointsStd: t.pointsStd,
				meanOverall: t.meanOverall,
				promoted: t.promoted,
				promotedRelegated: t.promotedRelegated,
				clubs: t.clubs,
				moved: t.moved,
			})),
		),
		training,
		tracked: [...tracked].map(([clubId, startTier]) => ({
			clubId,
			startTier,
			seasons: (trackedSeasons.get(clubId) ?? []).flatMap((s, i) => {
				const m = trackedMetrics.get(clubId)?.[i];
				return m ? [{ ...s, ...m }] : [];
			}),
		})),
		minBalanceAfterPay: minBalance,
		transfers,
		squadSizes,
		squads: squadRows,
		generations,
	};
}

export type TrainingReportOptions = {
	seasons?: number;
	runs?: number;
	seed?: number;
	firstYear?: number;
	engine?: SeasonEngine;
	now?: () => number;
};

/** The seed of run `r` (1-based), shared by both variants. */
export const runSeedOf = (seed: number, r: number) => deriveSeed(seed, r);

export type TrainingTierSummary = {
	tier: number;
	/** AI sessions per coach and season in B. */
	sessionsPerCoach: number;
	spentPerCoach: number;
	injuriesPerCoach: number;
	medianPointsA: number;
	medianPointsB: number;
	meanOverallA: number;
	meanOverallB: number;
	pointsStdA: number;
	pointsStdB: number;
	stdOk: boolean;
	overallOk: boolean;
	/** Tiers 1-4 only; null for the pool tier. */
	medianOk: boolean | null;
};

/** The always-training clubs of one start tier against the same club in A, over the runs. */
export type TrackedSummary = {
	startTier: number;
	sessionsPerSeason: number;
	spentPerSeason: number;
	/** After the season: B minus A of the best eleven's mean rating and of the coach offset. */
	after: Record<
		"first" | "last",
		{
			pointsA: number;
			pointsB: number;
			overall: number;
			rating: number;
			offset: number;
		}
	>;
};

export type TrainingReport = {
	lines: string[];
	exitCode: number;
	failed: string[];
	tiers: TrainingTierSummary[];
	tracked: TrackedSummary[];
	/** AI sessions per employed coach and season, tiers 1-4 together. */
	aiSessions: number;
	minBalanceAfterPay: number;
	immediate: { a: number | null; b: number | null; ok: boolean };
	/** Tracked clubs after the last season, mean over tiers 1-4: rating + offset change, overall change. */
	trackedPays: number;
	trackedOverall: number;
};

const pct = (num: number, den: number) => (den > 0 ? (num / den) * 100 : null);
const f = (v: number | null, d = 1) => (v === null ? "—" : v.toFixed(d));
const verdict = (ok: boolean) => (ok ? "PASS" : "FAIL");
const signed = (v: number, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;

/**
 * Summary and gates of the runs of A and B (same seeds, same order): price and AI frequency, see
 * the module comment. Gates (exit 1 on FAIL): points std of B per tier <= POINTS_STD_MAX or <= A +
 * POINTS_STD_MARGIN; immediate relegation of promoted clubs within +-IMMEDIATE_RELEGATION_MARGIN_PP
 * of A; mean overall of B at most A + OVERALL_MARGIN per tier after the last season; median coach
 * points of B at least MEDIAN_POINTS_MIN_SHARE of A per tier 1-4 after the last season; AI sessions
 * per coach and season (tiers 1-4 together) within AI_SESSIONS_RANGE; no balance below zero after
 * paying; the always-training clubs (mean of the tiers 1-4 after the last season): best-eleven
 * rating change plus coach offset change against A above 0 and squad overall at most A +
 * TRACKED_OVERALL_MARGIN.
 */
export function summarizeTrainingReport(
	runsA: TrainingRun[],
	runsB: TrainingRun[],
	opts: {
		seasons: number;
		runs: number;
		seed: number;
		ms: number;
		/** Median gate of a report with its own; default MEDIAN_POINTS_MIN_SHARE. */
		medianMinShare?: number;
	},
): TrainingReport {
	const { seasons, medianMinShare = MEDIAN_POINTS_MIN_SHARE } = opts;
	const last = seasons - 1;
	const tiers = [
		...new Set(
			runsA.flatMap((r) => r.seasons.flatMap((s) => s.map((t) => t.tier))),
		),
	].sort((a, b) => a - b);
	const measures = (runs: TrainingRun[], tier: number, season?: number) =>
		runs.flatMap((r) =>
			(season === undefined ? r.seasons : [r.seasons[season] ?? []])
				.flat()
				.filter((t) => t.tier === tier),
		);
	const trainingOf = (runs: TrainingRun[], tier: number, season?: number) =>
		runs.flatMap((r) =>
			(season === undefined ? r.training : [r.training[season] ?? []])
				.flat()
				.filter((t) => t.tier === tier),
		);
	const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

	const failed: string[] = [];
	const tierSummaries: TrainingTierSummary[] = [];
	const tierRows: string[] = [];
	let immA = [0, 0];
	let immB = [0, 0];
	let aiCoaches = 0;
	let aiSessions = 0;
	for (const tier of tiers) {
		const tb = trainingOf(runsB, tier);
		const coachSeasons = sum(tb.map((t) => t.coaches));
		const stdA = mean(measures(runsA, tier).map((t) => t.pointsStd));
		const stdB = mean(measures(runsB, tier).map((t) => t.pointsStd));
		const ovrA = mean(measures(runsA, tier, last).map((t) => t.meanOverall));
		const ovrB = mean(measures(runsB, tier, last).map((t) => t.meanOverall));
		const medA = median(trainingOf(runsA, tier, last).flatMap((t) => t.points));
		const medB = median(trainingOf(runsB, tier, last).flatMap((t) => t.points));
		const na = sum(measures(runsA, tier).map((t) => t.promotedRelegated));
		const da = sum(measures(runsA, tier).map((t) => t.promoted));
		const nb = sum(measures(runsB, tier).map((t) => t.promotedRelegated));
		const db = sum(measures(runsB, tier).map((t) => t.promoted));
		immA = [(immA[0] ?? 0) + na, (immA[1] ?? 0) + da];
		immB = [(immB[0] ?? 0) + nb, (immB[1] ?? 0) + db];
		const stdOk = stdB <= POINTS_STD_MAX || stdB <= stdA + POINTS_STD_MARGIN;
		const overallOk = ovrB <= ovrA + OVERALL_MARGIN;
		const medianOk = tier <= 4 ? medB >= medianMinShare * medA : null;
		if (!stdOk) failed.push(`std pkt poziom ${tier}`);
		if (!overallOk) failed.push(`overall poziom ${tier}`);
		if (medianOk === false) failed.push(`mediana punktów poziom ${tier}`);
		if (tier <= 4) {
			aiCoaches += coachSeasons;
			aiSessions += sum(tb.map((t) => t.sessions));
		}
		const per = (v: number) => (coachSeasons > 0 ? v / coachSeasons : 0);
		const summary: TrainingTierSummary = {
			tier,
			sessionsPerCoach: per(sum(tb.map((t) => t.sessions))),
			spentPerCoach: per(sum(tb.map((t) => t.spent))),
			injuriesPerCoach: per(sum(tb.map((t) => t.injuries))),
			medianPointsA: medA,
			medianPointsB: medB,
			meanOverallA: ovrA,
			meanOverallB: ovrB,
			pointsStdA: stdA,
			pointsStdB: stdB,
			stdOk,
			overallOk,
			medianOk,
		};
		tierSummaries.push(summary);
		tierRows.push(
			`${String(tier).padStart(6)} ${f(summary.sessionsPerCoach, 2).padStart(7)} ${f(summary.spentPerCoach, 1).padStart(8)} ${f(summary.injuriesPerCoach, 2).padStart(7)} ${f(medA, 0).padStart(8)} ${f(medB, 0).padStart(8)} ${f(ovrA, 2).padStart(6)} ${f(ovrB, 2).padStart(6)} ${f(stdA).padStart(6)} ${f(stdB).padStart(6)} ${verdict(stdOk && overallOk && medianOk !== false).padStart(6)}`,
		);
	}
	const aiPerCoach = aiCoaches > 0 ? aiSessions / aiCoaches : 0;
	const aiOk =
		aiPerCoach >= AI_SESSIONS_RANGE.min && aiPerCoach <= AI_SESSIONS_RANGE.max;
	if (!aiOk) failed.push("sesje AI na trenera");
	const minBalance = Math.min(...runsB.map((r) => r.minBalanceAfterPay));
	const balanceOk = minBalance >= 0;
	if (!balanceOk) failed.push("saldo poniżej zera");
	const immediateA = pct(immA[0] ?? 0, immA[1] ?? 0);
	const immediateB = pct(immB[0] ?? 0, immB[1] ?? 0);
	const immOk =
		immediateA === null ||
		immediateB === null ||
		Math.abs(immediateB - immediateA) <= IMMEDIATE_RELEGATION_MARGIN_PP;
	if (!immOk) failed.push("natychmiastowe spadki");

	// Rows per season: AI sessions per coach (tiers 1-4) and median points B as a share of A.
	const seasonRows: string[] = [];
	for (let s = 0; s < seasons; s++) {
		const t4 = [1, 2, 3, 4].flatMap((tier) => trainingOf(runsB, tier, s));
		const per = sum(t4.map((t) => t.coaches));
		const share = [1, 2, 3, 4].map((tier) => {
			const a = median(trainingOf(runsA, tier, s).flatMap((t) => t.points));
			const b = median(trainingOf(runsB, tier, s).flatMap((t) => t.points));
			return a > 0 ? `${f((b / a) * 100, 0)}%` : "—";
		});
		seasonRows.push(
			`${String(s + 1).padStart(4)} ${f(per > 0 ? sum(t4.map((t) => t.sessions)) / per : 0, 2).padStart(7)} ${share.map((x) => x.padStart(6)).join(" ")}`,
		);
	}

	// The always-training clubs: B against the same club in A, per start tier, over the runs.
	const trackedTiers = [1, 2, 3, 4];
	const trackedSummaries: TrackedSummary[] = [];
	const trackedRows: string[] = [];
	const at = (run: TrainingRun, tier: number, season: number) =>
		run.tracked.find((t) => t.startTier === tier)?.seasons[season];
	for (const tier of trackedTiers) {
		const pairs = runsA.flatMap((a, i) => {
			const b = runsB[i];
			return b ? [{ a, b }] : [];
		});
		const measure = (season: number) => {
			const xs = pairs.flatMap(({ a, b }) => {
				const sa = at(a, tier, season);
				const sb = at(b, tier, season);
				return sa && sb ? [{ sa, sb }] : [];
			});
			const ratingOf = (s: TrackedSeason) => (s.attack + s.defense) / 2;
			const offsetOf = (s: TrackedSeason) =>
				coachRatingOffset({ points: s.points, tier: s.tier });
			return {
				pointsA: mean(xs.map((x) => x.sa.points)),
				pointsB: mean(xs.map((x) => x.sb.points)),
				overall: mean(xs.map((x) => x.sb.overall - x.sa.overall)),
				rating: mean(xs.map((x) => ratingOf(x.sb) - ratingOf(x.sa))),
				offset: mean(xs.map((x) => offsetOf(x.sb) - offsetOf(x.sa))),
			};
		};
		const own = runsB.flatMap((r) =>
			r.tracked.filter((t) => t.startTier === tier),
		);
		const summary: TrackedSummary = {
			startTier: tier,
			sessionsPerSeason: mean(
				own.flatMap((t) => t.seasons.map((s) => s.sessions)),
			),
			spentPerSeason: mean(own.flatMap((t) => t.seasons.map((s) => s.spent))),
			after: { first: measure(0), last: measure(last) },
		};
		trackedSummaries.push(summary);
		const row = (label: string, m: TrackedSummary["after"]["first"]) =>
			`${String(tier).padStart(6)} ${label.padStart(8)} ${f(summary.sessionsPerSeason, 1).padStart(7)} ${f(summary.spentPerSeason, 0).padStart(7)} ${f(m.pointsA, 0).padStart(8)} ${f(m.pointsB, 0).padStart(8)} ${signed(m.overall).padStart(8)} ${signed(m.rating).padStart(8)} ${signed(m.offset).padStart(8)} ${signed(m.rating + m.offset).padStart(8)}`;
		trackedRows.push(row("sezon 1", summary.after.first));
		trackedRows.push(row(`sezon ${seasons}`, summary.after.last));
	}
	const avgOf = (pick: (s: TrackedSummary) => number) =>
		mean(trackedSummaries.map(pick));
	const trackedPays = avgOf((s) => s.after.last.rating + s.after.last.offset);
	const trackedOverall = avgOf((s) => s.after.last.overall);
	const paysOk = trackedPays > 0;
	const runawayOk = trackedOverall <= TRACKED_OVERALL_MARGIN;
	if (!paysOk) failed.push("trening się nie opłaca");
	if (!runawayOk) failed.push("ucieczka siły");
	const firstPays = mean(
		trackedSummaries.map((s) => s.after.first.rating + s.after.first.offset),
	);
	const firstOverall = mean(trackedSummaries.map((s) => s.after.first.overall));

	const p = PAID_TRAINING;
	const lines = [
		`trening płatny: sezonów ${seasons}, przebiegów ${opts.runs}, seed ${opts.seed}, ${Math.round(opts.ms)} ms; A bez treningu, B z sesjami trenerów AI (obie z rozwojem)`,
		`parametry: limit ${p.maxSessionsPerSeason} sesji na sezon, cena ${p.priceShare} stawki, szansa drużyna ${p.teamChance} / indywidualny ${p.individualChance}, zysk ${p.teamGain} / ${p.individualGain}, kontuzja ${p.injuryChance}, AI: rezerwa ${p.aiReserveStakes} stawek, szansa na krok ${p.aiSessionChance}`,
		"proxy: punkty trenerów z kolejek (kroki, seedPoints wg siły klubu, bez pucharu, baraży i premii sezonu), trener zostaje w klubie, zyski sesji po sezonie (przed rozwojem), kontuzje tylko policzone na świeżych stanach (niedoszacowane)",
		`poz. ${"sesje".padStart(7)} ${"wydano".padStart(8)} ${"kontuz.".padStart(7)} ${"med. A".padStart(8)} ${"med. B".padStart(8)} ${"ovr A".padStart(6)} ${"ovr B".padStart(6)} ${"std A".padStart(6)} ${"std B".padStart(6)} ${"wynik".padStart(6)}`,
		...tierRows,
		"(sesje, wydano i kontuzje: na trenera AI i sezon; mediana punktów trenerów i overall po ostatnim sezonie; std = rozrzut punktów ligi, wszystkie sezony)",
		`sez. ${"sesje".padStart(7)} ${"med B/A: poz. 1".padStart(6)} ${"2".padStart(6)} ${"3".padStart(6)} ${"4".padStart(6)}`,
		...seasonRows,
		`sesje AI na trenera i sezon (poziomy 1–4): ${f(aiPerCoach, 2)}, dopuszczalne ${f(AI_SESSIONS_RANGE.min, 2)}–${f(AI_SESSIONS_RANGE.max, 2)} → ${verdict(aiOk)}`,
		`natychmiastowe spadki beniaminków (poziomy razem): A ${f(immediateA)}%, B ${f(immediateB)}%, dopuszczalne ±${IMMEDIATE_RELEGATION_MARGIN_PP} pp → ${verdict(immOk)}`,
		`najniższe saldo po opłaceniu sesji: ${f(Number.isFinite(minBalance) ? minBalance : null, 2)} → ${verdict(balanceOk)}`,
		`informacyjnie: klub trenujący na każdym kroku, na który go stać, do limitu ${p.maxSessionsPerSeason} sesji na sezon (środek ligi wg siły), B względem tego samego klubu w A; zmiana oceny = średnia ataku i obrony najlepszej jedenastki, zmiana trenera = coachRatingOffset z punktów`,
		`poz. ${"sezon".padStart(8)} ${"sesje".padStart(7)} ${"wydano".padStart(7)} ${"pkt A".padStart(8)} ${"pkt B".padStart(8)} ${"Δ ovr".padStart(8)} ${"Δ ocena".padStart(8)} ${"Δ trener".padStart(8)} ${"razem".padStart(8)}`,
		...trackedRows,
		`po sezonie 1 (średnia poziomów 1–4): ocena + trener ${signed(firstPays)}, overall ${signed(firstOverall)}`,
		`po sezonie ${seasons} (średnia poziomów 1–4): ocena + trener ${signed(trackedPays)} (> 0 → ${verdict(paysOk)}), overall ${signed(trackedOverall)} (≤ +${TRACKED_OVERALL_MARGIN} → ${verdict(runawayOk)})`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return {
		lines,
		exitCode: failed.length === 0 ? 0 : 1,
		failed,
		tiers: tierSummaries,
		tracked: trackedSummaries,
		aiSessions: aiPerCoach,
		minBalanceAfterPay: minBalance,
		immediate: { a: immediateA, b: immediateB, ok: immOk },
		trackedPays,
		trackedOverall,
	};
}

/**
 * Everything in one process: `runs` runs of A and B (run r uses runSeedOf(seed, r) in both), then
 * summarizeTrainingReport. The CLI runs the same simulateTrainingRun calls in parallel processes.
 */
export function buildTrainingReport(
	input: DevelopmentReportInput,
	opts: TrainingReportOptions = {},
): TrainingReport {
	const seasons = opts.seasons ?? 10;
	const runs = opts.runs ?? 5;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const t0 = now();
	const common = {
		seasons,
		firstYear: opts.firstYear ?? DEFAULT_FIRST_YEAR,
		...(opts.engine ? { engine: opts.engine } : {}),
	};
	const runsA: TrainingRun[] = [];
	const runsB: TrainingRun[] = [];
	for (let r = 1; r <= runs; r++) {
		const runSeed = runSeedOf(seed, r);
		runsA.push(
			simulateTrainingRun(input, { ...common, runSeed, variant: "A" }),
		);
		runsB.push(
			simulateTrainingRun(input, { ...common, runSeed, variant: "B" }),
		);
	}
	return summarizeTrainingReport(runsA, runsB, {
		seasons,
		runs,
		seed,
		ms: now() - t0,
	});
}
