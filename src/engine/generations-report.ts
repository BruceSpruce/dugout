// Generations balance report: the career world chained over 20 seasons as in the transfers report,
// variant A as the game was without generations (AI coaches' paid training and transfers, fixed set
// of players) and B with them (generations.ts: retirements, academy players and potentials). Prints
// per season the level and age of the best elevens and the transfers, and gates that a long career
// keeps its level, age, market and balance. A world of several countries also gets informational lines
// (no gate): the best elevens per country and tier and the transfers across the border.
// The runs are simulateTrainingRun with `transfers`, so its proxies hold (see transfers-report.ts);
// nobody is injured in the summer, and rated appearances are those of the league matches.
// With --background instead the leagues outside the market and the European pool (background-world.ts):
// variant A gives every academy the potentials of its tier, B those of the club's standing
// (academyShift); gates on B that every league and the pool keep their level, the differences between
// their clubs, their age and their squad sizes.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	type BackgroundInput,
	type BackgroundRun,
	type BackgroundSeason,
	simulateBackgroundRun,
} from "./background-world";
import { spearman } from "./club-strength";
import {
	type DevelopmentReportInput,
	POINTS_STD_MARGIN,
	POINTS_STD_MAX,
} from "./development-report";
import { GENERATIONS } from "./generations";
import type { SeasonEngine } from "./season";
import {
	runSeedOf,
	simulateTrainingRun,
	summarizeTrainingReport,
	type TierGenerations,
	type TierSquads,
	type TierTransfers,
	type TrainingReportOptions,
	type TrainingRun,
} from "./training-report";
import { TRANSFERS } from "./transfers";
import {
	borderLine,
	countriesOf,
	requestsLine,
	TRANSFERS_PER_COACH_RANGE,
	transfersPerCoachOf,
} from "./transfers-report";

/** The level, age and market gates look at this many last seasons. */
export const LAST_SEASONS = 5;
/** Gate: mean overall of the best elevens per tier in the last seasons within +- this of season 1. */
export const LEVEL_MARGIN = 4;
/** Gate: mean age of the best elevens per tier in the last seasons within this range. */
export const ELEVEN_AGE_RANGE = { min: 24, max: 29 } as const;
/** Gate: immediate relegations of promoted clubs in B at most A + this (percentage points). */
export const GENERATIONS_RELEGATION_MARGIN_PP = 3;

/** Gate: spread of the clubs' strength in the last seasons, as a share of that of season 1. */
export const SPREAD_SHARE_RANGE = { min: 0.6, max: 1.4 } as const;

export type GenerationsTierSummary = {
	tier: number;
	/** Mean overall of the best elevens of B in season 1 and in the last seasons. */
	levelFirst: number;
	levelLast: number;
	/** Standard deviation over the runs of the change of the level. */
	levelSpread: number;
	/** Mean age of the best elevens of B in season 1 and in the last seasons. */
	ageFirst: number;
	ageLast: number;
	pointsStdA: number;
	pointsStdB: number;
	/** Retired and joined players per club and summer. */
	retiredPerClub: number;
	joinedPerClub: number;
	/** Players up to GENERATIONS.prospectMaxAge per club by stars (1-5), start of the last season. */
	starsPerClub: number[];
	levelOk: boolean;
	ageOk: boolean;
	stdOk: boolean;
};

export type GenerationsReport = {
	lines: string[];
	exitCode: number;
	failed: string[];
	tiers: GenerationsTierSummary[];
	/** Purchases per AI coach and season (tiers 1-4): from season 2, and in the last seasons. */
	transfersPerCoach: number | null;
	transfersPerCoachLast: number | null;
	immediate: { a: number | null; b: number | null; ok: boolean };
	minBalanceAfterPay: number;
	squadSizes: { min: number; max: number; outOfBounds: number };
};

const f = (v: number | null, d = 1) => (v === null ? "—" : v.toFixed(d));
const verdict = (ok: boolean) => (ok ? "PASS" : "FAIL");
const signed = (v: number, d = 1) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
const spread = (xs: number[]) => {
	const m = mean(xs);
	return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

/**
 * Summary and gates of the runs of A and B (same seeds, same order). Gates (exit 1 on FAIL), all on
 * B: the level and the age of the best elevens per tier in the last LAST_SEASONS seasons
 * (LEVEL_MARGIN around season 1, ELEVEN_AGE_RANGE); transfers per AI coach and season (tiers 1-4
 * together) within TRANSFERS_PER_COACH_RANGE from season 2 and at least its minimum in the last
 * seasons; immediate relegations of promoted clubs at most A + GENERATIONS_RELEGATION_MARGIN_PP;
 * points std per tier as the development report; no balance below zero after paying; no summer or
 * window takes a squad out of the bounds of TRANSFERS.squad.
 */
export function summarizeGenerationsReport(
	runsA: TrainingRun[],
	runsB: TrainingRun[],
	opts: { seasons: number; runs: number; seed: number; ms: number },
): GenerationsReport {
	const { seasons } = opts;
	const lastFrom = Math.max(1, seasons - LAST_SEASONS + 1);
	// The measurements shared with the training report; its own gates and lines are not used.
	const base = summarizeTrainingReport(runsA, runsB, opts);
	const failed: string[] = [];

	/** Mean of a squad measure of a tier over the seasons from-to. */
	const squadsOf = (
		runs: readonly TrainingRun[],
		tier: number,
		pick: (t: TierSquads) => number,
		from: number,
		to = from,
	) =>
		mean(
			runs.flatMap((r) =>
				r.squads
					.slice(from - 1, to)
					.flat()
					.filter((t) => t.tier === tier)
					.map(pick),
			),
		);
	const level = (t: TierSquads) => t.elevenOverall;
	const age = (t: TierSquads) => t.elevenAge;

	const tiers = base.tiers.map((t): GenerationsTierSummary => {
		const { tier, stdOk, pointsStdA, pointsStdB } = t;
		const levelFirst = squadsOf(runsB, tier, level, 1);
		const levelLast = squadsOf(runsB, tier, level, lastFrom, seasons);
		const ageLast = squadsOf(runsB, tier, age, lastFrom, seasons);
		const levelOk = Math.abs(levelLast - levelFirst) <= LEVEL_MARGIN;
		const ageOk =
			ageLast >= ELEVEN_AGE_RANGE.min && ageLast <= ELEVEN_AGE_RANGE.max;
		if (!levelOk) failed.push(`siła poziom ${tier}`);
		if (!ageOk) failed.push(`wiek poziom ${tier}`);
		if (!stdOk) failed.push(`std pkt poziom ${tier}`);
		const summers = runsB.flatMap((r) =>
			r.generations.filter((g) => g.tier === tier),
		);
		const clubSummers = sum(summers.map((g) => g.clubs));
		const perClub = (pick: (g: TierGenerations) => number) =>
			clubSummers > 0 ? sum(summers.map(pick)) / clubSummers : 0;
		const clubs = sum(
			runsB.flatMap((r) =>
				(r.seasons[seasons - 1] ?? [])
					.filter((s) => s.tier === tier)
					.map((s) => s.clubs),
			),
		);
		return {
			tier,
			levelFirst,
			levelLast,
			levelSpread: spread(
				runsB.map(
					(r) =>
						squadsOf([r], tier, level, lastFrom, seasons) -
						squadsOf([r], tier, level, 1),
				),
			),
			ageFirst: squadsOf(runsB, tier, age, 1),
			ageLast,
			pointsStdA,
			pointsStdB,
			retiredPerClub: perClub((g) => g.retired),
			joinedPerClub: perClub((g) => g.joined),
			starsPerClub: [0, 1, 2, 3, 4].map((i) => {
				const players = sum(
					runsB.flatMap((r) =>
						(r.squads[seasons - 1] ?? [])
							.filter((s) => s.tier === tier)
							.map((s) => s.stars[i] ?? 0),
					),
				);
				return clubs > 0 ? players / clubs : 0;
			}),
			levelOk,
			ageOk,
			stdOk,
		};
	});

	const top = [1, 2, 3, 4];
	const { min, max } = TRANSFERS_PER_COACH_RANGE;
	const transfersPerCoach = transfersPerCoachOf(runsB, top, 2, seasons);
	const transfersPerCoachLast = transfersPerCoachOf(
		runsB,
		top,
		lastFrom,
		seasons,
	);
	const countOk =
		transfersPerCoach !== null &&
		transfersPerCoach >= min &&
		transfersPerCoach <= max;
	if (!countOk) failed.push("transfery na trenera");
	const aliveOk =
		transfersPerCoachLast !== null && transfersPerCoachLast >= min;
	if (!aliveOk) failed.push("transfery w ostatnich sezonach");

	const { a, b } = base.immediate;
	const immOk =
		a === null || b === null || b <= a + GENERATIONS_RELEGATION_MARGIN_PP;
	if (!immOk) failed.push("natychmiastowe spadki");
	const minBalance = Math.min(...runsB.map((r) => r.minBalanceAfterPay));
	const balanceOk = minBalance >= 0;
	if (!balanceOk) failed.push("saldo poniżej zera");
	const squadSizes = {
		min: Math.min(...runsB.map((r) => r.squadSizes.min)),
		max: Math.max(...runsB.map((r) => r.squadSizes.max)),
		outOfBounds: sum(runsB.map((r) => r.squadSizes.outOfBounds)),
	};
	const squadsOk = squadSizes.outOfBounds === 0;
	if (!squadsOk) failed.push("wielkość kadr");

	const seasonRows = Array.from({ length: seasons }, (_, i) => {
		const s = i + 1;
		const cells = (runs: TrainingRun[], pick: (t: TierSquads) => number) =>
			tiers
				.map((t) => f(squadsOf(runs, t.tier, pick, s)).padStart(5))
				.join(" ");
		const count = (runs: TrainingRun[]) =>
			f(transfersPerCoachOf(runs, top, s, s), 2).padStart(5);
		return `${String(s).padStart(4)} | ${cells(runsA, level)} | ${cells(runsB, level)} | ${cells(runsA, age)} | ${cells(runsB, age)} | ${count(runsA)} ${count(runsB)}`;
	});
	/** Best elevens of a country and tier over the seasons from-to. */
	const countryLevel = (
		runs: readonly TrainingRun[],
		country: string,
		tier: number,
		from: number,
		to = from,
	) =>
		mean(
			runs.flatMap((r) =>
				r.countries
					.filter(
						(c) =>
							c.country === country &&
							c.tier === tier &&
							c.season >= from &&
							c.season <= to,
					)
					.map((c) => c.elevenOverall),
			),
		);
	const countryRows =
		countriesOf(runsB).length > 1
			? [
					`${"kraj".padEnd(8)} poz. ${"ost. A".padStart(6)} ${"B: 1".padStart(6)} ${"ost.".padStart(6)} ${"zmiana".padStart(6)}`,
					...(runsB[0]?.finalElevens ?? []).map(({ country, tier }) => {
						const first = countryLevel(runsB, country, tier, 1);
						const last = countryLevel(runsB, country, tier, lastFrom, seasons);
						return `${country.padEnd(8)} ${String(tier).padStart(4)} ${f(countryLevel(runsA, country, tier, lastFrom, seasons)).padStart(6)} ${f(first).padStart(6)} ${f(last).padStart(6)} ${signed(last - first).padStart(6)}`;
					}),
					`(informacyjnie: najlepsze jedenastki na starcie sezonu; ost. = średnia sezonów ${lastFrom}–${seasons})`,
					borderLine(runsB),
				]
			: [];
	const tierCells = tiers.map((t) => String(t.tier).padStart(5)).join(" ");
	const tierRows = tiers.map(
		(t) =>
			`${String(t.tier).padStart(4)} ${f(t.levelFirst).padStart(6)} ${f(t.levelLast).padStart(6)} ${signed(t.levelLast - t.levelFirst).padStart(6)} ${f(t.levelSpread, 2).padStart(6)} ${verdict(t.levelOk).padStart(5)} ${f(t.ageFirst).padStart(6)} ${f(t.ageLast).padStart(6)} ${verdict(t.ageOk).padStart(5)} ${f(t.pointsStdA).padStart(6)} ${f(t.pointsStdB).padStart(6)} ${verdict(t.stdOk).padStart(5)} ${f(t.retiredPerClub, 2).padStart(6)} ${f(t.joinedPerClub, 2).padStart(6)}  ${t.starsPerClub.map((x) => f(x)).join("/")}`,
	);
	const young = (pick: (t: TierTransfers) => number) =>
		sum(runsB.flatMap((r) => r.transfers.map(pick)));

	const g = GENERATIONS;
	const lines = [
		`pokolenia: sezonów ${seasons}, przebiegów ${opts.runs}, seed ${opts.seed}, ${Math.round(opts.ms)} ms; A bez pokoleń, B z emeryturami, szkółkami i potencjałem (obie z rozwojem, sesjami i transferami trenerów AI)`,
		`parametry: potencjał szkółki ${Object.entries(g.academy.potential)
			.map(([tier, p]) => `${tier}: ${p.mean}±${p.sd} (min. ${p.min})`)
			.join(
				", ",
			)}, talent ${g.academy.talentChance} × ${g.academy.talent.mean}±${g.academy.talent.sd}, najwyżej ${g.academy.maxPotential}, brak do potencjału ${g.academy.gapShare.join("–")}, przyrost obecnych ${g.worldGain.mean}±${g.worldGain.sd}; transfery: szansa lato ${TRANSFERS.aiChance.summer} / zima ${TRANSFERS.aiChance.winter}, udział potencjału ${TRANSFERS.potentialShare}`,
		"proxy: jak transfers:report, bez kontuzji latem, występy z oceną tylko z ligi; siła i wiek = średnia najlepszych jedenastek klubów poziomu na starcie sezonu",
		`     | ${["siła A", "siła B", "wiek A", "wiek B"].map((x) => x.padEnd(tierCells.length)).join(" | ")} | transfery`,
		`sez. | ${Array(4).fill(tierCells).join(" | ")} | ${"A".padStart(5)} ${"B".padStart(5)}`,
		...seasonRows,
		`poz. ${"siła 1".padStart(6)} ${"ost.".padStart(6)} ${"zmiana".padStart(6)} ${"rozrz.".padStart(6)} ${"".padStart(5)} ${"wiek 1".padStart(6)} ${"ost.".padStart(6)} ${"".padStart(5)} ${"std A".padStart(6)} ${"std B".padStart(6)} ${"".padStart(5)} ${"odeszło".padStart(6)} ${"doszło".padStart(6)}  gwiazdki 1/2/3/4/5`,
		...tierRows,
		`(B; ost. = średnia sezonów ${lastFrom}–${seasons}, bramka siły ±${LEVEL_MARGIN} od sezonu 1, wieku ${ELEVEN_AGE_RANGE.min}–${ELEVEN_AGE_RANGE.max}; rozrz. = odchylenie zmiany między przebiegami; std = rozrzut punktów ligi, bramka B ≤ ${POINTS_STD_MAX} albo ≤ A + ${POINTS_STD_MARGIN}; odeszło i doszło na klub i lato; gwiazdki = piłkarze do ${g.prospectMaxAge} lat na klub w ostatnim sezonie)`,
		`transfery na trenera AI i sezon (poziomy 1–4, od sezonu 2): ${f(transfersPerCoach, 3)}, dopuszczalne ${min}–${max} → ${verdict(countOk)}`,
		`transfery w sezonach ${lastFrom}–${seasons}: ${f(transfersPerCoachLast, 3)}, co najmniej ${min} → ${verdict(aliveOk)}`,
		requestsLine(runsB),
		...countryRows,
		`natychmiastowe spadki beniaminków (poziomy razem): A ${f(a)}%, B ${f(b)}%, najwyżej A + ${GENERATIONS_RELEGATION_MARGIN_PP} pp → ${verdict(immOk)}`,
		`najniższe saldo po opłaceniu sesji lub transferu: ${f(Number.isFinite(minBalance) ? minBalance : null, 2)} → ${verdict(balanceOk)}`,
		`kadry: ${squadSizes.min}–${squadSizes.max} zawodników, granice ${TRANSFERS.squad.min}–${TRANSFERS.squad.max} i minimum na pozycję, wyjścia poza granice ${squadSizes.outOfBounds} → ${verdict(squadsOk)}`,
		`informacyjnie: transfery piłkarzy do ${g.prospectMaxAge} lat (suma przebiegów): w górę ${young((t) => t.youngUp)}, ten sam poziom ${young((t) => t.youngSame)}, w dół ${young((t) => t.youngDown)}`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return {
		lines,
		exitCode: failed.length === 0 ? 0 : 1,
		failed,
		tiers,
		transfersPerCoach,
		transfersPerCoachLast,
		immediate: { a, b, ok: immOk },
		minBalanceAfterPay: minBalance,
		squadSizes,
	};
}

/**
 * Everything in one process: `runs` runs of A and B (run r uses runSeedOf(seed, r) in both), then
 * summarizeGenerationsReport. The CLI runs the same simulateTrainingRun calls in parallel processes.
 */
export function buildGenerationsReport(
	input: DevelopmentReportInput,
	opts: TrainingReportOptions = {},
): GenerationsReport {
	const seasons = opts.seasons ?? 20;
	const runs = opts.runs ?? 15;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const t0 = now();
	const run = (generations: boolean) =>
		Array.from({ length: runs }, (_, i) =>
			simulateTrainingRun(input, {
				seasons,
				runSeed: runSeedOf(seed, i + 1),
				variant: "B",
				transfers: true,
				generations,
				...(opts.firstYear !== undefined ? { firstYear: opts.firstYear } : {}),
				...(opts.engine ? { engine: opts.engine } : {}),
			}),
		);
	const runsA = run(false);
	const runsB = run(true);
	return summarizeGenerationsReport(runsA, runsB, {
		seasons,
		runs,
		seed,
		ms: now() - t0,
	});
}

// --- background ---------------------------------------------------------------------------------

export type BackgroundGroupSummary = {
	name: string;
	levelFirst: number;
	/** Mean best eleven in the last seasons without the standings (A) and with them (B). */
	levelLastA: number;
	levelLast: number;
	/** Standard deviation over the runs of the change of the level in B. */
	levelSpread: number;
	/** Spread of the clubs' strength in season 1, and in the last seasons as a share of it. */
	clubSpreadFirst: number;
	spreadShareA: number;
	spreadShare: number;
	/** Rank correlation of the clubs' strength in the last seasons with season 1 (informational). */
	orderA: number;
	order: number;
	ageFirst: number;
	ageLast: number;
	minSquad: number;
	maxSquad: number;
	/** Mean potential of the academy players of B. */
	potential: number;
	levelOk: boolean;
	spreadOk: boolean;
	ageOk: boolean;
	squadsOk: boolean;
};

export type BackgroundReport = {
	lines: string[];
	exitCode: number;
	failed: string[];
	groups: BackgroundGroupSummary[];
};

/**
 * Summary and gates of the runs of A and B (same seeds, same order). Gates (exit 1 on FAIL), for
 * every group of B over the last LAST_SEASONS seasons: mean best eleven within LEVEL_MARGIN of
 * season 1, spread of the clubs' strength within SPREAD_SHARE_RANGE of it, mean age of the elevens
 * in ELEVEN_AGE_RANGE; squads within the sizes of TRANSFERS.squad in every season from the second.
 */
export function summarizeBackgroundReport(
	names: readonly string[],
	runsA: readonly BackgroundRun[],
	runsB: readonly BackgroundRun[],
	opts: { seasons: number; runs: number; seed: number; ms: number },
): BackgroundReport {
	const { seasons } = opts;
	const lastFrom = Math.max(1, seasons - LAST_SEASONS + 1);
	const failed: string[] = [];
	const { min: minSize, max: maxSize } = TRANSFERS.squad;

	const groups = names.map((name, g): BackgroundGroupSummary => {
		const of = (runs: readonly BackgroundRun[], from: number, to = from) =>
			runs.flatMap((r) =>
				r.seasons.slice(from - 1, to).flatMap((season) => season[g] ?? []),
			);
		const level = (rows: readonly BackgroundSeason[]) =>
			mean(rows.map((t) => mean(t.strengths)));
		const clubSpread = (rows: readonly BackgroundSeason[]) =>
			mean(rows.map((t) => spread(t.strengths)));
		const order = (runs: readonly BackgroundRun[]) =>
			mean(
				runs.map((r) => {
					const first = of([r], 1)[0]?.strengths ?? [];
					const last = of([r], lastFrom, seasons);
					return spearman(
						first,
						first.map((_, i) => mean(last.map((t) => t.strengths[i] ?? 0))),
					);
				}),
			);
		const first = of(runsB, 1);
		const lastA = of(runsA, lastFrom, seasons);
		const last = of(runsB, lastFrom, seasons);
		const all = of(runsB, 1, seasons);
		const levelFirst = level(first);
		const levelLast = level(last);
		const clubSpreadFirst = clubSpread(first);
		const share = (rows: readonly BackgroundSeason[]) =>
			clubSpreadFirst > 0 ? clubSpread(rows) / clubSpreadFirst : 0;
		const spreadShare = share(last);
		const ageLast = mean(last.map((t) => t.elevenAge));
		// Season 1 has the squads of the import; every later one those after an intake.
		const grown = of(runsB, Math.min(2, seasons), seasons);
		const minSquad = Math.min(...grown.map((t) => t.minSquad));
		const maxSquad = Math.max(...grown.map((t) => t.maxSquad));
		const levelOk = Math.abs(levelLast - levelFirst) <= LEVEL_MARGIN;
		const spreadOk =
			spreadShare >= SPREAD_SHARE_RANGE.min &&
			spreadShare <= SPREAD_SHARE_RANGE.max;
		const ageOk =
			ageLast >= ELEVEN_AGE_RANGE.min && ageLast <= ELEVEN_AGE_RANGE.max;
		const squadsOk = minSquad >= minSize && maxSquad <= maxSize;
		if (!levelOk) failed.push(`siła ${name}`);
		if (!spreadOk) failed.push(`rozrzut ${name}`);
		if (!ageOk) failed.push(`wiek ${name}`);
		if (!squadsOk) failed.push(`kadry ${name}`);
		return {
			name,
			levelFirst,
			levelLastA: level(lastA),
			levelLast,
			levelSpread: spread(
				runsB.map((r) => level(of([r], lastFrom, seasons)) - level(of([r], 1))),
			),
			clubSpreadFirst,
			spreadShareA: share(lastA),
			spreadShare,
			orderA: order(runsA),
			order: order(runsB),
			ageFirst: mean(first.map((t) => t.elevenAge)),
			ageLast,
			minSquad,
			maxSquad,
			potential:
				sum(all.map((t) => t.potentialSum)) /
				Math.max(1, sum(all.map((t) => t.joined))),
			levelOk,
			spreadOk,
			ageOk,
			squadsOk,
		};
	});

	const cell = (x: string | number, width = 7) => String(x).padStart(width);
	const levels = (runs: readonly BackgroundRun[], season: number) =>
		names
			.map((_, g) =>
				cell(
					mean(
						runs.map((r) => mean(r.seasons[season - 1]?.[g]?.strengths ?? [])),
					).toFixed(1),
				),
			)
			.join(" ");
	const head = names.map((n) => cell(n.slice(0, 7))).join(" ");
	const lines = [
		`tło: sezonów ${seasons}, przebiegów ${opts.runs}, seed ${opts.seed}, ${Math.round(opts.ms)} ms; A szkółki według poziomu ligi, B według siły klubu z 2024/25 (obie z rozwojem i pokoleniami, bez okien i treningów)`,
		"siła = średnia najlepszej jedenastki klubu na starcie sezonu, średnio po klubach",
		`sez. | ${"siła A".padEnd(head.length)} | siła B`,
		`     | ${head} | ${head}`,
		...Array.from(
			{ length: seasons },
			(_, i) =>
				`${cell(i + 1, 4)} | ${levels(runsA, i + 1)} | ${levels(runsB, i + 1)}`,
		),
		`${"grupa".padEnd(12)} ${["siła 1", "ost. A", "ost. B", "zmiana", "rozrz."].map((x) => cell(x)).join(" ")}      ${["std 1", "A %", "B %"].map((x) => cell(x)).join(" ")}      ${["kol. A", "kol. B", "wiek 1", "ost."].map((x) => cell(x)).join(" ")}      ${cell("kadry")}      ${cell("potenc.")}`,
		...groups.map(
			(t) =>
				`${t.name.padEnd(12)} ${[t.levelFirst.toFixed(2), t.levelLastA.toFixed(2), t.levelLast.toFixed(2), signed(t.levelLast - t.levelFirst, 2), t.levelSpread.toFixed(2)].map((x) => cell(x)).join(" ")} ${verdict(t.levelOk)} ${[t.clubSpreadFirst.toFixed(2), (100 * t.spreadShareA).toFixed(0), (100 * t.spreadShare).toFixed(0)].map((x) => cell(x)).join(" ")} ${verdict(t.spreadOk)} ${[t.orderA.toFixed(2), t.order.toFixed(2), t.ageFirst.toFixed(1), t.ageLast.toFixed(1)].map((x) => cell(x)).join(" ")} ${verdict(t.ageOk)} ${cell(`${t.minSquad}–${t.maxSquad}`)} ${verdict(t.squadsOk)} ${cell(t.potential.toFixed(1))}`,
		),
		`(ost. = średnia sezonów ${lastFrom}–${seasons}; bramki B: siła ±${LEVEL_MARGIN} od sezonu 1, odchylenie siły klubów ${100 * SPREAD_SHARE_RANGE.min}–${100 * SPREAD_SHARE_RANGE.max}% sezonu 1, wiek jedenastek ${ELEVEN_AGE_RANGE.min}–${ELEVEN_AGE_RANGE.max}, kadry ${minSize}–${maxSize}; rozrz. = odchylenie zmiany między przebiegami; kol. = korelacja rang siły klubów z sezonem 1, informacyjnie; potenc. = średni potencjał juniorów B)`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return { lines, exitCode: failed.length === 0 ? 0 : 1, failed, groups };
}

/** Everything in one process; the CLI runs the same simulateBackgroundRun calls in parallel. */
export function buildBackgroundReport(
	input: BackgroundInput,
	opts: {
		seasons?: number;
		runs?: number;
		seed?: number;
		firstYear?: number;
		engine?: SeasonEngine;
		now?: () => number;
	} = {},
): BackgroundReport {
	const { seasons = 20, runs = 15, seed = 1, firstYear, engine } = opts;
	const now = opts.now ?? (() => performance.now());
	const t0 = now();
	const run = (anchored: boolean) =>
		Array.from({ length: runs }, (_, i) =>
			simulateBackgroundRun(input, {
				seasons,
				runSeed: runSeedOf(seed, i + 1),
				anchored,
				...(firstYear !== undefined ? { firstYear } : {}),
				...(engine ? { engine } : {}),
			}),
		);
	const runsA = run(false);
	const runsB = run(true);
	return summarizeBackgroundReport(
		input.groups.map((g) => g.name),
		runsA,
		runsB,
		{ seasons, runs, seed, ms: now() - t0 },
	);
}
