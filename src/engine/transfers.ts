// Transfers between clubs (FR-032, issues #62, #68): the price of a player in coach points, the
// seller's income, the squad bounds after a move and the AI coaches' buying in a window.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes, Position } from "./attributes";
import { bonusStake } from "./board-goal";
import type { CoachWindow } from "./coach-market";
import { DEVELOPMENT_MODEL } from "./player-development";
import type { Rng } from "./rng";
import { bestElevenFor, DEFAULT_TACTIC, type FormationId } from "./tactics";

/** Sub-stream key for `deriveSeed(gameId, STREAM_TRANSFERS, seasonNo, window 1|2)`. */
export const STREAM_TRANSFERS = 22;

/**
 * Parameters of the transfer market. Prices are in stakes (B x w of a match of the tier). The rules
 * and limits follow FR-032; its price factor 0.5 was tuned to 0.3 with `npm run transfers:report`,
 * as were the AI fields. Rerun the report after any change here.
 * Measured 2026-12-24 in the world with generations (generations.ts; 10 seasons, 15 runs, default
 * squad source, seeds 1-3 and 5-7), all PASS:
 * - AI coaches: 0.39-0.41 transfers per coach and season (gate 0.35-0.65), about the same in every
 *   season, also after 20 (generations:report); some 20 in the summer and 17 in the winter in tiers
 *   1-4.
 * - Median coach points of B after season 10 in tier 1: 50.5% of A on average, 47.2 to 56.2 by seed
 *   (gate >= 45%); tiers 2-4 54-77%.
 * - Immediate relegations of promoted clubs rise by 5.1 pp on average (3.7 to 7.2 by seed, gate
 *   +-10).
 * - aiChance (seeds 1-4): 0.33 / 0.09 and 0.30 / 0.16 gave the same median within the noise (52.9
 *   and 51.6%), but only 6 and 11 transfers a winter; the owner chose equal windows (2026-12-24).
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
 * - aiReserveStakes: an AI coach keeps this many stakes after paying.
 * - valuePerPoint: stakes one overall point of a starter is worth to an AI coach who buys.
 * - sellerValuePerPoint: stakes an AI coach wants for one overall point his eleven loses; near what
 *   the market pays (sellerShare x pricePerPoint), or hardly any starter is ever for sale.
 * - aiMinGain: lowest gain over the weakest starter of the position an AI coach buys for.
 * - aiMaxAge: oldest player an AI coach buys.
 * - aiShortlist: the purchase is drawn among this many best candidates.
 * - aiChance: chance of an AI coach to look for a purchase (again after each one).
 * - squad: size and per-position bounds after a move.
 */
export const TRANSFERS = {
	pricePerPoint: 0.3,
	potentialShare: 0.5,
	minPrice: 0.5,
	sellerShare: 0.95,
	floorPercentile: 0.1,
	limits: { summer: 3, winter: 1 },
	aiReserveStakes: 3,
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

export type TransferInput = {
	window: CoachWindow;
	/** Clubs of AI coaches only: nobody else buys or sells. */
	clubs: readonly TransferClub[];
	/** Squad by club id. */
	squads: ReadonlyMap<number, readonly PlayerAttributes[]>;
	/** Age by player id (full years, see ageAt); a missing entry is an unknown age. */
	ages: ReadonlyMap<number, number | null>;
	injuredIds: ReadonlySet<number>;
	floors: TierFloors;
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
 * tier's clubs (ascending, index floor(share x n)). The two pool groups are one tier. A club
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

/** What the planner reads of a squad; rebuilt only after a transfer of the club. */
type Lineup = {
	/** Ids of the best eleven. */
	starters: Set<number>;
	/** Lowest overall of a starter of the position. */
	weakestStarter: Partial<Record<Position, number>>;
	/** Highest overall of a player of the position outside the eleven. */
	bestReserve: Partial<Record<Position, number>>;
	positionCount: Record<Position, number>;
};

function lineupOf(squad: PlayerAttributes[], formation: FormationId): Lineup {
	const starters = new Set<number>();
	for (const { player } of bestElevenFor(squad, formation)) {
		if (player) starters.add(player.playerId);
	}
	const lineup: Lineup = {
		starters,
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

type Side = TransferClub & {
	squad: PlayerAttributes[];
	lineup: Lineup | null;
	bought: number;
	sold: number;
};

type Candidate = {
	seller: Side;
	player: PlayerAttributes;
	price: number;
	income: number;
	age: number | null;
	/** The buyer's gain in points minus the price. */
	surplus: number;
};

const better = (a: Candidate, b: Candidate) =>
	a.surplus > b.surplus ||
	(a.surplus === b.surplus && a.player.playerId < b.player.playerId);

const lineup = (side: Side): Lineup => {
	side.lineup ??= lineupOf(side.squad, side.formation);
	return side.lineup;
};

/** The buyer's best aiShortlist purchases, by surplus. */
function shortlist(
	buyer: Side,
	sides: readonly Side[],
	moved: ReadonlySet<number>,
	input: TransferInput,
): Candidate[] {
	if (!canJoin(buyer.squad)) return [];
	const { weakestStarter } = lineup(buyer);
	const stake = bonusStake(buyer.tier);
	const spendable = buyer.points - TRANSFERS.aiReserveStakes * stake;
	const best: Candidate[] = [];
	for (const seller of sides) {
		if (seller === buyer || seller.sold >= TRANSFERS.limits[input.window]) {
			continue;
		}
		for (const player of seller.squad) {
			const weakest = weakestStarter[player.position];
			if (weakest === undefined) continue;
			const { playerId, overall, position, potential = null } = player;
			const age = input.ages.get(playerId) ?? null;
			// The buyer counts a prospect's potential, the seller's eleven loses the real overall.
			const gain = marketOverall({ overall, potential, age }) - weakest;
			if (gain < TRANSFERS.aiMinGain) continue;
			if (moved.has(playerId) || input.injuredIds.has(playerId)) continue;
			if (age !== null && age > TRANSFERS.aiMaxAge) continue;
			const terms: PriceInput = {
				overall,
				potential,
				age,
				buyerTier: buyer.tier,
				sellerTier: seller.tier,
				floors: input.floors,
			};
			const price = transferPrice(terms);
			// points - price >= reserve
			if (price > spendable) continue;
			const surplus = gain * TRANSFERS.valuePerPoint * stake - price;
			if (surplus <= 0) continue;
			// Cannot enter the full shortlist: skip the look at the seller's eleven.
			const last = best[TRANSFERS.aiShortlist - 1];
			if (last && surplus < last.surplus) continue;
			const income = transferIncome(terms);
			if (income <= 0) continue;
			const from = lineup(seller);
			if (
				!boundsAllowLeave(
					seller.squad.length,
					from.positionCount[position],
					position,
				)
			) {
				continue;
			}
			// What the seller's eleven loses: nothing for a player outside it.
			const drop = from.starters.has(playerId)
				? Math.max(0, overall - (from.bestReserve[position] ?? 0))
				: 0;
			if (
				income <
				drop * TRANSFERS.sellerValuePerPoint * bonusStake(seller.tier)
			) {
				continue;
			}
			const candidate = { seller, player, price, income, age, surplus };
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
 * eleven). Balances, squads and counters change at once; a player moves once a window. The result
 * does not depend on the order of the input, which is left unchanged.
 */
export function planTransferWindow(
	input: TransferInput,
	rng: Rng,
): PlannedTransfer[] {
	const sides: Side[] = [...input.clubs]
		.sort((a, b) => a.clubId - b.clubId)
		.map((club) => ({
			...club,
			squad: [...(input.squads.get(club.clubId) ?? [])].sort(
				(a, b) => a.playerId - b.playerId,
			),
			lineup: null,
			bought: 0,
			sold: 0,
		}));
	const buyers = [...sides];
	for (let i = buyers.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[buyers[i], buyers[j]] = [buyers[j] as Side, buyers[i] as Side];
	}

	const moved = new Set<number>();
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
			const { seller, player, price, income, age } = picked;
			out.push({
				playerId: player.playerId,
				fromClubId: seller.clubId,
				toClubId: buyer.clubId,
				sellerCoachId: seller.coachId,
				buyerCoachId: buyer.coachId,
				price,
				income,
				overall: player.overall,
				potential: player.potential ?? null,
				age,
				buyerTier: buyer.tier,
				sellerTier: seller.tier,
				buyerFloor: floorOf(input.floors, buyer.tier),
				sellerFloor: floorOf(input.floors, seller.tier),
			});
			moved.add(player.playerId);
			seller.squad = seller.squad.filter((p) => p !== player);
			buyer.squad.push({ ...player, clubId: buyer.clubId });
			buyer.points -= price;
			seller.points += income;
			buyer.bought++;
			seller.sold++;
			buyer.lineup = null;
			seller.lineup = null;
		}
	}
	return out;
}
