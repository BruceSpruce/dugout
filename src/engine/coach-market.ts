// Coach market of the AI clubs (S-17): two windows per season (summer at the season start, after
// promotion and relegation; winter after league step WINTER_WINDOW_AFTER_LEAGUE_STEP). In each
// window the AI clubs of tiers 1-4 sack coaches by the PRD criteria (a run of losses, relegation,
// a cup exit against a lower-tier club, bad luck), then every vacancy is filled from the
// unemployed coaches, by poaching a good coach of a lower-tier club (which opens a vacancy filled
// in the same window) or with a new coach. The human coach is sacked by the same criteria when the
// caller passes a separate rng for him (humanRng; AI draws stay as they are), is never poached, and
// gets his own offers from `humanOffers`.
// Hiring knows tiers only: the caller sacks per country (each on its own draws) and passes the
// vacancies and coaches of every country together. Countries matter only to the choice of the
// human's offers.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { CAREER_COUNTRIES, type CareerCountry } from "./career-leagues";
import { seedPoints } from "./coach-points";
import type { Rng } from "./rng";

/**
 * Rules of the market, tuned with `npm run market:report` so that a season (both windows) has
 * 5-10 sackings in tiers 1-4 on average (owner: sackings are rare).
 * - lossRun: consecutive losses since the last window that put the coach at risk.
 * - lossRunSackChance: sack chance of a coach at risk for the loss run.
 * - cupUpsetSackChance: sack chance after a cup exit against a lower-tier club.
 * - relegationSackChance: sack chance after relegation (summer window only).
 * - randomSackChance: sack chance of any other AI coach of tiers 1-4 per window.
 * - poachMinShare: a lower-tier coach can be poached when his points are at least this share of
 *   the median points of the hiring club's tier.
 */
export const COACH_MARKET = {
	lossRun: 5,
	lossRunSackChance: 0.2,
	cupUpsetSackChance: 0.05,
	relegationSackChance: 0.2,
	randomSackChance: 0.004,
	poachMinShare: 0.5,
};

/** League steps played before the winter window: defined by the world calendar. */
export { WINTER_WINDOW_AFTER_LEAGUE_STEP } from "./world-calendar";

/** Highest tier whose coaches can be sacked (the pool groups, tier 5, never sack). */
export const SACKING_MAX_TIER = 4;

/** Clubs per tier of the career world (pool: one group). */
const TIER_CLUBS: Record<number, number> = {
	1: 20,
	2: 24,
	3: 24,
	4: 24,
	5: 24,
};

export type CoachWindow = "summer" | "winter";

export type SackReason = "losses" | "relegation" | "cupUpset" | "random";

export type MarketSeat = {
	coachId: number;
	clubId: number;
	tier: number;
	isHuman: boolean;
	/** Longest run of consecutive losses of the club since the last window. */
	lossRunSinceLastWindow: number;
	/** Knocked out of the cup by a lower-tier club since the last window. */
	cupUpsetSinceLastWindow: boolean;
	/** Relegated at the end of the season (counts in the summer window only). */
	relegated: boolean;
	/**
	 * Summer window: the club's tier in the season just finished. Sacking eligibility takes the
	 * higher of the two tiers (the lower number), so a League Two club relegated into the pool can
	 * still sack its coach; hiring uses `tier`.
	 */
	previousTier?: number;
};

export type Sacking = { coachId: number; reason: SackReason };

/**
 * The coaches sacked in a window. Seats are taken by club id; every AI seat of tiers 1-4 takes
 * exactly three rng() calls (loss run, relegation or cup, random), so a seat's draw does not depend
 * on the others' criteria. The first reason that fires wins: losses, relegation (summer), cup
 * upset, random. Tier 5 is never sacked and takes no draws (eligibility by the higher of `tier`
 * and `previousTier`). A human seat is evaluated the same way with three draws from `humanRng`
 * (never from `rng`, so the AI draws do not change); without `humanRng` the human is skipped.
 */
export function sackings(input: {
	window: CoachWindow;
	seats: MarketSeat[];
	rng: Rng;
	humanRng?: Rng;
}): Sacking[] {
	const out: Sacking[] = [];
	const seats = [...input.seats].sort(
		(a, b) => a.clubId - b.clubId || a.coachId - b.coachId,
	);
	for (const s of seats) {
		const tier = Math.min(s.tier, s.previousTier ?? s.tier);
		if (tier < 1 || tier > SACKING_MAX_TIER) continue;
		const draw = s.isHuman ? input.humanRng : input.rng;
		if (!draw) continue;
		const [losses, event, random] = [draw(), draw(), draw()];
		let reason: SackReason | null = null;
		if (
			s.lossRunSinceLastWindow >= COACH_MARKET.lossRun &&
			losses < COACH_MARKET.lossRunSackChance
		) {
			reason = "losses";
		} else if (
			input.window === "summer" &&
			s.relegated &&
			event < COACH_MARKET.relegationSackChance
		) {
			reason = "relegation";
		} else if (
			s.cupUpsetSinceLastWindow &&
			event < COACH_MARKET.cupUpsetSackChance
		) {
			reason = "cupUpset";
		} else if (random < COACH_MARKET.randomSackChance) {
			reason = "random";
		}
		if (reason) out.push({ coachId: s.coachId, reason });
	}
	return out;
}

/** Start points of a new coach of a tier: the seed points of the middle of its lower half. */
export function newCoachPoints(tier: number): number {
	const clubs = TIER_CLUBS[tier];
	if (clubs === undefined) {
		throw new Error(`coach-market: unknown tier ${tier}`);
	}
	return seedPoints({ tier, position: Math.round((clubs * 3) / 4), clubs });
}

export type Vacancy = {
	clubId: number;
	tier: number;
	/** Country of the club; read by `humanOffers` only. */
	country?: CareerCountry;
};

export type HireSource = "unemployed" | { clubId: number } | "new";

export type Hire = {
	clubId: number;
	/** The hired coach, or a new one with his start points. */
	coachId: number | { new: true; points: number };
	from: HireSource;
};

/**
 * Fills every vacancy. Vacancies are taken by tier ascending, then club id; each takes the
 * best-points candidate (ties: lower coach id) among the unemployed coaches and the AI coaches of
 * lower-tier clubs whose points are >= poachMinShare x the median of the vacancy's tier
 * (tierMedians; missing = no poaching into that tier). A poach opens the poached club's vacancy,
 * queued in the same order. Without a candidate the club takes a new coach (newCoachPoints).
 * Never the human, never a coach who already moved in this window (`moved`: e.g. the coaches sacked
 * in it). Each coach moves at most once, so the chain ends after at most one hire per coach.
 */
export function hiringChain(input: {
	vacancies: Vacancy[];
	unemployed: { coachId: number; points: number }[];
	employed: {
		coachId: number;
		clubId: number;
		tier: number;
		points: number;
		isHuman: boolean;
	}[];
	tierMedians: Record<number, number>;
	newCoachPoints: (tier: number) => number;
	/** Coaches that may not move again in this window (the ones sacked in it). */
	moved?: Iterable<number>;
}): Hire[] {
	const moved = new Set(input.moved ?? []);
	const byOrder = (a: Vacancy, b: Vacancy) =>
		a.tier - b.tier || a.clubId - b.clubId;
	const queue = [...input.vacancies].sort(byOrder);
	const vacant = new Set(queue.map((v) => v.clubId));
	if (vacant.size !== queue.length) {
		throw new Error("coach-market: a club has two vacancies");
	}
	const pool = new Map(input.unemployed.map((u) => [u.coachId, u.points]));
	const hires: Hire[] = [];
	while (queue.length > 0) {
		const v = queue.shift() as Vacancy;
		const median = input.tierMedians[v.tier];
		let best: {
			coachId: number;
			points: number;
			from: HireSource;
		} | null = null;
		const consider = (coachId: number, points: number, from: HireSource) => {
			if (moved.has(coachId)) return;
			if (
				!best ||
				points > best.points ||
				(points === best.points && coachId < best.coachId)
			) {
				best = { coachId, points, from };
			}
		};
		for (const [coachId, points] of pool) {
			consider(coachId, points, "unemployed");
		}
		if (median !== undefined) {
			for (const e of input.employed) {
				if (e.isHuman || e.tier <= v.tier || vacant.has(e.clubId)) continue;
				if (e.points < COACH_MARKET.poachMinShare * median) continue;
				consider(e.coachId, e.points, { clubId: e.clubId });
			}
		}
		const chosen = best as {
			coachId: number;
			points: number;
			from: HireSource;
		} | null;
		if (!chosen) {
			hires.push({
				clubId: v.clubId,
				coachId: { new: true, points: input.newCoachPoints(v.tier) },
				from: "new",
			});
			continue;
		}
		moved.add(chosen.coachId);
		pool.delete(chosen.coachId);
		hires.push({
			clubId: v.clubId,
			coachId: chosen.coachId,
			from: chosen.from,
		});
		if (typeof chosen.from === "object") {
			const { clubId } = chosen.from;
			const tier =
				input.employed.find((e) => e.clubId === clubId)?.tier ?? v.tier;
			vacant.add(clubId);
			queue.push({ clubId, tier });
			queue.sort(byOrder);
		}
	}
	return hires;
}

export type HumanOffer = {
	clubId: number;
	tier: number;
	kind: "vacancy" | "replace";
	/** The AI coach displaced by a `replace` offer. */
	replacedCoachId: number | null;
};

/** Most offers the human gets in one window. */
export const MAX_HUMAN_OFFERS = 3;

/**
 * Vacancies in the order in which they become offers: best tier first; within a tier the countries
 * take turns, `homeCountry` first and then in the order of CAREER_COUNTRIES (every tier starts anew);
 * within a country by club id. With one country, or none given: tier, then club id.
 */
function offerOrder(
	vacancies: readonly Vacancy[],
	homeCountry: CareerCountry | undefined,
): Vacancy[] {
	const rank = (c: CareerCountry | undefined) =>
		c === undefined
			? CAREER_COUNTRIES.length
			: c === homeCountry
				? -1
				: CAREER_COUNTRIES.indexOf(c);
	const turns = new Map<string, number>();
	return [...vacancies]
		.sort((a, b) => a.clubId - b.clubId)
		.map((v) => {
			const key = `${v.tier}|${v.country ?? ""}`;
			const turn = turns.get(key) ?? 0;
			turns.set(key, turn + 1);
			return { v, turn };
		})
		.sort(
			(a, b) =>
				a.v.tier - b.v.tier ||
				a.turn - b.turn ||
				rank(a.v.country) - rank(b.v.country),
		)
		.map(({ v }) => v);
}

/**
 * The offers of the human coach in a window, at most 3, vacancies in the order of `offerOrder`.
 * - employed (not sacked in this window): vacancies of tier <= `humanTier` when his points are >=
 *   poachMinShare x the median of the vacancy's tier (no median = no offer).
 * - unemployed: target tier = the highest tier (lowest number) whose median he reaches by
 *   poachMinShare (tiers without a median are skipped; none = 5). Vacancies of tier >= target.
 *   Without one: a single `replace` offer, the club of the `replaceable` AI coach with the lowest
 *   points (tie: lower coach id) of the target tier, else of the next lower tier up to 5; clubs of
 *   `homeCountry` first (all those tiers), then any; none = no offers.
 *   He cannot decline everything, so with `homeCountry` one offer is always from there if possible:
 *   when the first 3 vacancies hold none of it, only 2 of them are offered, and the last place goes
 *   to the first vacancy of `homeCountry`, else to its `replace` offer. The vacancies chosen do not
 *   depend on `replaceable`, so the caller can hold them before the hiring chain and ask again after.
 */
export function humanOffers(input: {
	status: "employed" | "unemployed";
	humanTier: number | null;
	points: number;
	vacancies: Vacancy[];
	tierMedians: Record<number, number>;
	replaceable: {
		coachId: number;
		clubId: number;
		tier: number;
		points: number;
		country?: CareerCountry;
	}[];
	/** Country of the human's club, while unemployed of his last club. */
	homeCountry?: CareerCountry;
}): HumanOffer[] {
	const { homeCountry } = input;
	const qualifies = (tier: number) => {
		const med = input.tierMedians[tier];
		return (
			med !== undefined && input.points >= COACH_MARKET.poachMinShare * med
		);
	};
	const asOffer = (v: Vacancy): HumanOffer => ({
		clubId: v.clubId,
		tier: v.tier,
		kind: "vacancy",
		replacedCoachId: null,
	});
	if (input.status === "employed") {
		const humanTier = input.humanTier;
		if (humanTier === null) return [];
		return offerOrder(
			input.vacancies.filter((v) => v.tier <= humanTier && qualifies(v.tier)),
			homeCountry,
		)
			.slice(0, MAX_HUMAN_OFFERS)
			.map(asOffer);
	}
	let target = 5;
	for (let tier = 1; tier <= 5; tier++) {
		if (qualifies(tier)) {
			target = tier;
			break;
		}
	}
	/** The `replace` offer among the coaches of `country` (undefined = of any). */
	const replaceOffer = (country: CareerCountry | undefined): HumanOffer[] => {
		for (let tier = target; tier <= 5; tier++) {
			let best: (typeof input.replaceable)[number] | null = null;
			for (const r of input.replaceable) {
				if (r.tier !== tier) continue;
				if (country !== undefined && r.country !== country) continue;
				if (
					!best ||
					r.points < best.points ||
					(r.points === best.points && r.coachId < best.coachId)
				) {
					best = r;
				}
			}
			if (best) {
				return [
					{
						clubId: best.clubId,
						tier,
						kind: "replace",
						replacedCoachId: best.coachId,
					},
				];
			}
		}
		return [];
	};
	const open = offerOrder(
		input.vacancies.filter((v) => v.tier >= target),
		homeCountry,
	);
	const first = open.slice(0, MAX_HUMAN_OFFERS);
	const isHome = (v: Vacancy) => v.country === homeCountry;
	if (first.length > 0 && (homeCountry === undefined || first.some(isHome))) {
		return first.map(asOffer);
	}
	const abroad = first.slice(0, MAX_HUMAN_OFFERS - 1).map(asOffer);
	const homeVacancy = open.find(isHome);
	if (abroad.length > 0 && homeVacancy) {
		return [...abroad, asOffer(homeVacancy)];
	}
	const home = replaceOffer(homeCountry);
	return abroad.length > 0 || home.length > 0
		? [...abroad, ...home]
		: replaceOffer(undefined);
}

/** Median of `xs` (0 for none). */
export function median(xs: readonly number[]): number {
	if (xs.length === 0) return 0;
	const s = [...xs].sort((a, b) => a - b);
	const mid = Math.floor(s.length / 2);
	return s.length % 2 === 1
		? (s[mid] as number)
		: ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

/** Longest run of consecutive losses in `results` (true = a loss), in match order. */
export function longestLossRun(losses: readonly boolean[]): number {
	let run = 0;
	let best = 0;
	for (const lost of losses) {
		run = lost ? run + 1 : 0;
		best = Math.max(best, run);
	}
	return best;
}
