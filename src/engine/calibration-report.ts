// Calibration report: simulated seasons vs. the real league and PRD ranges, on one screen.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes, PlayerInput } from "./attributes";
import type { CalibrationTarget } from "./calibration-targets";
import {
	clubStrength,
	compareStrengthToTable,
	type FixtureResult,
	leagueTable,
	spearman,
} from "./club-strength";
import { COACH_EFFECT, coachRatingOffset } from "./coach-effect";
import { seedPoints } from "./coach-points";
import { deriveSeed } from "./live-match";
import { MATCH_MODEL, type MatchModel } from "./match";
import { fitnessShare, type StateModel } from "./player-state";
import { createRng } from "./rng";
import {
	type LeagueStats,
	leagueStats,
	lineupEffect,
	reserveEleven,
	type SeasonEngine,
	type SeasonFixture,
	type SeasonInput,
	simulateSeason,
	simulateSeasons,
	weakenedEleven,
} from "./season";
import { CAREER_RULES, type CareerLeagueId } from "./season-transition";
import {
	bestElevenFor,
	DEFAULT_TACTIC,
	type Tactic,
	teamRatings,
} from "./tactics";
import {
	computeTierAttributes,
	TIER_STRENGTH_OFFSET,
	type Tier,
} from "./tier-strength";

/** PRD ranges (inclusive); fallback for a league without real results. */
export const GOALS_RANGE: readonly [number, number] = [2.5, 2.9];
export const HOME_WIN_PCT_RANGE: readonly [number, number] = [40, 48];
export const DRAW_PCT_RANGE: readonly [number, number] = [22, 28];
export const POINTS_STD_RANGE: readonly [number, number] = [15, 21];
export const YELLOWS_PER_MATCH_RANGE: readonly [number, number] = [3.6, 4.8];
/** Mean pre-match fitness of the picked elevens (linear fitness, lineup-subs-hints), per league. */
export const LINEUP_FITNESS_RANGE: readonly [number, number] = [85, 95];
/**
 * Injuries per match measured before the fatigue-dependent injury hazard (2026-12-06, 100 seasons,
 * seed 1: leagues 39-42 api and generated and the pool 1.46-1.48); the gate keeps it within ±10%.
 */
export const INJURIES_PER_MATCH_BASELINE = 1.47;
export const INJURIES_TOLERANCE = 0.1;
export const INJURIES_PER_MATCH_RANGE: readonly [number, number] = [
	Math.round(INJURIES_PER_MATCH_BASELINE * (1 - INJURIES_TOLERANCE) * 100) /
		100,
	Math.round(INJURIES_PER_MATCH_BASELINE * (1 + INJURIES_TOLERANCE) * 100) /
		100,
];
/** Fitness of the eleven in the informational λ line (vs 100). */
const TIRED_FITNESS = 77;

/** Tolerance around the real league value, about 2 sigma of one season's noise. */
export const GOALS_TOLERANCE = 0.2;
export const HOME_WIN_TOLERANCE_PP = 5;
export const DRAW_TOLERANCE_PP = 5;

/**
 * Gate range of a league statistic: real value ± tolerance (2 decimals) when the league has
 * results, otherwise the fallback (PRD) range.
 */
export function leagueRange(
	real: number | null,
	tolerance: number,
	fallback: readonly [number, number],
): readonly [number, number] {
	if (real === null || !Number.isFinite(real)) return fallback;
	const r2 = (x: number) => Math.round(x * 100) / 100;
	return [r2(real - tolerance), r2(real + tolerance)];
}

export type CalibrationReportInput = {
	/** Label printed in the header, e.g. "39/2024". */
	season: string;
	/** Career tier of the league (strength offset); missing = 1. */
	tier?: Tier;
	/** The league's own strength offset (CareerLeague.strengthOffset); missing = 0. */
	strengthOffset?: number;
	players: PlayerInput[];
	clubs: { clubId: number; name: string; apiId: number | null }[];
	results: FixtureResult[];
	fixtures: SeasonFixture[];
	/** Tactic per club id (coach formations); missing = DEFAULT_TACTIC. */
	tactics?: Map<number, Tactic>;
	/** Match model of the season version; `opts.model` overrides it, missing = MATCH_MODEL. */
	model?: MatchModel;
	/** Fixed target of a league without results (calibration-targets.ts); ignored with results. */
	target?: CalibrationTarget;
};

/**
 * Gate range of the points standard deviation: real std ± 3 (1 decimal) when the league has
 * results, otherwise the PRD range.
 */
export function pointsStdRange(
	realStd: number | null,
): readonly [number, number] {
	if (realStd === null || !Number.isFinite(realStd)) return POINTS_STD_RANGE;
	const r1 = (x: number) => Math.round(x * 10) / 10;
	return [r1(realStd - 3), r1(realStd + 3)];
}

export type CalibrationReportOptions = {
	seasons?: number;
	seed?: number;
	club?: string;
	now?: () => number;
	model?: MatchModel;
	stateModel?: StateModel;
	/** Coach effect at career-start points (coachRatingOffsets); needs `input.tier`. */
	coachEffect?: boolean;
	/** How matches are played (SeasonOptions.engine); missing = the event engine. */
	engine?: SeasonEngine;
};

/**
 * Rating shift per club of a league as at career start: the coach of the club at `position` in
 * the final table gets seedPoints of that place, mapped by coachRatingOffset.
 */
export function coachRatingOffsets(
	table: { clubId: number; position: number }[],
	tier: Tier,
): Map<number, number> {
	return new Map(
		table.map((row) => [
			row.clubId,
			coachRatingOffset({
				points: seedPoints({
					tier,
					position: row.position,
					clubs: table.length,
				}),
				tier,
			}),
		]),
	);
}

export type CalibrationReport = {
	lines: string[];
	exitCode: 0 | 1 | 3;
	// Ids of the gates behind the "→ FAIL (…)" line; empty on pass and on exit 1.
	failed: string[];
};

const TOP_ROWS = 6;
const DEFAULT_CLUB_RANK = 10;

const inRange = (v: number, [lo, hi]: readonly [number, number]) =>
	v >= lo && v <= hi;
const verdict = (ok: boolean) => (ok ? "PASS" : "FAIL");
const f = (v: number, d = 2) => v.toFixed(d);

function findClub(input: CalibrationReportInput, query: string) {
	const q = query.trim().toLowerCase();
	return input.clubs.find(
		(c) => c.name.toLowerCase() === q || String(c.apiId) === q,
	);
}

function squadsOf(
	input: Pick<
		CalibrationReportInput,
		"players" | "clubs" | "tier" | "strengthOffset"
	>,
	offsets: Record<Tier, number> = TIER_STRENGTH_OFFSET,
): Map<number, PlayerAttributes[]> {
	const squads = new Map<number, PlayerAttributes[]>();
	for (const c of input.clubs) squads.set(c.clubId, []);
	for (const a of computeTierAttributes(
		input.players,
		input.tier ?? 1,
		input.strengthOffset,
		offsets,
	)) {
		const list = squads.get(a.clubId);
		if (list) list.push(a);
		else squads.set(a.clubId, [a]);
	}
	return squads;
}

/**
 * Inputs of the match-model fit (calibration-fit.ts): the season the report simulates and the
 * real season's goals per match and points spread; without results those of the fixed target, null
 * when the league has none.
 */
export function calibrationFitInput(input: CalibrationReportInput): {
	season: SeasonInput & { tactics?: Map<number, Tactic> };
	target: { goalsPerMatch: number; pointsStd: number } | null;
} {
	const season = {
		fixtures: input.fixtures,
		squads: squadsOf(input),
		clubs: input.clubs,
		...(input.tactics ? { tactics: input.tactics } : {}),
	};
	const real =
		input.results.length > 0
			? leagueStats(input.results, input.clubs)
			: input.target;
	if (!real) return { season, target: null };
	return {
		season,
		target: { goalsPerMatch: real.goalsPerMatch, pointsStd: real.pointsStd },
	};
}

/**
 * Gate ranges of the league statistics: around the real league (or the fixed target), PRD ranges
 * without either.
 */
function gateRanges(real: CalibrationTarget, hasResults: boolean) {
	return {
		goals: leagueRange(
			hasResults ? real.goalsPerMatch : null,
			GOALS_TOLERANCE,
			GOALS_RANGE,
		),
		homeWin: leagueRange(
			hasResults ? real.homeWinPct : null,
			HOME_WIN_TOLERANCE_PP,
			HOME_WIN_PCT_RANGE,
		),
		draw: leagueRange(
			hasResults ? real.drawPct : null,
			DRAW_TOLERANCE_PP,
			DRAW_PCT_RANGE,
		),
		pointsStd: pointsStdRange(hasResults ? real.pointsStd : null),
	};
}

/**
 * λ of a club's best eleven with every player at TIRED_FITNESS against the same eleven fresh:
 * goals scored and conceded relative to fresh vs fresh, and the mean strength change.
 */
export function tiredElevenLambda(
	squad: PlayerAttributes[],
	tactic: Tactic,
	model: MatchModel,
): { scored: number; conceded: number; strengthDrop: number } {
	const slots = bestElevenFor(squad, tactic.formation);
	const share = fitnessShare(TIRED_FITNESS);
	const tiredSlots = slots.map((x) => ({
		role: x.role,
		player: x.player
			? { ...x.player, overall: x.player.overall * share }
			: null,
	}));
	const fresh = teamRatings(slots, tactic);
	const tired = teamRatings(tiredSlots, tactic);
	return {
		scored: Math.exp(model.strengthBeta * (tired.attack - fresh.attack)),
		conceded: Math.exp(model.strengthBeta * (fresh.defense - tired.defense)),
		strengthDrop:
			(tired.attack + tired.defense - fresh.attack - fresh.defense) / 2,
	};
}

export function buildCalibrationReport(
	input: CalibrationReportInput,
	opts: CalibrationReportOptions = {},
): CalibrationReport {
	const seasons = opts.seasons ?? 100;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const model = opts.model ?? input.model;
	if (opts.coachEffect && input.tier === undefined) {
		return {
			lines: [
				`--coach-effect needs the league tier — ${input.season} has none`,
			],
			exitCode: 1,
			failed: [],
		};
	}
	const realTable = leagueTable(input.results, input.clubs);
	const ratingOffsets =
		opts.coachEffect && input.tier !== undefined
			? coachRatingOffsets(realTable, input.tier)
			: undefined;
	const modelOpts = {
		...(model ? { model } : {}),
		...(opts.stateModel ? { stateModel: opts.stateModel } : {}),
		...(input.tactics ? { tactics: input.tactics } : {}),
		...(ratingOffsets ? { ratingOffsets } : {}),
		...(opts.engine ? { engine: opts.engine } : {}),
	};

	let lineupClub =
		opts.club !== undefined ? findClub(input, opts.club) : undefined;
	if (opts.club !== undefined && !lineupClub) {
		return {
			lines: [`Unknown club: ${opts.club}`],
			exitCode: 1,
			failed: [],
		};
	}

	const squads = squadsOf(input);

	const ranking = input.clubs
		.map((c) => ({
			...c,
			strength: clubStrength(squads.get(c.clubId) ?? []),
		}))
		.sort((a, b) => b.strength - a.strength || a.name.localeCompare(b.name));
	if (!lineupClub) {
		lineupClub = ranking[Math.min(DEFAULT_CLUB_RANK, ranking.length) - 1];
	}

	const target = input.results.length === 0 ? input.target : undefined;
	const real: LeagueStats = {
		...leagueStats(input.results, input.clubs),
		...(target
			? {
					...target,
					awayWinPct: 100 - target.homeWinPct - target.drawPct,
					// The target says nothing about the rest: printed as "—".
					championPoints: Number.NaN,
					lastPoints: Number.NaN,
					yellowsPerMatch: Number.NaN,
					redsPerMatch: Number.NaN,
				}
			: {}),
	};
	// Real cards come from player counters (substitutes included), per match with a result.
	if (input.results.length > 0) {
		let yellows = 0;
		let reds = 0;
		for (const p of input.players) {
			yellows += p.counters.yellowCards;
			reds += p.counters.redCards + p.counters.yellowRedCards;
		}
		real.yellowsPerMatch = yellows / input.results.length;
		real.redsPerMatch = reds / input.results.length;
	}
	const {
		goals: goalsRange,
		homeWin: homeWinRange,
		draw: drawRange,
		pointsStd: stdRange,
	} = gateRanges(real, input.results.length > 0 || target !== undefined);
	const seasonInput: SeasonInput = {
		fixtures: input.fixtures,
		squads,
		clubs: input.clubs,
	};

	const t0 = now();
	const sim = simulateSeasons(seasonInput, seasons, seed, modelOpts);
	const elapsed = now() - t0;

	const failed: string[] = [];
	const gate = (name: string, ok: boolean) => {
		if (!ok) failed.push(name);
		return verdict(ok);
	};
	const s: LeagueStats = sim.stats;
	const row = (
		label: string,
		simV: number,
		realV: number,
		range: string,
		pf: string,
		d = 2,
	) =>
		`${label.padEnd(18)} ${f(simV, d).padStart(7)} ${(Number.isNaN(realV) ? "—" : f(realV, d)).padStart(7)} ${range.padStart(11)} ${pf}`;

	const lines = [
		`kalibracja ${input.season}: sezonów ${seasons}, seed ${seed}, ${Math.round(elapsed)} ms (${f(seasons > 0 ? elapsed / seasons : 0, 1)} ms/sezon), kluby ${input.clubs.length}`,
		...(ratingOffsets
			? [
					`efekt trenera (poziom ${input.tier}, punkty startu kariery): przesunięcia ${f(Math.min(...ratingOffsets.values()), 3)}…${f(Math.max(...ratingOffsets.values()), 3)}, maxRating ${COACH_EFFECT.maxRating}`,
				]
			: []),
		`${"metryka".padEnd(18)} ${"sim".padStart(7)} ${(target ? "cel" : "real").padStart(7)} ${"zakres".padStart(11)} wynik`,
		row(
			"gole/mecz",
			s.goalsPerMatch,
			real.goalsPerMatch,
			`${goalsRange[0]}–${goalsRange[1]}`,
			gate("goalsPerMatch", inRange(s.goalsPerMatch, goalsRange)),
		),
		row(
			"wygrane gosp. %",
			s.homeWinPct,
			real.homeWinPct,
			`${homeWinRange[0]}–${homeWinRange[1]}`,
			gate("homeWinPct", inRange(s.homeWinPct, homeWinRange)),
			1,
		),
		row(
			"remisy %",
			s.drawPct,
			real.drawPct,
			`${drawRange[0]}–${drawRange[1]}`,
			gate("drawPct", inRange(s.drawPct, drawRange)),
			1,
		),
		row("wygrane gości %", s.awayWinPct, real.awayWinPct, "", "info", 1),
		row(
			"odch. std pkt",
			s.pointsStd,
			real.pointsStd,
			target ? "—" : `${stdRange[0]}–${stdRange[1]}`,
			target ? "info" : gate("pointsStd", inRange(s.pointsStd, stdRange)),
			1,
		),
		row(
			"żółte/mecz",
			s.yellowsPerMatch,
			real.yellowsPerMatch,
			`${YELLOWS_PER_MATCH_RANGE[0]}–${YELLOWS_PER_MATCH_RANGE[1]}`,
			gate(
				"yellowsPerMatch",
				inRange(s.yellowsPerMatch, YELLOWS_PER_MATCH_RANGE),
			),
		),
		row("czerwone/mecz", s.redsPerMatch, real.redsPerMatch, "", "info", 3),
		row(
			"kontuzje/mecz",
			s.injuriesPerMatch,
			INJURIES_PER_MATCH_BASELINE,
			`${INJURIES_PER_MATCH_RANGE[0]}–${INJURIES_PER_MATCH_RANGE[1]}`,
			gate(
				"injuriesPerMatch",
				inRange(s.injuriesPerMatch, INJURIES_PER_MATCH_RANGE),
			),
			3,
		),
		row("kontuzjowani/klub", s.injuredPerClub, Number.NaN, "", "info", 2),
		row("pauzy/klub/sezon", s.suspensionsPerClub, Number.NaN, "", "info", 2),
		row(
			"kondycja 11",
			s.avgLineupFitness,
			Number.NaN,
			`${LINEUP_FITNESS_RANGE[0]}–${LINEUP_FITNESS_RANGE[1]}`,
			gate(
				"avgLineupFitness",
				inRange(s.avgLineupFitness, LINEUP_FITNESS_RANGE),
			),
			1,
		),
		row("mistrz pkt", s.championPoints, real.championPoints, "", "info", 1),
		row("ostatni pkt", s.lastPoints, real.lastPoints, "", "info", 1),
		`top ${TOP_ROWS} wg siły: ${"klub".padEnd(20)} siła  śr.msc  mistrz%  top4%  real`,
	];

	const mean = (xs: number[]) =>
		xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
	const pct = (xs: number[], pred: (p: number) => boolean) =>
		xs.length ? (xs.filter(pred).length / xs.length) * 100 : 0;
	const realPos = new Map(realTable.map((t) => [t.clubId, t.position]));
	for (const [i, c] of ranking.slice(0, TOP_ROWS).entries()) {
		const pos = sim.positions.get(c.clubId) ?? [];
		lines.push(
			`${String(i + 1).padStart(2)}. ${c.name.slice(0, 22).padEnd(22)} ${f(c.strength, 1).padStart(6)} ${f(mean(pos), 1).padStart(6)} ${f(
				pct(pos, (p) => p === 1),
				0,
			).padStart(8)} ${f(
				pct(pos, (p) => p <= 4),
				0,
			).padStart(6)} ${String(realPos.get(c.clubId) ?? "-").padStart(5)}`,
		);
	}
	const rho = spearman(
		ranking.map((c) => -c.strength),
		ranking.map((c) => mean(sim.positions.get(c.clubId) ?? [])),
	);
	lines.push(`Spearman(siła, śr. miejsce sim) = ${f(rho)} (info)`);
	if (lineupClub) {
		const tired = tiredElevenLambda(
			squads.get(lineupClub.clubId) ?? [],
			input.tactics?.get(lineupClub.clubId) ?? DEFAULT_TACTIC,
			model ?? MATCH_MODEL,
		);
		lines.push(
			`λ 11 przy kondycji ${TIRED_FITNESS}% vs 100% (${lineupClub.name.slice(0, 22)}): strzelone ×${f(tired.scored)}, stracone ×${f(tired.conceded)}, siła ${f(tired.strengthDrop, 1)} pkt (info)`,
		);
	}

	if (lineupClub) {
		const club = lineupClub;
		const variants: [string, "lineup-weakened" | "lineup-reserve"][] = [
			["osłabiona 11 (bez 3 najlepszych)", "lineup-weakened"],
			["rezerwowa 11", "lineup-reserve"],
		];
		lines.push(`test składu: ${club.name}, najlepsza 11 kontra`);
		for (const [label, name] of variants) {
			const picker =
				name === "lineup-weakened"
					? (sq: PlayerAttributes[], round: number, tactic: Tactic) =>
							weakenedEleven(sq, round, tactic)
					: (sq: PlayerAttributes[], round: number, tactic: Tactic) =>
							reserveEleven(sq, round, tactic);
			const e = lineupEffect(
				seasonInput,
				club.clubId,
				picker,
				seasons,
				seed,
				modelOpts,
			);
			lines.push(
				`  ${label.padEnd(33)} pkt ${f(e.bestPoints, 1)} vs ${f(e.variantPoints, 1)}, różnica ${f(e.diff, 1)}, 2·SE ${f(2 * e.se, 1)} ${gate(name, e.diff > 2 * e.se)}`,
			);
		}
	}

	if (lineupClub) {
		const clubId = lineupClub.clubId;
		const matchesPerSeason = input.fixtures.filter(
			(x) => x.homeClubId === clubId || x.awayClubId === clubId,
		).length;
		const goalsOf = (tactic: Tactic) => {
			const r = simulateSeasons(seasonInput, seasons, seed, {
				...modelOpts,
				tactics: new Map([...(input.tactics ?? []), [clubId, tactic]]),
			});
			const per = (m: Map<number, number[]>) =>
				matchesPerSeason > 0 ? mean(m.get(clubId) ?? []) / matchesPerSeason : 0;
			return `${f(per(r.goalsFor))}/${f(per(r.goalsAgainst))}`;
		};
		const compare = (label: string, a: [string, Tactic], b: [string, Tactic]) =>
			`  ${label.padEnd(28)} gole ${goalsOf(a[1])} vs ${goalsOf(b[1])} na mecz (${a[0]} vs ${b[0]}, strzelone/stracone)`;
		lines.push(
			compare(
				"styl ofensywny vs defensywny",
				["ofens.", { ...DEFAULT_TACTIC, style: "attacking" }],
				["defens.", { ...DEFAULT_TACTIC, style: "defensive" }],
			),
			compare(
				"formacja 4-3-3 vs 5-3-2",
				["4-3-3", { ...DEFAULT_TACTIC, formation: "4-3-3" }],
				["5-3-2", { ...DEFAULT_TACTIC, formation: "5-3-2" }],
			),
		);
	}

	lines.push(failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`);
	return { lines, exitCode: failed.length === 0 ? 0 : 3, failed };
}

/** Target share of promoted clubs going straight back down, per cent (inclusive). */
export const PROMOTED_RELEGATION_RANGE: readonly [number, number] = [25, 35];

/** One league of the career world; `results` empty = no real table (the pool groups). */
export type PromotionLeague = Omit<
	CalibrationReportInput,
	"season" | "tier"
> & {
	leagueApiId: CareerLeagueId;
	tier: Tier;
};

export type PromotionReportInput = {
	/** Label printed in the header, e.g. "2024". */
	season: string;
	leagues: PromotionLeague[];
	/** One club per player of the world, as in the game (worldSquads); missing = every squad row. */
	clubOf?: Map<number, number>;
};

export type PromotionReportOptions = {
	seasons?: number;
	seed?: number;
	now?: () => number;
	offsets?: Record<Tier, number>;
	/** How matches are played (SeasonOptions.engine); missing = the event engine. */
	engine?: SeasonEngine;
};

export type PromotionBoundary = {
	upper: CareerLeagueId;
	lower: CareerLeagueId[];
	/** Clubs of the upper league's real table replaced by the promoted ones. */
	relegated: number[];
	/** Promoted clubs from the real tables; null when drawn per season (a league without results). */
	promoted: number[] | null;
	/** Mean share of the promoted clubs relegated again, per cent. */
	rate: number;
	/** 95% confidence interval of `rate` (simulation noise). */
	ci: [number, number];
};

export type PromotionReport = CalibrationReport & {
	boundaries: PromotionBoundary[];
};

/** Upper league and the leagues promoting into it. */
const PROMOTION_BOUNDARIES: [CareerLeagueId, CareerLeagueId[]][] = [
	[39, [40]],
	[40, [41]],
	[41, [42]],
	[42, [900001, 900002]],
];

/**
 * Clubs a league sends up from a final table (champion first): the direct places and, with a
 * playoff, its best placed club.
 */
function promotedFrom(leagueApiId: CareerLeagueId, table: number[]): number[] {
	const { promoted, playoff } = CAREER_RULES[leagueApiId];
	const up = table.slice(0, promoted);
	const best = playoff ? table[playoff[0] - 1] : undefined;
	return best === undefined ? up : [...up, best];
}

const tableIds = (
	results: FixtureResult[],
	clubs: PromotionLeague["clubs"],
): number[] => leagueTable(results, clubs).map((r) => r.clubId);

/**
 * `seasons` seasons of the upper league with its real relegated clubs replaced by the clubs
 * promoted from below (the i-th takes the fixtures of the i-th). A lower league with results sends
 * up the clubs of its real table; one without results is simulated anew for every season.
 */
function simulateBoundary(
	upper: PromotionLeague,
	lower: PromotionLeague[],
	squads: Map<CareerLeagueId, Map<number, PlayerAttributes[]>>,
	seasons: number,
	seed: number,
	engine?: SeasonEngine,
): PromotionBoundary {
	const down = CAREER_RULES[upper.leagueApiId].relegated;
	if (upper.results.length === 0) {
		throw new Error(`promotion: league ${upper.leagueApiId} has no results`);
	}
	const relegated = tableIds(upper.results, upper.clubs).slice(-down);
	const squadsOfLeague = (l: PromotionLeague) =>
		squads.get(l.leagueApiId) ?? new Map<number, PlayerAttributes[]>();
	const merged = new Map(squadsOfLeague(upper));
	const tactics = new Map(upper.tactics);
	const clubs = new Map(upper.clubs.map((c) => [c.clubId, c]));
	for (const l of lower) {
		for (const [clubId, squad] of squadsOfLeague(l)) merged.set(clubId, squad);
		for (const [clubId, tactic] of l.tactics ?? []) tactics.set(clubId, tactic);
		for (const c of l.clubs) clubs.set(c.clubId, c);
	}
	const sources = lower.map((l) => ({
		league: l,
		fixed:
			l.results.length > 0
				? promotedFrom(l.leagueApiId, tableIds(l.results, l.clubs))
				: null,
		rng: createRng(deriveSeed(seed, l.leagueApiId)),
		opts: {
			...(l.model ? { model: l.model } : {}),
			...(l.tactics ? { tactics: l.tactics } : {}),
			...(engine ? { engine } : {}),
		},
	}));
	const rng = createRng(seed);
	const shares: number[] = [];
	for (let i = 0; i < seasons; i++) {
		const promoted = sources.flatMap(
			(s) =>
				s.fixed ??
				promotedFrom(
					s.league.leagueApiId,
					tableIds(
						simulateSeason(
							s.league.fixtures,
							squadsOfLeague(s.league),
							s.rng,
							s.opts,
						),
						s.league.clubs,
					),
				),
		);
		if (promoted.length !== down) {
			throw new Error(
				`promotion: ${promoted.length} clubs promoted into league ${upper.leagueApiId}, ${down} relegated`,
			);
		}
		const swap = new Map(relegated.map((id, k) => [id, promoted[k] as number]));
		const place = (clubId: number) => swap.get(clubId) ?? clubId;
		const results = simulateSeason(
			upper.fixtures.map((x) => ({
				round: x.round,
				homeClubId: place(x.homeClubId),
				awayClubId: place(x.awayClubId),
			})),
			merged,
			rng,
			{
				...(upper.model ? { model: upper.model } : {}),
				tactics,
				...(engine ? { engine } : {}),
			},
		);
		const bottom = new Set(
			tableIds(
				results,
				upper.clubs.map((c) => clubs.get(place(c.clubId)) ?? c),
			).slice(-down),
		);
		shares.push((promoted.filter((id) => bottom.has(id)).length / down) * 100);
	}
	const rate = shares.reduce((s, x) => s + x, 0) / seasons;
	const variance =
		seasons > 1
			? shares.reduce((s, x) => s + (x - rate) ** 2, 0) / (seasons - 1)
			: 0;
	const half = 1.96 * Math.sqrt(variance / seasons);
	return {
		upper: upper.leagueApiId,
		lower: lower.map((l) => l.leagueApiId),
		relegated,
		promoted: sources.every((s) => s.fixed)
			? sources.flatMap((s) => s.fixed ?? [])
			: null,
		rate,
		ci: [Math.max(0, rate - half), Math.min(100, rate + half)],
	};
}

/** Statistics, strength-vs-table rho and failed gates of a league's own season. */
function leagueMeasure(
	league: PromotionLeague,
	offsets: Record<Tier, number>,
	seasons: number,
	seed: number,
	engine?: SeasonEngine,
) {
	const squads = squadsOf(league, offsets);
	const { stats } = simulateSeasons(
		{ fixtures: league.fixtures, squads, clubs: league.clubs },
		seasons,
		seed,
		{
			...(league.model ? { model: league.model } : {}),
			...(league.tactics ? { tactics: league.tactics } : {}),
			...(engine ? { engine } : {}),
		},
	);
	const real = leagueStats(league.results, league.clubs);
	const ranges = gateRanges(real, true);
	const { rho } = compareStrengthToTable(
		league.clubs.map((c) => ({
			clubId: c.clubId,
			strength: clubStrength(squads.get(c.clubId) ?? []),
		})),
		leagueTable(league.results, league.clubs),
	);
	const failed = [
		inRange(stats.goalsPerMatch, ranges.goals) ? "" : "goalsPerMatch",
		inRange(stats.homeWinPct, ranges.homeWin) ? "" : "homeWinPct",
		inRange(stats.drawPct, ranges.draw) ? "" : "drawPct",
		inRange(stats.pointsStd, ranges.pointsStd) ? "" : "pointsStd",
	].filter(Boolean);
	return { stats, rho, failed };
}

/**
 * The strength offset on one screen: per boundary the share of promoted clubs relegated again
 * (target PROMOTED_RELEGATION_RANGE) and per league with results its own season without and with
 * the offset. Exit 3 when a boundary misses the target or a league fails a gate with the offset.
 */
export function buildPromotionReport(
	input: PromotionReportInput,
	opts: PromotionReportOptions = {},
): PromotionReport {
	const seasons = opts.seasons ?? 100;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const offsets = opts.offsets ?? TIER_STRENGTH_OFFSET;
	const t0 = now();

	const leagueOf = (id: CareerLeagueId): PromotionLeague => {
		const found = input.leagues.find((l) => l.leagueApiId === id);
		if (!found) throw new Error(`promotion: league ${id} is missing`);
		return found;
	};
	// The game's squads: attributes from the whole source competition, then one club per player.
	const squads = new Map(
		input.leagues.map((l) => [
			l.leagueApiId,
			new Map(
				[...squadsOf(l, offsets)].map(([clubId, squad]) => [
					clubId,
					input.clubOf
						? squad.filter((p) => input.clubOf?.get(p.playerId) === clubId)
						: squad,
				]),
			),
		]),
	);

	const failed: string[] = [];
	const boundaries: PromotionBoundary[] = [];
	const boundaryLines: string[] = [];
	for (const [upperId, lowerIds] of PROMOTION_BOUNDARIES) {
		const upper = leagueOf(upperId);
		const lower = lowerIds.map(leagueOf);
		const b = simulateBoundary(
			upper,
			lower,
			squads,
			seasons,
			seed,
			opts.engine,
		);
		boundaries.push(b);
		const lowerTier = lower[0]?.tier ?? upper.tier;
		const name = `${upper.tier}↔${lowerTier}`;
		const ok = inRange(b.rate, PROMOTED_RELEGATION_RANGE);
		if (!ok) failed.push(name);
		boundaryLines.push(
			`${name.padEnd(8)} ${`${upperId}←${lowerIds.join("+")}`.padEnd(17)} ${`${offsets[upper.tier]}→${offsets[lowerTier]}`.padStart(7)} ${String(offsets[lowerTier] - offsets[upper.tier]).padStart(4)} ${f(b.rate, 1).padStart(8)} ${`${f(b.ci[0], 1)}–${f(b.ci[1], 1)}`.padStart(11)} ${verdict(ok)}`,
		);
	}

	const none: Record<Tier, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
	const leagueLines: string[] = [];
	for (const l of input.leagues) {
		if (l.results.length === 0) continue;
		const before = leagueMeasure(l, none, seasons, seed, opts.engine);
		const after = leagueMeasure(l, offsets, seasons, seed, opts.engine);
		for (const gate of after.failed) failed.push(`${l.leagueApiId} ${gate}`);
		const pair = (a: number, b: number, d: number) =>
			`${f(a, d)}→${f(b, d)}`.padStart(11);
		const result = (m: { failed: string[] }) =>
			m.failed.length === 0 ? "PASS" : `FAIL(${m.failed.join(",")})`;
		leagueLines.push(
			`${String(l.leagueApiId).padEnd(6)} ${pair(before.stats.goalsPerMatch, after.stats.goalsPerMatch, 2)} ${pair(before.stats.homeWinPct, after.stats.homeWinPct, 1)} ${pair(before.stats.drawPct, after.stats.drawPct, 1)} ${pair(before.stats.pointsStd, after.stats.pointsStd, 1)} ${pair(before.rho, after.rho, 2)} ${result(before)} → ${result(after)}`,
		);
	}

	const lines = [
		`beniaminkowie ${input.season}: sezonów ${seasons}, seed ${seed}, ${Math.round(now() - t0)} ms, cel spadków ${PROMOTED_RELEGATION_RANGE[0]}–${PROMOTED_RELEGATION_RANGE[1]}%`,
		`${"granica".padEnd(8)} ${"ligi".padEnd(17)} ${"offset".padStart(7)} ${"Δ".padStart(4)} ${"spadki %".padStart(8)} ${"95% CI".padStart(11)} wynik`,
		...boundaryLines,
		"liga bez beniaminków, bez offsetu → z offsetem (rho: siła vs realna tabela)",
		`${"liga".padEnd(6)} ${"gole/mecz".padStart(11)} ${"gosp. %".padStart(11)} ${"remisy %".padStart(11)} ${"std pkt".padStart(11)} ${"rho".padStart(11)} bramki`,
		...leagueLines,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return { lines, exitCode: failed.length === 0 ? 0 : 3, failed, boundaries };
}
