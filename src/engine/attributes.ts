// Player attribute model: per-90 metrics shrunk toward a position prior, ranked by percentile within
// league and position (leaguePercentiles); the 18 attributes on the career-wide 1-99.9 scale are
// built from them in tier-strength.ts, the aggregates the engine plays on by aggregateAttributes.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

export type Position = "Goalkeeper" | "Defender" | "Midfielder" | "Attacker";

export type Counters = {
	goals: number;
	penaltyScored: number;
	shotsTotal: number;
	shotsOn: number;
	assists: number;
	passesKey: number;
	passesTotal: number;
	dribblesSuccess: number;
	tackles: number;
	interceptions: number;
	blocks: number;
	duels: number;
	duelsWon: number;
	dribblesPast: number;
	saves: number;
	goalsConceded: number;
	penaltySaved: number;
	foulsCommitted: number;
	yellowCards: number;
	yellowRedCards: number;
	redCards: number;
};

export type PlayerInput = {
	playerId: number;
	name: string;
	clubId: number;
	position: Position;
	minutes: number;
	/** Minute-weighted average match rating, null when there is none. */
	ratingMinutes: number | null;
	/** Club matches x 90. */
	clubPlayedMinutes: number;
	/** Height in cm (dugout_player.height_cm), null when unknown. */
	heightCm: number | null;
	counters: Counters;
};

export type PlayerAttributes = {
	playerId: number;
	name: string;
	clubId: number;
	position: Position;
	minutes: number;
	attack: number;
	creativity: number;
	defense: number;
	goalkeeping: number;
	discipline: number;
	overall: number;
	/** The 18 attributes and the hidden class, 1-99.9 with one decimal; the aggregates above come from them. */
	values: PlayerAttributeValues;
	/** Height in cm from the input (null: unknown, heading then uses a drawn height). */
	heightCm: number | null;
	/**
	 * Overall the growth by age aims at on the 24th birthday, one decimal (src/engine/generations.ts);
	 * missing or null: not known. Neither the aggregates nor the match engine read it.
	 */
	potential?: number | null;
};

/** The 18 player attributes, one scale (1-99.9) in every league. */
export const ATTRIBUTE_IDS = [
	"finishing",
	"shooting",
	"penalties",
	"heading",
	"passing",
	"keyPassing",
	"dribbling",
	"tackling",
	"interceptions",
	"duels",
	"marking",
	"shotStopping",
	"penaltySaving",
	"sweeping",
	"pace",
	"stamina",
	"discipline",
	"injuryProneness",
] as const;

export type AttributeId = (typeof ATTRIBUTE_IDS)[number];

/** The 18 attributes plus the hidden class (match rating and share of club minutes). */
export type PlayerAttributeValues = Record<AttributeId, number> & {
	class: number;
};

/** The aggregates the match engine plays on. */
export type AttributeName =
	| "attack"
	| "creativity"
	| "defense"
	| "goalkeeping"
	| "discipline";

/** Attributes computed from season stats (percentile within league and position). */
export type StatAttributeId =
	| "finishing"
	| "shooting"
	| "passing"
	| "keyPassing"
	| "dribbling"
	| "tackling"
	| "interceptions"
	| "duels"
	| "marking"
	| "shotStopping"
	| "discipline";

type MetricId =
	| "goalsNp"
	| "shotsOn"
	| "shots"
	| "passesKey"
	| "assists"
	| "dribbles"
	| "passes"
	| "tackles"
	| "interceptions"
	| "duelPct"
	| "dribblesPast"
	| "saves"
	| "conceded"
	| "discipline";

type MetricSpec = { weight: number; lowerIsBetter?: boolean };

export type AttributeModel = {
	/** Minutes of pseudo-observations at the prior (shrinkage strength). */
	minutesK: number;
	/** Same for the duel win % metric, counted in duels. */
	duelsK: number;
	/** Prior percentile for more-is-better metrics. */
	priorPercentile: number;
	/** Prior percentile for less-is-better metrics. */
	worsePriorPercentile: number;
	/** Minutes needed to enter the reference distribution. */
	minReferenceMinutes: number;
	/** Smaller position groups fall back to the league-wide distribution. */
	minGroupSize: number;
	metrics: Record<StatAttributeId, Partial<Record<MetricId, MetricSpec>>>;
	/** Weights of match rating and minutes share percentiles in the hidden class. */
	class: { rating: number; minutesShare: number };
};

// Metric weights within an attribute split today's aggregates linearly (attack = 0.8 finishing +
// 0.2 shooting, creativity = 0.6 keyPassing + 0.2 dribbling + 0.2 passing); defense now averages
// tackles and interceptions + blocks separately instead of their sum.
export const ATTRIBUTE_MODEL: AttributeModel = {
	minutesK: 900,
	duelsK: 50,
	priorPercentile: 25,
	worsePriorPercentile: 75,
	minReferenceMinutes: 450,
	minGroupSize: 5,
	metrics: {
		finishing: { goalsNp: { weight: 0.625 }, shotsOn: { weight: 0.375 } },
		shooting: { shots: { weight: 1 } },
		passing: { passes: { weight: 1 } },
		keyPassing: { passesKey: { weight: 0.583 }, assists: { weight: 0.417 } },
		dribbling: { dribbles: { weight: 1 } },
		tackling: { tackles: { weight: 1 } },
		interceptions: { interceptions: { weight: 1 } },
		duels: { duelPct: { weight: 1 } },
		marking: { dribblesPast: { weight: 1, lowerIsBetter: true } },
		shotStopping: {
			saves: { weight: 0.444 },
			conceded: { weight: 0.556, lowerIsBetter: true },
		},
		discipline: { discipline: { weight: 1, lowerIsBetter: true } },
	},
	class: { rating: 0.5, minutesShare: 0.5 },
};

type OverallWeights = Partial<Record<AttributeName | "class", number>>;

export type AggregateModel = {
	/** Weight of heading in attack and defense (tunable 0.05-0.10). */
	headingWeight: number;
	attack: Partial<Record<AttributeId, number>>;
	creativity: Partial<Record<AttributeId, number>>;
	defense: Partial<Record<AttributeId, number>>;
	goalkeeping: Partial<Record<AttributeId, number>>;
	/** Per position: today's aggregate weights, class in place of rating 0.2 + minutes share 0.2. */
	overall: Record<Position, OverallWeights>;
};

export const AGGREGATE_MODEL: AggregateModel = {
	headingWeight: 0.05,
	attack: { finishing: 0.8, shooting: 0.2 },
	creativity: { keyPassing: 0.6, dribbling: 0.2, passing: 0.2 },
	defense: { tackling: 0.2, interceptions: 0.2, duels: 0.4, marking: 0.2 },
	goalkeeping: { shotStopping: 0.9, sweeping: 0.1 },
	overall: {
		Goalkeeper: { goalkeeping: 0.6, class: 0.4 },
		Defender: { defense: 0.45, creativity: 0.1, discipline: 0.05, class: 0.4 },
		Midfielder: { creativity: 0.35, defense: 0.15, attack: 0.1, class: 0.4 },
		Attacker: { attack: 0.45, creativity: 0.15, class: 0.4 },
	},
};

/**
 * Share of the developing attributes in the overall by position (the class never develops): a change
 * of all of them by d moves the overall by this x d.
 */
export const DEVELOPING_SHARE = Object.fromEntries(
	Object.entries(AGGREGATE_MODEL.overall).map(([position, weights]) => {
		const total = Object.values(weights).reduce((sum, w) => sum + w, 0);
		return [position, 1 - (weights.class ?? 0) / total];
	}),
) as Record<Position, number>;

/** Rounds to one decimal. */
export const round1 = (x: number) => Math.round(x * 10) / 10;

const weighted = (
	values: PlayerAttributeValues,
	weights: Partial<Record<AttributeId, number>>,
): number => {
	let sum = 0;
	let total = 0;
	for (const [id, w] of Object.entries(weights) as [AttributeId, number][]) {
		sum += w * values[id];
		total += w;
	}
	return total > 0 ? sum / total : 0;
};

/**
 * Aggregates and overall from the 18 attributes and class: the one function behind both the
 * values computed from stats and the ones read back from a career, so stored = computed.
 */
export function aggregateAttributes(
	values: PlayerAttributeValues,
	position: Position,
	model: AggregateModel = AGGREGATE_MODEL,
): Record<AttributeName | "overall", number> {
	const h = model.headingWeight;
	const agg: Record<AttributeName, number> = {
		attack: (1 - h) * weighted(values, model.attack) + h * values.heading,
		creativity: weighted(values, model.creativity),
		defense: (1 - h) * weighted(values, model.defense) + h * values.heading,
		goalkeeping: weighted(values, model.goalkeeping),
		discipline: values.discipline,
	};
	const signals = { ...agg, class: values.class };
	let sum = 0;
	let total = 0;
	for (const [key, w] of Object.entries(model.overall[position]) as [
		keyof typeof signals,
		number,
	][]) {
		sum += w * signals[key];
		total += w;
	}
	return {
		attack: round1(agg.attack),
		creativity: round1(agg.creativity),
		defense: round1(agg.defense),
		goalkeeping: round1(agg.goalkeeping),
		discipline: round1(agg.discipline),
		overall: round1(total > 0 ? sum / total : 0),
	};
}

// raw = metric value (null: no data -> prior), n = observation weight used for shrinkage
type Obs = { raw: number | null; n: number };

const per90 = (p: PlayerInput, x: number): Obs => ({
	raw: p.minutes > 0 ? (x * 90) / p.minutes : 0,
	n: p.minutes,
});

const METRICS: Record<MetricId, (p: PlayerInput) => Obs> = {
	goalsNp: (p) => per90(p, p.counters.goals - p.counters.penaltyScored),
	shotsOn: (p) => per90(p, p.counters.shotsOn),
	shots: (p) => per90(p, p.counters.shotsTotal),
	passesKey: (p) => per90(p, p.counters.passesKey),
	assists: (p) => per90(p, p.counters.assists),
	dribbles: (p) => per90(p, p.counters.dribblesSuccess),
	passes: (p) => per90(p, p.counters.passesTotal),
	tackles: (p) => per90(p, p.counters.tackles),
	interceptions: (p) => per90(p, p.counters.interceptions + p.counters.blocks),
	duelPct: (p) => ({
		raw: p.counters.duels > 0 ? p.counters.duelsWon / p.counters.duels : null,
		n: p.counters.duels,
	}),
	dribblesPast: (p) => per90(p, p.counters.dribblesPast),
	saves: (p) => per90(p, p.counters.saves),
	conceded: (p) => per90(p, p.counters.goalsConceded),
	discipline: (p) =>
		per90(
			p,
			p.counters.foulsCommitted +
				3 * p.counters.yellowCards +
				6 * (p.counters.yellowRedCards + p.counters.redCards),
		),
};

const RATING: (p: PlayerInput) => Obs = (p) => ({
	raw: p.ratingMinutes,
	n: p.ratingMinutes === null ? 0 : p.minutes,
});

const minutesShare = (p: PlayerInput) =>
	p.clubPlayedMinutes > 0 ? Math.min(1, p.minutes / p.clubPlayedMinutes) : 0;

/** Linear-interpolated quantile of an ascending array, q in 0-100. */
function quantile(sorted: number[], q: number): number {
	if (sorted.length === 0) return 0;
	const pos = ((sorted.length - 1) * q) / 100;
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	const a = sorted[lo] ?? 0;
	const b = sorted[hi] ?? a;
	return a + (b - a) * (pos - lo);
}

/** Inverse of quantile(): percentile 0-100 of v within an ascending array (ties get the mean position). */
function percentileRank(sorted: number[], v: number): number {
	const n = sorted.length;
	if (n === 0) return 50;
	if (n === 1) return 50;
	const first = sorted.findIndex((x) => x >= v);
	if (first === -1) return 100;
	if ((sorted[first] ?? 0) === v) {
		let last = first;
		while ((sorted[last + 1] ?? Number.NaN) === v) last++;
		return (((first + last) / 2) * 100) / (n - 1);
	}
	if (first === 0) return 0;
	const a = sorted[first - 1] ?? 0;
	const b = sorted[first] ?? a;
	return ((first - 1 + (v - a) / (b - a)) * 100) / (n - 1);
}

const shrink = (o: Obs, prior: number, k: number) =>
	((o.raw ?? prior) * o.n + k * prior) / (o.n + k);

const asc = (a: number, b: number) => a - b;

/** Prior and ascending reference distribution of shrunk values for one metric. */
type Scale = { prior: number; sorted: number[]; k: number };

function buildScale(
	ref: PlayerInput[],
	obs: (p: PlayerInput) => Obs,
	k: number,
	priorPct: number,
): Scale {
	const observed = ref
		.map(obs)
		.filter((o) => o.raw !== null)
		.map((o) => o.raw as number)
		.sort(asc);
	const prior = quantile(observed, priorPct);
	const sorted = ref.map((p) => shrink(obs(p), prior, k)).sort(asc);
	return { prior, sorted, k };
}

const score = (s: Scale, o: Obs, lowerIsBetter: boolean) => {
	const pct = percentileRank(s.sorted, shrink(o, s.prior, s.k));
	return lowerIsBetter ? 100 - pct : pct;
};

type Context = {
	metrics: Map<MetricId, Scale>;
	rating: Scale;
	share: number[];
};

/** Stat attributes and class of one player as continuous percentiles 0-100 in league and position. */
export type LeaguePercentiles = Record<StatAttributeId | "class", number>;

/**
 * Percentiles 0-100 (continuous) of the stat attributes and class, one per input player in input
 * order: per-90 metrics shrunk toward a position prior, ranked within the league and position.
 */
export function leaguePercentiles(
	players: PlayerInput[],
	model: AttributeModel = ATTRIBUTE_MODEL,
): LeaguePercentiles[] {
	const refAll = players.filter((p) => p.minutes >= model.minReferenceMinutes);
	const leagueRef = refAll.length > 0 ? refAll : players;
	const contexts = new Map<Position, Context>();

	const contextFor = (position: Position): Context => {
		const cached = contexts.get(position);
		if (cached) return cached;
		const group = refAll.filter((p) => p.position === position);
		const ref = group.length >= model.minGroupSize ? group : leagueRef;
		const metrics = new Map<MetricId, Scale>();
		for (const specs of Object.values(model.metrics)) {
			for (const [id, spec] of Object.entries(specs) as [
				MetricId,
				MetricSpec,
			][]) {
				if (metrics.has(id)) continue;
				metrics.set(
					id,
					buildScale(
						ref,
						METRICS[id],
						id === "duelPct" ? model.duelsK : model.minutesK,
						spec.lowerIsBetter
							? model.worsePriorPercentile
							: model.priorPercentile,
					),
				);
			}
		}
		const ctx: Context = {
			metrics,
			rating: buildScale(ref, RATING, model.minutesK, model.priorPercentile),
			share: ref.map(minutesShare).sort(asc),
		};
		contexts.set(position, ctx);
		return ctx;
	};

	return players.map((p) => {
		const ctx = contextFor(p.position);
		const out = {} as LeaguePercentiles;
		for (const [name, specs] of Object.entries(model.metrics) as [
			StatAttributeId,
			Partial<Record<MetricId, MetricSpec>>,
		][]) {
			let sum = 0;
			let weights = 0;
			for (const [id, spec] of Object.entries(specs) as [
				MetricId,
				MetricSpec,
			][]) {
				const scale = ctx.metrics.get(id);
				if (!scale) continue;
				sum += spec.weight * score(scale, METRICS[id](p), !!spec.lowerIsBetter);
				weights += spec.weight;
			}
			out[name] = weights > 0 ? sum / weights : 0;
		}
		const c = model.class;
		out.class =
			(c.rating * score(ctx.rating, RATING(p), false) +
				c.minutesShare * percentileRank(ctx.share, minutesShare(p))) /
			(c.rating + c.minutesShare);
		return out;
	});
}
