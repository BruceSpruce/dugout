// Live-match calibration: live matches with the AI coach on both sides on real squads, against the
// kickoff (batch) score and the PRD ranges; player statistics and ratings against PL data.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes, PlayerInput, Position } from "./attributes";
import {
	DRAW_PCT_RANGE,
	GOALS_RANGE,
	HOME_WIN_PCT_RANGE,
	leagueRange,
} from "./calibration-report";
import type { FixtureResult } from "./club-strength";
import {
	aiLiveTeam,
	deriveSeed,
	LIVE_MODEL,
	type LiveModel,
	playLive,
} from "./live-match";
import { simulateMatchRatings } from "./match";
import { MATCH_STAT_KEYS, type MatchStatKey } from "./match-events";
import { RATING_MODEL } from "./match-rating";
import { createRng } from "./rng";
import { leagueStats, type SeasonFixture } from "./season";
import {
	DEFAULT_TACTIC,
	FORMATIONS,
	type Tactic,
	teamRatings,
} from "./tactics";
import { computeTierAttributes, type Tier } from "./tier-strength";

export type LiveCalibrationInput = {
	/** Label printed in the header, e.g. "39/2024". */
	season: string;
	/** The gates of statistics and ratings apply only to GATED_LEAGUE; missing = not gated. */
	leagueApiId?: number;
	/** Career tier of the league (strength offset); missing = 1. */
	tier?: Tier;
	/** The league's own strength offset (CareerLeague.strengthOffset); missing = 0. */
	strengthOffset?: number;
	players: PlayerInput[];
	clubs: { clubId: number; name: string }[];
	fixtures: SeasonFixture[];
	/** Real results of the league: the goals gate is the real value ± LIVE_GOALS_TOLERANCE. */
	results?: FixtureResult[];
	/** Tactic per club id (coach formations); missing = DEFAULT_TACTIC. */
	tactics?: Map<number, Tactic>;
};

/** Goals gate around the real league value (decision of 2026-12-02); calibration:report keeps ± 0.2. */
const LIVE_GOALS_TOLERANCE = 0.6;

/** League whose real data the targets below come from. */
const GATED_LEAGUE = 39;

/** Per match, both sides (PL 2024). */
const STAT_TARGETS = {
	shots: 19.6,
	shotsOn: 9.7,
	passes: 926,
	keyPasses: 21,
	tackles: 37,
	interceptions: 16.5,
	blocks: 7.6,
	duels: 207,
	dribbles: 34.6,
	dribblesOk: 16.9,
	fouls: 23.2,
	saves: 6.3,
	assists: 2.3,
} satisfies Partial<Record<MatchStatKey, number>>;
const STAT_TOLERANCE = 0.25;

const RATING_MEAN_RANGE = [6.7, 7.0] as const;
const RATING_SD_RANGE = [0.4, 0.6] as const;
/** % of ratings below 6.0 must be below this. */
const RATING_LOW_PCT_MAX = 5;
/** Largest difference between the mean ratings of two positions. */
const RATING_POSITION_SPREAD_MAX = 0.15;
/** Season mean per player (players with SEASON_MINUTES or more). */
const RATING_SEASON_SD_RANGE = [0.12, 0.3] as const;
const SEASON_MINUTES = 900;

const POSITIONS: readonly Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];

type Spread = { n: number; mean: number; sd: number };

/** Ratings of the players with at least RATING_MODEL.minMinutes minutes. */
export type RatingStats = {
	all: Spread;
	/** Percentiles 5, 50, 95. */
	percentiles: [number, number, number];
	lowPct: number;
	positions: Record<Position, Spread>;
	/** Largest difference between the means of two positions. */
	positionSpread: number;
	/** Best rating of a match: mean, and % of matches where it is the top of the scale. */
	bestMean: number;
	bestAtMaxPct: number;
	/** Season means of the players: sd averaged over the complete seasons; NaN without one. */
	seasons: number;
	seasonSd: number;
};

function spreadOf(values: number[]): Spread {
	const n = values.length;
	const mean = values.reduce((s, v) => s + v, 0) / n;
	const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
	return { n, mean, sd };
}

/** Collects the ratings match by match; every `seasonMatches` matches make one season. */
function ratingCollector(seasonMatches: number) {
	const all: number[] = [];
	const byPosition: Record<Position, number[]> = {
		Goalkeeper: [],
		Defender: [],
		Midfielder: [],
		Attacker: [],
	};
	const best: number[] = [];
	const seasonSds: number[] = [];
	let season = new Map<number, { minutes: number; ratings: number[] }>();
	let played = 0;
	return {
		match(
			players: { playerId: number; minutes: number; rating: number | null }[],
			positionOf: Map<number, Position>,
		) {
			let top = 0;
			for (const { playerId, minutes, rating } of players) {
				const s = season.get(playerId) ?? { minutes: 0, ratings: [] };
				season.set(playerId, s);
				s.minutes += minutes;
				if (rating === null) continue;
				s.ratings.push(rating);
				all.push(rating);
				const position = positionOf.get(playerId);
				if (position) byPosition[position].push(rating);
				top = Math.max(top, rating);
			}
			best.push(top);
			if (++played % seasonMatches === 0) {
				const means = [...season.values()]
					.filter((s) => s.minutes >= SEASON_MINUTES && s.ratings.length > 0)
					.map((s) => spreadOf(s.ratings).mean);
				seasonSds.push(spreadOf(means).sd);
				season = new Map();
			}
		},
		result(): RatingStats {
			const sorted = [...all].sort((a, b) => a - b);
			const at = (p: number) =>
				sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ??
				Number.NaN;
			const positions = {} as Record<Position, Spread>;
			for (const p of POSITIONS) positions[p] = spreadOf(byPosition[p]);
			const means = POSITIONS.map((p) => positions[p].mean);
			return {
				all: spreadOf(all),
				percentiles: [at(0.05), at(0.5), at(0.95)],
				lowPct: (all.filter((r) => r < 6).length / all.length) * 100,
				positions,
				positionSpread: Math.max(...means) - Math.min(...means),
				bestMean: spreadOf(best).mean,
				bestAtMaxPct:
					(best.filter((r) => r >= RATING_MODEL.max).length / best.length) *
					100,
				seasons: seasonSds.length,
				seasonSd: spreadOf(seasonSds).mean,
			};
		},
	};
}

export type LiveStats = {
	matches: number;
	goalsPerMatch: number;
	homeWinPct: number;
	drawPct: number;
	awayWinPct: number;
	subsPerMatch: number;
	yellowsPerMatch: number;
	redsPerMatch: number;
	injuriesPerMatch: number;
	/** Per match, both sides. */
	stats: Record<MatchStatKey, number>;
	ratings: RatingStats;
	/** The same matches scored once at kickoff by simulateMatchRatings (the batch model). */
	kickoff: { goalsPerMatch: number; homeWinPct: number; drawPct: number };
};

/** Plays `matches` live matches cycling through the fixtures, every player at freshState. */
export function liveStats(
	squads: Map<number, PlayerAttributes[]>,
	fixtures: SeasonFixture[],
	matches: number,
	seed: number,
	model: LiveModel = LIVE_MODEL,
	tactics?: Map<number, Tactic>,
): LiveStats {
	const counts = {
		goals: 0,
		home: 0,
		draw: 0,
		away: 0,
		subs: 0,
		yellows: 0,
		reds: 0,
		injuries: 0,
	};
	const k = { goals: 0, home: 0, draw: 0 };
	const sums = Object.fromEntries(
		MATCH_STAT_KEYS.map((key) => [key, 0]),
	) as Record<MatchStatKey, number>;
	const ratings = ratingCollector(Math.max(1, fixtures.length));
	const positionOf = new Map(
		[...squads.values()].flatMap((squad) =>
			squad.map((p) => [p.playerId, p.position] as const),
		),
	);
	const kickoffRng = createRng(deriveSeed(seed, 0xbeef));
	const teams = new Map(
		[...squads].map(([clubId, squad]) => [
			clubId,
			aiLiveTeam(
				clubId,
				squad,
				tactics?.get(clubId) ?? DEFAULT_TACTIC,
				model.benchSize,
			),
		]),
	);
	const n = fixtures.length > 0 ? matches : 0;
	for (let i = 0; i < n; i++) {
		const f = fixtures[i % fixtures.length];
		const home = f && teams.get(f.homeClubId);
		const away = f && teams.get(f.awayClubId);
		if (!home || !away) continue;
		const r = playLive(
			{ round: 1, userSide: null, home, away, states: {} },
			deriveSeed(seed, i),
			[],
			90,
			model,
		);
		counts.goals += r.score.home + r.score.away;
		if (r.score.home > r.score.away) counts.home++;
		else if (r.score.home === r.score.away) counts.draw++;
		else counts.away++;
		for (const e of r.events) {
			if (e.kind === "sub") counts.subs++;
			if (e.kind === "yellow") counts.yellows++;
			if (e.kind === "red" || e.kind === "second-yellow") counts.reds++;
			if (e.kind === "injury") counts.injuries++;
		}
		for (const key of MATCH_STAT_KEYS) {
			sums[key] += r.stats.home[key] + r.stats.away[key];
		}
		ratings.match(r.outcome?.players ?? [], positionOf);
		const slots = (t: typeof home) =>
			FORMATIONS[t.tactic.formation].map((role, j) => ({
				role,
				player: t.eleven[j] ?? null,
			}));
		const ko = simulateMatchRatings(
			teamRatings(slots(home), home.tactic),
			teamRatings(slots(away), away.tactic),
			kickoffRng,
			model.match,
		);
		k.goals += ko.homeGoals + ko.awayGoals;
		if (ko.homeGoals > ko.awayGoals) k.home++;
		else if (ko.homeGoals === ko.awayGoals) k.draw++;
	}
	const per = (x: number) => (n > 0 ? x / n : 0);
	return {
		matches: n,
		goalsPerMatch: per(counts.goals),
		homeWinPct: per(counts.home) * 100,
		drawPct: per(counts.draw) * 100,
		awayWinPct: per(counts.away) * 100,
		subsPerMatch: per(counts.subs),
		yellowsPerMatch: per(counts.yellows),
		redsPerMatch: per(counts.reds),
		injuriesPerMatch: per(counts.injuries),
		stats: Object.fromEntries(
			MATCH_STAT_KEYS.map((key) => [key, per(sums[key])]),
		) as Record<MatchStatKey, number>,
		ratings: ratings.result(),
		kickoff: {
			goalsPerMatch: per(k.goals),
			homeWinPct: per(k.home) * 100,
			drawPct: per(k.draw) * 100,
		},
	};
}

export type LiveCalibrationReport = { lines: string[]; exitCode: 0 | 3 };

const inRange = (v: number, [lo, hi]: readonly [number, number]) =>
	v >= lo && v <= hi;
const f = (v: number, d = 2) => v.toFixed(d);

export function buildLiveCalibrationReport(
	input: LiveCalibrationInput,
	opts: {
		matches?: number;
		seed?: number;
		now?: () => number;
		model?: LiveModel;
	} = {},
): LiveCalibrationReport {
	const matches = opts.matches ?? 3800;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const model = opts.model ?? LIVE_MODEL;
	const squads = new Map<number, PlayerAttributes[]>();
	for (const c of input.clubs) squads.set(c.clubId, []);
	for (const a of computeTierAttributes(
		input.players,
		input.tier ?? 1,
		input.strengthOffset,
	)) {
		const list = squads.get(a.clubId);
		if (list) list.push(a);
		else squads.set(a.clubId, [a]);
	}
	const t0 = now();
	const s = liveStats(
		squads,
		input.fixtures,
		matches,
		seed,
		model,
		input.tactics,
	);
	const elapsed = now() - t0;
	const failed: string[] = [];
	const gate = (name: string, ok: boolean) => {
		if (!ok) failed.push(name);
		return ok ? "PASS" : "FAIL";
	};
	const row = (
		label: string,
		live: number,
		kickoff: number,
		range: string,
		pf: string,
		d = 2,
	) =>
		`${label.padEnd(18)} ${f(live, d).padStart(7)} ${(Number.isNaN(kickoff) ? "—" : f(kickoff, d)).padStart(8)} ${range.padStart(9)} ${pf}`;
	const gated = input.leagueApiId === GATED_LEAGUE;
	/** A metric with a target: a gate for GATED_LEAGUE, information for the others. */
	const target = (
		name: string,
		label: string,
		value: number,
		range: string,
		ok: boolean,
		d = 2,
	) =>
		row(
			label,
			value,
			Number.NaN,
			gated ? range : "",
			gated && !Number.isNaN(value) ? gate(name, ok) : "info",
			d,
		);
	const band = ([lo, hi]: readonly [number, number]) => `${lo}–${hi}`;
	const rating = s.ratings;
	const real = input.results?.length
		? leagueStats(input.results, input.clubs).goalsPerMatch
		: null;
	const goalsRange = leagueRange(real, LIVE_GOALS_TOLERANCE, GOALS_RANGE);
	const lines = [
		`kalibracja live ${input.season}: meczów ${s.matches}, seed ${seed}, ${Math.round(elapsed)} ms, AI po obu stronach, freshState`,
		`${"metryka".padEnd(18)} ${"live".padStart(7)} ${"kickoff".padStart(8)} ${"PRD".padStart(9)} wynik`,
		row(
			"gole/mecz",
			s.goalsPerMatch,
			s.kickoff.goalsPerMatch,
			band(goalsRange),
			gate("goalsPerMatch", inRange(s.goalsPerMatch, goalsRange)),
		),
		row(
			"wygrane gosp. %",
			s.homeWinPct,
			s.kickoff.homeWinPct,
			`${HOME_WIN_PCT_RANGE[0]}–${HOME_WIN_PCT_RANGE[1]}`,
			gate("homeWinPct", inRange(s.homeWinPct, HOME_WIN_PCT_RANGE)),
			1,
		),
		row(
			"remisy %",
			s.drawPct,
			s.kickoff.drawPct,
			`${DRAW_PCT_RANGE[0]}–${DRAW_PCT_RANGE[1]}`,
			gate("drawPct", inRange(s.drawPct, DRAW_PCT_RANGE)),
			1,
		),
		row("wygrane gości %", s.awayWinPct, Number.NaN, "", "info", 1),
		row("zmiany/mecz", s.subsPerMatch, Number.NaN, "", "info", 2),
		row("żółte/mecz", s.yellowsPerMatch, Number.NaN, "", "info", 2),
		row("czerwone/mecz", s.redsPerMatch, Number.NaN, "", "info", 3),
		row("kontuzje/mecz", s.injuriesPerMatch, Number.NaN, "", "info", 2),
		`statystyki na mecz (obie drużyny), cel = PL 2024 ±${STAT_TOLERANCE * 100}%:`,
		...MATCH_STAT_KEYS.map((key) => {
			const value = s.stats[key];
			const goal = (STAT_TARGETS as Partial<Record<MatchStatKey, number>>)[key];
			return goal === undefined
				? row(key, value, Number.NaN, "", "info")
				: target(
						key,
						key,
						value,
						String(goal),
						Math.abs(value / goal - 1) <= STAT_TOLERANCE,
					);
		}),
		`oceny (≥ ${RATING_MODEL.minMinutes} min z 90): ${rating.all.n}, pct 5/50/95 ${rating.percentiles.map((v) => f(v, 1)).join("/")}`,
		target(
			"ratingMean",
			"średnia",
			rating.all.mean,
			band(RATING_MEAN_RANGE),
			inRange(rating.all.mean, RATING_MEAN_RANGE),
		),
		target(
			"ratingSd",
			"sd",
			rating.all.sd,
			band(RATING_SD_RANGE),
			inRange(rating.all.sd, RATING_SD_RANGE),
		),
		target(
			"ratingLowPct",
			"poniżej 6.0 %",
			rating.lowPct,
			`<${RATING_LOW_PCT_MAX}`,
			rating.lowPct < RATING_LOW_PCT_MAX,
		),
		target(
			"ratingPositionSpread",
			"różnica pozycji",
			rating.positionSpread,
			`≤${RATING_POSITION_SPREAD_MAX}`,
			rating.positionSpread <= RATING_POSITION_SPREAD_MAX,
		),
		target(
			"ratingSeasonSd",
			"sd śr. sezonu",
			rating.seasonSd,
			band(RATING_SEASON_SD_RANGE),
			inRange(rating.seasonSd, RATING_SEASON_SD_RANGE),
		),
		...POSITIONS.map(
			(p) =>
				`  ${p.padEnd(16)} ${f(rating.positions[p].mean).padStart(7)} sd ${f(rating.positions[p].sd)}`,
		),
		`najwyższa ocena meczu: średnio ${f(rating.bestMean)}, równa ${RATING_MODEL.max} w ${f(rating.bestAtMaxPct, 1)}% meczów; pełnych sezonów ${rating.seasons}, średnie graczy ≥ ${SEASON_MINUTES} min`,
		`LIVE_MODEL: kondycja −${model.state.fitnessCost} pkt/90 (wartość × kondycja żywa/startowa), zmiany AI od ${model.aiSubFrom}' co ≥${model.aiSubGap} min, maks. ${model.aiFatigueSubs} (+kontuzje, limit ${model.maxSubs}), ławka ${model.benchSize}`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return { lines, exitCode: failed.length === 0 ? 0 : 3 };
}
