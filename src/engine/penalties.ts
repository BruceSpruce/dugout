// Penalty shootout kick by kick: five kicks each in turn, then sudden death, stopped as soon as
// it is decided.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { Rng } from "./rng";

/** A kicker with the Penalties attribute (1-99.9). */
export type Taker = { playerId: number; penalties: number };
/** Null = nobody in goal (empty goalkeeper slot). */
export type Keeper = { penaltySaving: number } | null;

export type ShootoutSide = "home" | "away";

export type PenaltyKick = {
	side: ShootoutSide;
	playerId: number;
	scored: boolean;
};

export type Shootout = {
	home: number;
	away: number;
	kicks: PenaltyKick[];
};

export type PenaltyModel = {
	/** Kicks per side before sudden death. */
	kicks: number;
	/** Chance to score for a penalties 50 taker against a penalty saving 50 keeper. */
	base: number;
	/** Change of the chance per 100 points of the taker's penalties above 50. */
	attackWeight: number;
	/** Change of the chance per 100 points of the keeper's penalty saving above 50 (subtracted). */
	keeperWeight: number;
	min: number;
	max: number;
};

export const PENALTY_MODEL: PenaltyModel = {
	kicks: 5,
	base: 0.75,
	attackWeight: 0.15,
	keeperWeight: 0.2,
	min: 0.5,
	max: 0.95,
};

/** Chance that `taker` scores against `keeper`. */
export function penaltyProbability(
	taker: Taker,
	keeper: Keeper,
	model: PenaltyModel = PENALTY_MODEL,
): number {
	const p =
		model.base +
		(model.attackWeight * (taker.penalties - 50)) / 100 -
		(model.keeperWeight * ((keeper?.penaltySaving ?? 0) - 50)) / 100;
	return Math.min(model.max, Math.max(model.min, p));
}

/** Kicking order: the best penalty takers first (ties by playerId); after the last one, the first again. */
const kickingOrder = (takers: Taker[]): Taker[] =>
	[...takers].sort(
		(a, b) => b.penalties - a.penalties || a.playerId - b.playerId,
	);

/**
 * A shootout: home kicks first, the sides alternate, one rng() call per kick. It ends when a side
 * cannot be caught within the first five kicks each, or after a full pair of sudden-death kicks
 * with a different score. `homeKeeper` defends the away kicks and the other way round. A side
 * without a taker (nobody on the pitch after 120') loses by walkover 1-0 with no kicks and no
 * rng() call; when both are empty the home side wins.
 */
export function penaltyShootout(
	rng: Rng,
	homeTakers: Taker[],
	awayTakers: Taker[],
	homeKeeper: Keeper,
	awayKeeper: Keeper,
	model: PenaltyModel = PENALTY_MODEL,
): Shootout {
	if (homeTakers.length === 0) {
		return awayTakers.length === 0
			? { home: 1, away: 0, kicks: [] }
			: { home: 0, away: 1, kicks: [] };
	}
	if (awayTakers.length === 0) return { home: 1, away: 0, kicks: [] };
	const sides = {
		home: {
			order: kickingOrder(homeTakers),
			keeper: awayKeeper,
			taken: 0,
			goals: 0,
		},
		away: {
			order: kickingOrder(awayTakers),
			keeper: homeKeeper,
			taken: 0,
			goals: 0,
		},
	};
	const { home, away } = sides;
	const kicks: PenaltyKick[] = [];
	const decided = (): boolean => {
		if (home.taken <= model.kicks && away.taken <= model.kicks) {
			if (
				home.goals + (model.kicks - home.taken) < away.goals ||
				away.goals + (model.kicks - away.taken) < home.goals
			) {
				return true;
			}
		}
		return (
			home.taken === away.taken &&
			home.taken >= model.kicks &&
			home.goals !== away.goals
		);
	};
	for (let i = 0; !decided(); i++) {
		const side: ShootoutSide = i % 2 === 0 ? "home" : "away";
		const s = sides[side];
		const taker = s.order[s.taken % s.order.length];
		if (!taker) throw new Error(`penalties: no taker for the ${side} side`);
		const scored = rng() < penaltyProbability(taker, s.keeper, model);
		s.taken++;
		if (scored) s.goals++;
		kicks.push({ side, playerId: taker.playerId, scored });
	}
	return { home: home.goals, away: away.goals, kicks };
}
