// Transfers between clubs (FR-032, issues #62, #68): the price of a player in coach points, the
// seller's income, the squad bounds after a move, the players who ask to leave, the AI coaches' buying
// in a window and the user's market in it (marketFor, buyersFor, leaveRequests).
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes, Position } from "./attributes";
import { bonusStake } from "./board-goal";
import type { CoachWindow } from "./coach-market";
import { deriveSeed } from "./live-match";
import { DEVELOPMENT_MODEL } from "./player-development";
import { createRng, type Rng } from "./rng";
import { bestElevenFor, DEFAULT_TACTIC, type FormationId } from "./tactics";

/** Sub-stream key for `deriveSeed(gameId, STREAM_TRANSFERS, seasonNo, window 1|2)`. */
export const STREAM_TRANSFERS = 22;
/** Sub-stream key of the requests to leave (requestSeeds). */
export const STREAM_TRANSFER_REQUEST = 26;

/**
 * Parameters of the transfer market. Prices are in stakes (B x w of a match of the tier). The rules
 * and limits follow FR-032; its price factor 0.5 was tuned to 0.3 with `npm run transfers:report`,
 * as were the AI fields. Rerun the report after any change here.
 * Measured 2026-12-24 in the world with generations and before the requests to leave (10 seasons,
 * 15 runs, default squad source, seeds 1-3 and 5-7), all PASS:
 * - AI coaches: 0.39-0.41 transfers per coach and season (gate 0.35-0.65), about the same in every
 *   season, also after 20 (generations:report); some 20 in the summer and 17 in the winter in tiers
 *   1-4.
 * - Median coach points of B after season 10 in tier 1: 50.5% of A on average, 47.2 to 56.2 by seed
 *   (gate >= 45%); tiers 2-4 54-77%.
 * - Immediate relegations of promoted clubs rise by 5.1 pp on average (3.7 to 7.2 by seed, gate
 *   +-10).
 * - aiChance (seeds 1-4): 0.33 / 0.09 and 0.30 / 0.16 gave the same median within the noise (52.9
 *   and 51.6%), but only 6 and 11 transfers a winter; the owner chose equal windows (2026-12-24).
 * Measured 2026-12-24 with the requests to leave (seeds 1-3), all PASS: 0.39-0.40 transfers per AI
 * coach and season; median coach points of tier 1 45.4-50.0% of A (gate >= 45%: little room left);
 * immediate relegations +3.4 to +4.6 pp. The club that trades actively (--trader) and keeps the
 * reserve gains 0.6-1.0 overall over its squad (gate <= +5) and 4.7-5.5 in its best eleven, which no
 * gate limits; spending down to zero it gained 3.3-3.6 and 11.0-11.1.
 * Measured 2026-12-29 with one market for England and Spain (seeds 1-3, none used for tuning), all
 * PASS: 0.39 transfers per AI coach and season; median coach points of tier 1 45.9-48.9% of A (gate
 * >= 45%); immediate relegations +2.6 to +3.2 pp. 45-46% of the transfers cross the border: a season
 * England buys 34 players from Spain and Spain 40 from England. The active traders (--trader, one
 * per country and tier) gain 1.1-1.5 overall over the squad and 5.2-5.9 in the best eleven. The
 * measurements above and below are of England alone (--countries England).
 * Measured before the generations (then 54-65% of A in tier 1): with pricePerPoint 0.5 the median of
 * tier 1 was 42-45% of A (seed 1, 5 runs); with sellerValuePerPoint 0.9 (= the buyer's) there were
 * only 0.23 transfers, whatever aiChance was.
 *
 * Meaning of the fields:
 * - pricePerPoint: stakes per overall point above the floor, before the age factor.
 * - potentialShare: share of a prospect's missing overall that counts in the market (marketOverall).
 * - minPrice: lowest price, in stakes.
 * - sellerShare: share of the value the seller gets; the rest disappears.
 * - floorPercentile: percentile of the overall of the best elevens of a tier that is its floor.
 * - limits: purchases per club and window, and separately sales.
 * - reserveStakes: a coach keeps this many stakes of his tier after a purchase, the user as the AI
 *   coaches (owner decision 2026-12-24); keeping a player who asks to leave needs no reserve.
 * - valuePerPoint: stakes one overall point of a starter is worth to an AI coach who buys.
 * - sellerValuePerPoint: stakes an AI coach wants for one overall point his eleven loses; near what
 *   the market pays (sellerShare x pricePerPoint), or hardly any starter is ever for sale.
 * - aiMinGain: lowest gain over the weakest starter of the position an AI coach buys for.
 * - aiMaxAge: oldest player an AI coach buys.
 * - aiShortlist: the purchase is drawn among this many best candidates.
 * - aiChance: chance of an AI coach to look for a purchase (again after each one).
 * - squad: size and per-position bounds after a move.
 * - requests: a player with more than minSeasons at his club (seasonsAtClub) asks to leave with
 *   this chance per window; keepShare is the range of the share of his market value the user pays
 *   to keep him (owner decisions 2026-12-24).
 */
export const TRANSFERS = {
	pricePerPoint: 0.3,
	potentialShare: 0.5,
	minPrice: 0.5,
	sellerShare: 0.95,
	floorPercentile: 0.1,
	limits: { summer: 3, winter: 1 },
	reserveStakes: 3,
	valuePerPoint: 0.9,
	sellerValuePerPoint: 0.35,
	aiMinGain: 1,
	aiMaxAge: 31,
	aiShortlist: 5,
	aiChance: { summer: 0.25, winter: 0.25 },
	squad: {
		min: 20,
		max: 60,
		positions: {
			Goalkeeper: 2,
			Defender: 6,
			Midfielder: 6,
			Attacker: 3,
		} satisfies Record<Position, number>,
	},
	requests: { minSeasons: 3, chance: 0.1, keepShare: { min: 0.15, max: 0.4 } },
};

/** Floor (overall) by tier; see leagueFloors. */
export type TierFloors = Readonly<Record<number, number>>;

export type TransferClub = {
	clubId: number;
	coachId: number;
	tier: number;
	/** Balance of the coach in points. */
	points: number;
	/** Formation of his best eleven. */
	formation: FormationId;
};

/** What has already happened in a window in progress. */
export type WindowProgress = {
	/** Purchases and sales by club id, as far as they count towards the limits; missing = 0. */
	bought: ReadonlyMap<number, number>;
	sold: ReadonlyMap<number, number>;
	/** Players who have moved in the window: they do not move again. */
	movedIds: ReadonlySet<number>;
};

const NOBODY: ReadonlySet<number> = new Set();

/**
 * The progress of a window after `moves`; `exemptIds` are the players the user sold on request:
 * those sales do not count towards his limit.
 */
export function progressOf(
	moves: Iterable<
		Pick<PlannedTransfer, "playerId" | "fromClubId" | "toClubId">
	>,
	exemptIds: ReadonlySet<number> = NOBODY,
): WindowProgress {
	const bought = new Map<number, number>();
	const sold = new Map<number, number>();
	const movedIds = new Set<number>();
	for (const { playerId, fromClubId, toClubId } of moves) {
		movedIds.add(playerId);
		bought.set(toClubId, (bought.get(toClubId) ?? 0) + 1);
		if (!exemptIds.has(playerId)) {
			sold.set(fromClubId, (sold.get(fromClubId) ?? 0) + 1);
		}
	}
	return { bought, sold, movedIds };
}

export type TransferInput = {
	window: CoachWindow;
	/** Clubs of AI coaches only, never the user's: he is an argument of his own (marketFor). */
	clubs: readonly TransferClub[];
	/** Squad by club id, the user's included; an array is never changed in place (see lineupOf). */
	squads: ReadonlyMap<number, readonly PlayerAttributes[]>;
	/** Age by player id (full years, see ageAt); a missing entry is an unknown age. */
	ages: ReadonlyMap<number, number | null>;
	injuredIds: ReadonlySet<number>;
	floors: TierFloors;
	/** Players who ask to leave (wantsAwayOf); missing = nobody. */
	wantsAway?: ReadonlySet<number>;
	/** Missing = the window opens now. */
	progress?: WindowProgress;
};

export type PlannedTransfer = {
	playerId: number;
	fromClubId: number;
	toClubId: number;
	sellerCoachId: number;
	buyerCoachId: number;
	/** Points the buyer pays. */
	price: number;
	/** Points the seller gets. */
	income: number;
	overall: number;
	/** Potential the price follows from (null: not known). */
	potential: number | null;
	age: number | null;
	buyerTier: number;
	sellerTier: number;
	/** Floors of the two clubs' own tiers in this window. */
	buyerFloor: number;
	sellerFloor: number;
	/** Set when the player's request made the move: his club could not refuse. */
	onRequest?: true;
};

/** Price multiplier of an age; unknown age is DEVELOPMENT_MODEL.unknownAge. */
export function ageFactor(age: number | null): number {
	const a = age ?? DEVELOPMENT_MODEL.unknownAge;
	if (a <= 23) return 1.2;
	if (a <= 29) return 1;
	if (a <= 31) return 0.75;
	if (a <= 33) return 0.5;
	return 0.3;
}

/**
 * Overall the market sees: a prospect (known age up to 23) with a known potential counts with
 * potentialShare of what he still misses to it, everybody else with his overall.
 */
export function marketOverall(player: {
	overall: number;
	potential?: number | null;
	age: number | null;
}): number {
	const { overall, potential, age } = player;
	if (potential == null || age === null) return overall;
	if (age > DEVELOPMENT_MODEL.youngMaxAge) return overall;
	return overall + TRANSFERS.potentialShare * Math.max(0, potential - overall);
}

/**
 * Floor of every tier: the floorPercentile of the overall of all players in the best elevens of the
 * tier's clubs (ascending, index floor(share x n)). All leagues of a tier, of every
 * country, are one tier. A club
 * without a formation plays the default one; a tier without players gets no floor.
 */
export function leagueFloors(
	squadsByTier: ReadonlyMap<
		number,
		ReadonlyMap<number, readonly PlayerAttributes[]>
	>,
	formations: ReadonlyMap<number, FormationId>,
): TierFloors {
	const floors: Record<number, number> = {};
	for (const [tier, clubs] of squadsByTier) {
		const overalls: number[] = [];
		for (const [clubId, squad] of clubs) {
			const formation = formations.get(clubId) ?? DEFAULT_TACTIC.formation;
			for (const { player } of bestElevenFor([...squad], formation)) {
				if (player) overalls.push(player.overall);
			}
		}
		overalls.sort((a, b) => a - b);
		const floor =
			overalls[Math.floor(overalls.length * TRANSFERS.floorPercentile)];
		if (floor !== undefined) floors[tier] = floor;
	}
	return floors;
}

function floorOf(floors: TierFloors, tier: number): number {
	const floor = floors[tier];
	if (floor === undefined) {
		throw new Error(`transfers: no floor for tier ${tier}`);
	}
	return floor;
}

/** Value of a player in a league of `tier`, in points; `overall` is his marketOverall. */
function valueIn(
	tier: number,
	overall: number,
	age: number | null,
	floors: TierFloors,
): number {
	const stakes = Math.max(
		TRANSFERS.minPrice,
		TRANSFERS.pricePerPoint *
			(overall - floorOf(floors, tier)) *
			ageFactor(age),
	);
	return stakes * bonusStake(tier);
}

/** Value of a player in the league of his own club, in points: the base of the cost to keep him. */
export function marketValue(
	player: { overall: number; potential?: number | null; age: number | null },
	tier: number,
	floors: TierFloors,
): number {
	return valueIn(tier, marketOverall(player), player.age, floors);
}

export type PriceInput = {
	overall: number;
	/** Potential of a prospect; missing or null: the overall alone counts. */
	potential?: number | null;
	age: number | null;
	buyerTier: number;
	sellerTier: number;
	floors: TierFloors;
};

/** What the buyer pays, in points: the value in the higher of the two leagues. */
export function transferPrice(input: PriceInput): number {
	return valueIn(
		Math.min(input.buyerTier, input.sellerTier),
		marketOverall(input),
		input.age,
		input.floors,
	);
}

/**
 * What the seller gets, in points: 0 for a player whose marketOverall is at or below the floor of
 * the seller's league, else sellerShare of the value in it, capped by the price the buyer pays (just above the higher
 * floor the minimum price is below the value in the lower league; points are never created).
 */
export function transferIncome(input: PriceInput): number {
	const { age, sellerTier, floors } = input;
	const overall = marketOverall(input);
	if (overall <= floorOf(floors, sellerTier)) return 0;
	return (
		TRANSFERS.sellerShare *
		Math.min(valueIn(sellerTier, overall, age, floors), transferPrice(input))
	);
}

/** Bounds of the squad a player leaves, given its size and its players of his position. */
function boundsAllowLeave(
	size: number,
	ofPosition: number,
	position: Position,
): boolean {
	const { min, positions } = TRANSFERS.squad;
	return size - 1 >= min && ofPosition - 1 >= positions[position];
}

/** Whether the squad stays within the bounds without the player. */
export function canLeave(
	squad: readonly { position: Position }[],
	player: { position: Position },
): boolean {
	const ofPosition = squad.filter((p) => p.position === player.position).length;
	return boundsAllowLeave(squad.length, ofPosition, player.position);
}

/** Whether the squad has room for one more player. */
export function canJoin(squad: readonly unknown[]): boolean {
	return squad.length + 1 <= TRANSFERS.squad.max;
}

// --- requests to leave ----------------------------------------------------------------------------

/** A window of a season. */
export type WindowTime = { seasonNo: number; window: CoachWindow };

/** Since when a player without a ledger row is at his club: the summer of season 1. */
export const CAREER_START: WindowTime = { seasonNo: 1, window: "summer" };

/** Seasons as a number: the winter window is half a season after the summer one. */
const timeOf = ({ seasonNo, window }: WindowTime) =>
	seasonNo + (window === "winter" ? 0.5 : 0);

/** Seasons between the window a player came in and `now`, the winter as a half. */
export const seasonsAtClub = (arrival: WindowTime, now: WindowTime): number =>
	timeOf(now) - timeOf(arrival);

/**
 * Since when each player is at his club: the latest of his ledger rows, i.e. the transfers and, as
 * the summer of their season, the academy players who joined. A player without a row is missing: he
 * is there since CAREER_START. The order of the rows does not matter.
 */
export function arrivalsOf(
	rows: Iterable<{ playerId: number } & WindowTime>,
): Map<number, WindowTime> {
	const arrivals = new Map<number, WindowTime>();
	for (const { playerId, seasonNo, window } of rows) {
		const known = arrivals.get(playerId);
		const row = { seasonNo, window };
		if (!known || timeOf(row) > timeOf(known)) arrivals.set(playerId, row);
	}
	return arrivals;
}

/** Seed of a player's draws in a window (wantsToLeave and keepShare), by player id. */
export type RequestSeeds = (playerId: number) => number;

/**
 * The seeds of a window: one stream per season, window and player. `keyOf` replaces the player id
 * where ids differ between equal worlds (the server's seed keys).
 */
export const requestSeeds =
	(
		seed: number,
		now: WindowTime,
		keyOf: (playerId: number) => number = (playerId) => playerId,
	): RequestSeeds =>
	(playerId) =>
		deriveSeed(
			seed,
			STREAM_TRANSFER_REQUEST,
			now.seasonNo,
			now.window === "summer" ? 1 : 2,
			keyOf(playerId),
		);

/** Whether a player asks to leave in this window: the first draw of his seed. */
export function wantsToLeave(
	player: { seasons: number; injured: boolean },
	seed: number,
): boolean {
	const { minSeasons, chance } = TRANSFERS.requests;
	if (player.injured || player.seasons <= minSeasons) return false;
	return createRng(seed)() < chance;
}

/** Share of his market value it costs to keep a player: the second draw of the same seed. */
export function keepShare(seed: number): number {
	const { min, max } = TRANSFERS.requests.keepShare;
	const rng = createRng(seed);
	rng();
	return min + rng() * (max - min);
}

/** The players of `squads` who ask to leave in the window `now`; `arrivals` as of arrivalsOf. */
export function wantsAwayOf(input: {
	now: WindowTime;
	squads: ReadonlyMap<number, readonly PlayerAttributes[]>;
	arrivals: ReadonlyMap<number, WindowTime>;
	injuredIds: ReadonlySet<number>;
	seedOf: RequestSeeds;
}): Set<number> {
	const out = new Set<number>();
	for (const squad of input.squads.values()) {
		for (const { playerId } of squad) {
			const seasons = seasonsAtClub(
				input.arrivals.get(playerId) ?? CAREER_START,
				input.now,
			);
			const injured = input.injuredIds.has(playerId);
			if (wantsToLeave({ seasons, injured }, input.seedOf(playerId))) {
				out.add(playerId);
			}
		}
	}
	return out;
}

// --- one buyer, one seller, one player ------------------------------------------------------------

/** What the market reads of a squad. */
type Lineup = {
	/** Ids of the best eleven. */
	starters: Set<number>;
	/** Mean overall of the best eleven; an empty slot counts 0. */
	overall: number;
	/** Lowest overall of a starter of the position. */
	weakestStarter: Partial<Record<Position, number>>;
	/** Highest overall of a player of the position outside the eleven. */
	bestReserve: Partial<Record<Position, number>>;
	positionCount: Record<Position, number>;
};

function buildLineup(
	squad: readonly PlayerAttributes[],
	formation: FormationId,
): Lineup {
	const starters = new Set<number>();
	const eleven = bestElevenFor([...squad], formation);
	let total = 0;
	for (const { player } of eleven) {
		if (!player) continue;
		starters.add(player.playerId);
		total += player.overall;
	}
	const lineup: Lineup = {
		starters,
		overall: total / eleven.length,
		weakestStarter: {},
		bestReserve: {},
		positionCount: {
			Goalkeeper: 0,
			Defender: 0,
			Midfielder: 0,
			Attacker: 0,
		},
	};
	for (const p of squad) {
		lineup.positionCount[p.position]++;
		if (starters.has(p.playerId)) {
			const weakest = lineup.weakestStarter[p.position];
			if (weakest === undefined || p.overall < weakest) {
				lineup.weakestStarter[p.position] = p.overall;
			}
		} else {
			const best = lineup.bestReserve[p.position];
			if (best === undefined || p.overall > best) {
				lineup.bestReserve[p.position] = p.overall;
			}
		}
	}
	return lineup;
}

const lineups = new WeakMap<
	readonly PlayerAttributes[],
	{ formation: FormationId; lineup: Lineup }
>();

/** The lineup of a squad, kept per squad array: a change of a squad must make a new array. */
function lineupOf({ squad, formation }: ClubSquad): Lineup {
	const known = lineups.get(squad);
	if (known?.formation === formation) return known.lineup;
	const lineup = buildLineup(squad, formation);
	lineups.set(squad, { formation, lineup });
	return lineup;
}

export type ClubSquad = {
	tier: number;
	/** Formation of its best eleven. */
	formation: FormationId;
	squad: readonly PlayerAttributes[];
};

/** Lowest overall of a starter per position in the best eleven: what a purchase is measured by. */
export const weakestStarters = (
	club: ClubSquad,
): Readonly<Partial<Record<Position, number>>> => lineupOf(club).weakestStarter;

/** Whether the player is in the best eleven of the club he plays for. */
export const isStarter = (club: ClubSquad, playerId: number): boolean =>
	lineupOf(club).starters.has(playerId);

/**
 * Whether a player of `seller` who asks to leave wants to go to `buyer`: a club of a higher league,
 * of the same league (tier) with a stronger best eleven, or, when he is not in the best eleven of
 * his own club, one where he would be in it.
 */
export function attracts(
	buyer: ClubSquad,
	seller: ClubSquad,
	player: PlayerAttributes,
): boolean {
	if (buyer.tier < seller.tier) return true;
	if (
		buyer.tier === seller.tier &&
		lineupOf(buyer).overall > lineupOf(seller).overall
	) {
		return true;
	}
	if (isStarter(seller, player.playerId)) return false;
	return bestElevenFor([...buyer.squad, player], buyer.formation).some(
		(slot) => slot.player === player,
	);
}

/** What a gain over the weakest starter is worth to a coach of `tier`, minus the price; points. */
export const purchaseSurplus = (
	gain: number,
	tier: number,
	price: number,
): number => gain * TRANSFERS.valuePerPoint * bonusStake(tier) - price;

type Side = TransferClub & {
	squad: readonly PlayerAttributes[];
	bought: number;
	sold: number;
};

const sideOf = (club: TransferClub, input: TransferInput): Side => ({
	...club,
	squad: input.squads.get(club.clubId) ?? [],
	bought: input.progress?.bought.get(club.clubId) ?? 0,
	sold: input.progress?.sold.get(club.clubId) ?? 0,
});

type Terms = PriceInput & { price: number };

const termsOf = (
	player: PlayerAttributes,
	buyer: TransferClub,
	seller: TransferClub,
	input: TransferInput,
): Terms => {
	const terms: Terms = {
		overall: player.overall,
		potential: player.potential ?? null,
		age: input.ages.get(player.playerId) ?? null,
		buyerTier: buyer.tier,
		sellerTier: seller.tier,
		floors: input.floors,
		price: 0,
	};
	terms.price = transferPrice(terms);
	return terms;
};

/** Points a coach keeps after a purchase. */
export const purchaseReserve = (tier: number): number =>
	TRANSFERS.reserveStakes * bonusStake(tier);

/** Points a coach can pay for a player: his balance above the reserve, never below zero. */
export const spendableOf = (club: Pick<TransferClub, "points" | "tier">) =>
	Math.max(0, club.points - purchaseReserve(club.tier));

/** What a buyer knows before he looks at the players. */
const buyerView = (buyer: Side) => ({
	weakest: lineupOf(buyer).weakestStarter,
	spendable: spendableOf(buyer),
});

/**
 * An AI buyer's look at one player, apart from the buyer's limit and squad size: the terms and the
 * surplus (gain over his weakest starter of the position in points, minus the price), or null when
 * he does not want or cannot afford the player.
 */
function judgePurchase(
	buyer: Side,
	view: ReturnType<typeof buyerView>,
	seller: Side,
	player: PlayerAttributes,
	moved: ReadonlySet<number>,
	input: TransferInput,
): (Terms & { surplus: number }) | null {
	const weakest = view.weakest[player.position];
	if (weakest === undefined) return null;
	const { playerId, overall, potential = null } = player;
	const age = input.ages.get(playerId) ?? null;
	// The buyer counts a prospect's potential, the seller's eleven loses the real overall.
	const gain = marketOverall({ overall, potential, age }) - weakest;
	if (gain < TRANSFERS.aiMinGain) return null;
	if (moved.has(playerId) || input.injuredIds.has(playerId)) return null;
	if (age !== null && age > TRANSFERS.aiMaxAge) return null;
	const terms = termsOf(player, buyer, seller, input);
	if (terms.price > view.spendable) return null;
	const surplus = purchaseSurplus(gain, buyer.tier, terms.price);
	return surplus > 0 ? { ...terms, surplus } : null;
}

const canSell = (seller: Side, position: Position): boolean =>
	boundsAllowLeave(
		seller.squad.length,
		lineupOf(seller).positionCount[position],
		position,
	);

/**
 * An AI seller's answer, apart from his limit: the income, or null when he refuses. He refuses a
 * player without an income and one whose income does not cover what his eleven loses, unless the
 * player asks to leave and the buyer attracts him (`onRequest`); the squad bounds hold always.
 */
function judgeSale(
	seller: Side,
	buyer: Side,
	player: PlayerAttributes,
	terms: Terms,
	input: TransferInput,
): { income: number; onRequest: boolean } | null {
	const { playerId, overall, position } = player;
	const asks = input.wantsAway?.has(playerId) === true;
	const income = transferIncome(terms);
	if (income <= 0 && !asks) return null;
	if (!canSell(seller, position)) return null;
	const from = lineupOf(seller);
	// What the seller's eleven loses: nothing for a player outside it.
	const drop = from.starters.has(playerId)
		? Math.max(0, overall - (from.bestReserve[position] ?? 0))
		: 0;
	const wanted = drop * TRANSFERS.sellerValuePerPoint * bonusStake(seller.tier);
	if (income > 0 && income >= wanted) return { income, onRequest: false };
	return asks && attracts(buyer, seller, player)
		? { income, onRequest: true }
		: null;
}

const moveOf = (
	seller: Side,
	buyer: Side,
	player: PlayerAttributes,
	terms: Terms,
	sale: { income: number; onRequest: boolean },
): PlannedTransfer => ({
	playerId: player.playerId,
	fromClubId: seller.clubId,
	toClubId: buyer.clubId,
	sellerCoachId: seller.coachId,
	buyerCoachId: buyer.coachId,
	price: terms.price,
	income: sale.income,
	overall: player.overall,
	potential: player.potential ?? null,
	age: terms.age,
	buyerTier: buyer.tier,
	sellerTier: seller.tier,
	buyerFloor: floorOf(terms.floors, buyer.tier),
	sellerFloor: floorOf(terms.floors, seller.tier),
	...(sale.onRequest ? { onRequest: true as const } : {}),
});

// --- the AI window --------------------------------------------------------------------------------

type Candidate = {
	seller: Side;
	player: PlayerAttributes;
	terms: Terms & { surplus: number };
	sale: { income: number; onRequest: boolean };
};

const better = (a: Candidate, b: Candidate) =>
	a.terms.surplus > b.terms.surplus ||
	(a.terms.surplus === b.terms.surplus &&
		a.player.playerId < b.player.playerId);

/** The buyer's best aiShortlist purchases, by surplus. */
function shortlist(
	buyer: Side,
	sides: readonly Side[],
	moved: ReadonlySet<number>,
	input: TransferInput,
): Candidate[] {
	if (!canJoin(buyer.squad)) return [];
	const view = buyerView(buyer);
	const best: Candidate[] = [];
	for (const seller of sides) {
		if (seller === buyer || seller.sold >= TRANSFERS.limits[input.window]) {
			continue;
		}
		for (const player of seller.squad) {
			const terms = judgePurchase(buyer, view, seller, player, moved, input);
			if (!terms) continue;
			// Cannot enter the full shortlist: skip the look at the seller's eleven.
			const last = best[TRANSFERS.aiShortlist - 1];
			if (last && terms.surplus < last.terms.surplus) continue;
			const sale = judgeSale(seller, buyer, player, terms, input);
			if (!sale) continue;
			const candidate = { seller, player, terms, sale };
			const at = best.findIndex((c) => better(candidate, c));
			best.splice(at < 0 ? best.length : at, 0, candidate);
			if (best.length > TRANSFERS.aiShortlist) best.pop();
		}
	}
	return best;
}

/**
 * The transfers of the AI clubs in a window, in the order they happen. Buyers come in a random
 * order; each rolls aiChance for a purchase and again after each successful one, up to the limit.
 * A purchase is drawn uniformly among the aiShortlist candidates of the highest surplus (gain over
 * the weakest starter of the position in points, minus the price; ties by player id) that the buyer
 * can afford with the reserve and the seller is willing to sell (his income covers the drop of his
 * eleven) or cannot refuse (the player asks to leave and the buyer attracts him). Balances, squads and counters change at once; a player moves once a window. The result
 * does not depend on the order of the input, which is left unchanged.
 */
export function planTransferWindow(
	input: TransferInput,
	rng: Rng,
): PlannedTransfer[] {
	const sides: Side[] = [...input.clubs]
		.sort((a, b) => a.clubId - b.clubId)
		.map((club) => {
			const side = sideOf(club, input);
			const squad = [...side.squad].sort((a, b) => a.playerId - b.playerId);
			return { ...side, squad };
		});
	const buyers = [...sides];
	for (let i = buyers.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[buyers[i], buyers[j]] = [buyers[j] as Side, buyers[i] as Side];
	}

	const moved = new Set(input.progress?.movedIds);
	const out: PlannedTransfer[] = [];
	for (const buyer of buyers) {
		while (
			buyer.bought < TRANSFERS.limits[input.window] &&
			rng() < TRANSFERS.aiChance[input.window]
		) {
			const candidates = shortlist(buyer, sides, moved, input);
			if (candidates.length === 0) break;
			const picked = candidates[Math.floor(rng() * candidates.length)];
			if (!picked) break;
			const { seller, player, terms, sale } = picked;
			out.push(moveOf(seller, buyer, player, terms, sale));
			moved.add(player.playerId);
			seller.squad = seller.squad.filter((p) => p !== player);
			buyer.squad = [...buyer.squad, { ...player, clubId: buyer.clubId }];
			buyer.points -= terms.price;
			seller.points += sale.income;
			buyer.bought++;
			seller.sold++;
		}
	}
	return out;
}

// --- the user's market ----------------------------------------------------------------------------
// The user's trades by the rules of the AI clubs, on the state after the AI window: `input` holds the
// AI clubs with their balances and the progress of the window, the user's club comes separately (its
// squad is in input.squads). Whatever these functions return can happen now, limits and squad bounds
// of both sides included; only the user's balance against a price is left to the caller.

const userSide = (input: TransferInput, user: TransferClub): Side => {
	if (input.clubs.some((c) => c.clubId === user.clubId)) {
		throw new Error(`transfers: the user's club ${user.clubId} is an AI club`);
	}
	return sideOf(user, input);
};

export type MarketOffer = PlannedTransfer & {
	/** The player asks to leave his club. */
	wantsAway: boolean;
};

/**
 * The players the AI clubs would sell to the user, by player id: the sellers' conditions of the AI
 * window, no condition on the player's worth to the user. Empty when the user may not buy any more.
 */
export function marketFor(
	input: TransferInput,
	user: TransferClub,
): MarketOffer[] {
	const buyer = userSide(input, user);
	const limit = TRANSFERS.limits[input.window];
	if (buyer.bought >= limit || !canJoin(buyer.squad)) return [];
	const moved = input.progress?.movedIds ?? NOBODY;
	const out: MarketOffer[] = [];
	for (const club of input.clubs) {
		const seller = sideOf(club, input);
		if (seller.sold >= limit) continue;
		for (const player of seller.squad) {
			const { playerId } = player;
			if (moved.has(playerId) || input.injuredIds.has(playerId)) continue;
			const terms = termsOf(player, buyer, seller, input);
			const sale = judgeSale(seller, buyer, player, terms, input);
			if (!sale) continue;
			out.push({
				...moveOf(seller, buyer, player, terms, sale),
				wantsAway: input.wantsAway?.has(playerId) === true,
			});
		}
	}
	return out.sort((a, b) => a.playerId - b.playerId);
}

/**
 * The AI clubs that would buy a player of the user, by income (ties by club id): the buyers'
 * conditions of the AI window without the chance roll. An income of 0 is the user's to refuse.
 * With `onRequest` (the player asks to leave) only the clubs that attract him, and the user's sales
 * limit does not hold; such a sale does not count towards it either.
 */
export function buyersFor(
	input: TransferInput,
	user: TransferClub,
	playerId: number,
	opts: { onRequest: boolean },
): PlannedTransfer[] {
	const seller = userSide(input, user);
	const player = seller.squad.find((p) => p.playerId === playerId);
	if (!player || !canSell(seller, player.position)) return [];
	const limit = TRANSFERS.limits[input.window];
	if (!opts.onRequest && seller.sold >= limit) return [];
	const moved = input.progress?.movedIds ?? NOBODY;
	const out: PlannedTransfer[] = [];
	for (const club of input.clubs) {
		const buyer = sideOf(club, input);
		if (buyer.bought >= limit || !canJoin(buyer.squad)) continue;
		const view = buyerView(buyer);
		const terms = judgePurchase(buyer, view, seller, player, moved, input);
		if (!terms) continue;
		if (opts.onRequest && !attracts(buyer, seller, player)) continue;
		const sale = {
			income: transferIncome(terms),
			onRequest: opts.onRequest,
		};
		out.push(moveOf(seller, buyer, player, terms, sale));
	}
	return out.sort((a, b) => b.income - a.income || a.toClubId - b.toClubId);
}

export type LeaveRequest = {
	playerId: number;
	/** marketValue in the user's league. */
	marketValue: number;
	/** Share of it to pay to keep the player, see keepShare. */
	share: number;
	/** Points to pay: share x marketValue. */
	cost: number;
};

/**
 * The requests the user has to settle, in settling order (highest market value first, ties by
 * player id): his players in `input.wantsAway` with at least one buyer now (buyersFor on request).
 */
export function leaveRequests(
	input: TransferInput,
	user: TransferClub,
	seedOf: RequestSeeds,
): LeaveRequest[] {
	const out: LeaveRequest[] = [];
	for (const player of userSide(input, user).squad) {
		const { playerId } = player;
		if (!input.wantsAway?.has(playerId)) continue;
		if (buyersFor(input, user, playerId, { onRequest: true }).length === 0) {
			continue;
		}
		const age = input.ages.get(playerId) ?? null;
		const value = marketValue({ ...player, age }, user.tier, input.floors);
		const share = keepShare(seedOf(playerId));
		out.push({ playerId, marketValue: value, share, cost: share * value });
	}
	return out.sort(
		(a, b) => b.marketValue - a.marketValue || a.playerId - b.playerId,
	);
}
