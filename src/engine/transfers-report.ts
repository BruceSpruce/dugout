// Transfer market balance report: the career world chained over several seasons as in the training
// report, variant A without paid training and without transfers, B with the AI coaches' sessions
// (paid-training.ts) and transfers (transfers.ts), both with player development and generations
// (generations.ts: retirements, academies, potentials), as the game is played. Prints per tier the
// transfers, their prices and directions, the coaches' points, the squads' strength and the points
// spread, and gates the prices and the frequency of transfers.
// The runs are simulateTrainingRun with `transfers`, so its proxies hold: points without cups,
// play-offs and season bonuses, a coach stays with his club, nobody is injured in a window, and a
// player bought in the winter plays for his new club only from the next season.
// summarizeTraderReport compares B with B plus the active traders (`trader`): one club per country and
// tier 1-4 that trades as a user who uses every window would.
// A world of several countries also gets informational lines (no gate): the transfers across the
// border and the best elevens per country and tier.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { CareerCountry } from "./career-leagues";
import { median } from "./coach-market";
import {
	type DevelopmentReportInput,
	IMMEDIATE_RELEGATION_MARGIN_PP,
	POINTS_STD_MARGIN,
	POINTS_STD_MAX,
} from "./development-report";
import {
	runSeedOf,
	simulateTrainingRun,
	summarizeTrainingReport,
	type TierTransfers,
	TRACKED_OVERALL_MARGIN,
	type TraderSeason,
	type TrainingReportOptions,
	type TrainingRun,
	type TrainingTierSummary,
} from "./training-report";
import { TRANSFERS } from "./transfers";

/**
 * Gate: median coach points of B per tier 1-4 after the last season at least this share of A. Lower
 * than in the training report (owner decision 2026-12-24): with generations the market never dies
 * out, and tier 1 measures 50-53% with a spread of 1-3 points between seeds.
 */
export const TRANSFERS_MEDIAN_MIN_SHARE = 0.45;
/**
 * Gate: purchases per AI coach and season, tiers 1-4 together, within this range; counted over the
 * seasons with both windows (season 1 has only the winter one).
 */
export const TRANSFERS_PER_COACH_RANGE = { min: 0.35, max: 0.65 } as const;

export type TransfersTierSummary = TrainingTierSummary & {
	/** Purchases per coach and season, over the seasons with both windows. */
	transfersPerCoach: number;
	/** Mean price of a purchase in points; null = none. */
	meanPrice: number | null;
	/** Purchases over all runs by the way the player goes. */
	upTier: number;
	sameTier: number;
	downTier: number;
};

export type TransfersReport = {
	lines: string[];
	exitCode: number;
	failed: string[];
	tiers: TransfersTierSummary[];
	/** Purchases per AI coach and season, tiers 1-4 together; null = no season with both windows. */
	transfersPerCoach: number | null;
	minBalanceAfterPay: number;
	immediate: { a: number | null; b: number | null; ok: boolean };
	squadSizes: { min: number; max: number; outOfBounds: number };
};

const f = (v: number | null, d = 1) => (v === null ? "—" : v.toFixed(d));
const verdict = (ok: boolean) => (ok ? "PASS" : "FAIL");
const signed = (v: number, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);

/** The output line of the requests to leave and the transfers they forced, all tiers and runs. */
export function requestsLine(runs: readonly TrainingRun[]): string {
	const rows = runs.flatMap((r) => r.transfers);
	const total = (pick: (t: TierTransfers) => number) => sum(rows.map(pick));
	const count = total((t) => t.count);
	const forced = total((t) => t.onRequest);
	return `prośby o odejście (wszystkie poziomy, suma przebiegów): ${total((t) => t.asked)}; transfery na prośbę piłkarza, bez zgody klubu: ${forced} z ${count}${count > 0 ? ` (${f((forced / count) * 100)}%)` : ""}`;
}

/** The countries of the runs' worlds, in the order of the input. */
export const countriesOf = (runs: readonly TrainingRun[]): CareerCountry[] => [
	...new Set(runs.flatMap((r) => r.countries.map((c) => c.country))),
];

/** The AI clubs' transfers across the border into each country, and their share of all purchases. */
export function borderLine(runs: readonly TrainingRun[]): string {
	const rows = runs.flatMap((r) => r.countries);
	const seasons = sum(runs.map((r) => r.seasons.length));
	const into = countriesOf(runs).map((country) => {
		const abroad = rows.filter((c) => c.country === country);
		return `${country} ${f(sum(abroad.map((c) => c.boughtAbroad)) / seasons)}`;
	});
	const count = sum(runs.flatMap((r) => r.transfers.map((t) => t.count)));
	const share =
		count > 0 ? (sum(rows.map((c) => c.boughtAbroad)) / count) * 100 : null;
	return `informacyjnie: transfery przez granicę, kupna z zagranicy na sezon (średnia przebiegów): ${into.join(", ")}; udział we wszystkich transferach ${f(share)}%`;
}

/** The best elevens per country and tier after the last season, and the B traffic across the border. */
function countryLines(
	runsA: readonly TrainingRun[],
	runsB: readonly TrainingRun[],
): string[] {
	const seasons = sum(runsB.map((r) => r.seasons.length));
	const elevens = (
		runs: readonly TrainingRun[],
		country: CareerCountry,
		tier: number,
	) =>
		mean(
			runs.flatMap((r) =>
				r.finalElevens
					.filter((c) => c.country === country && c.tier === tier)
					.map((c) => c.elevenOverall),
			),
		);
	const rows = (runsB[0]?.finalElevens ?? []).map(({ country, tier }) => {
		const own = runsB.flatMap((r) =>
			r.countries.filter((c) => c.country === country && c.tier === tier),
		);
		const a = elevens(runsA, country, tier);
		const b = elevens(runsB, country, tier);
		return `${country.padEnd(8)} ${String(tier).padStart(4)} ${f(a).padStart(7)} ${f(b).padStart(7)} ${signed(b - a, 1).padStart(6)} ${f(sum(own.map((c) => c.boughtAbroad)) / seasons).padStart(8)} ${f(sum(own.map((c) => c.soldAbroad)) / seasons).padStart(9)}`;
	});
	return [
		`${"kraj".padEnd(8)} poz. ${"jeden.A".padStart(7)} ${"jeden.B".padStart(7)} ${"Δ".padStart(6)} ${"z zagr.".padStart(8)} ${"za gran.".padStart(9)}`,
		...rows,
		"(najlepsze jedenastki po ostatnim sezonie; z zagr. i za gran. = kupieni z zagranicy i sprzedani za granicę w B, na sezon)",
		borderLine(runsB),
	];
}

/**
 * Purchases per AI coach and season of the clubs of `tiers`, over the seasons from-to; null = no
 * coaches in them.
 */
export function transfersPerCoachOf(
	runs: readonly TrainingRun[],
	tiers: readonly number[],
	from: number,
	to: number,
): number | null {
	const coaches = sum(
		runs.flatMap((r) =>
			r.training
				.slice(from - 1, to)
				.flat()
				.filter((t) => tiers.includes(t.tier))
				.map((t) => t.coaches),
		),
	);
	if (coaches === 0) return null;
	const count = sum(
		runs.flatMap((r) =>
			r.transfers
				.filter(
					(t) => tiers.includes(t.tier) && t.season >= from && t.season <= to,
				)
				.map((t) => t.count),
		),
	);
	return count / coaches;
}

/**
 * Summary and gates of the runs of A and B (same seeds, same order). Gates (exit 1 on FAIL): points
 * std of B per tier and immediate relegation of promoted clubs as the development report; median
 * coach points of B at least TRANSFERS_MEDIAN_MIN_SHARE of A per tier 1-4 after the last season; no
 * balance below zero after paying; transfers per AI coach and season (tiers 1-4 together) within
 * TRANSFERS_PER_COACH_RANGE; no window takes a squad out of the bounds of TRANSFERS.squad. The mean
 * overall is informational.
 */
export function summarizeTransfersReport(
	runsA: TrainingRun[],
	runsB: TrainingRun[],
	opts: { seasons: number; runs: number; seed: number; ms: number },
): TransfersReport {
	const { seasons } = opts;
	// The measurements shared with the training report; its own gates and lines are not used.
	const base = summarizeTrainingReport(runsA, runsB, {
		...opts,
		medianMinShare: TRANSFERS_MEDIAN_MIN_SHARE,
	});
	const failed: string[] = [];

	const moves = (tier?: number): TierTransfers[] =>
		runsB.flatMap((r) =>
			r.transfers.filter((t) => tier === undefined || t.tier === tier),
		);
	const coachesOf = (tier: number, from: number, to: number) =>
		sum(
			runsB.flatMap((r) =>
				r.training
					.slice(from - 1, to)
					.flat()
					.filter((t) => t.tier === tier)
					.map((t) => t.coaches),
			),
		);
	const perCoach = (tiers: number[], from: number, to: number) =>
		transfersPerCoachOf(runsB, tiers, from, to);

	const tiers = base.tiers.map((t): TransfersTierSummary => {
		if (!t.stdOk) failed.push(`std pkt poziom ${t.tier}`);
		if (t.medianOk === false) failed.push(`mediana punktów poziom ${t.tier}`);
		const own = moves(t.tier);
		const count = sum(own.map((m) => m.count));
		return {
			...t,
			transfersPerCoach: perCoach([t.tier], 2, seasons) ?? 0,
			meanPrice: count > 0 ? sum(own.map((m) => m.spent)) / count : null,
			upTier: sum(own.map((m) => m.upTier)),
			sameTier: sum(own.map((m) => m.sameTier)),
			downTier: sum(own.map((m) => m.downTier)),
		};
	});
	const tierRows = tiers.map((t) => {
		const coachSeasons = coachesOf(t.tier, 1, seasons);
		const per = (v: number) => (coachSeasons > 0 ? v / coachSeasons : 0);
		const spent = per(sum(moves(t.tier).map((m) => m.spent)));
		const earned = per(sum(moves(t.tier).map((m) => m.earned)));
		return `${String(t.tier).padStart(4)} ${f(t.transfersPerCoach, 2).padStart(7)} ${f(t.meanPrice, 1).padStart(7)} ${f(spent, 1).padStart(7)} ${f(earned, 1).padStart(7)} ${`${t.upTier}/${t.sameTier}/${t.downTier}`.padStart(13)} ${f(t.sessionsPerCoach, 2).padStart(6)} ${f(t.medianPointsA, 0).padStart(7)} ${f(t.medianPointsB, 0).padStart(7)} ${f(t.meanOverallA, 2).padStart(6)} ${f(t.meanOverallB, 2).padStart(6)} ${f(t.pointsStdA).padStart(6)} ${f(t.pointsStdB).padStart(6)} ${verdict(t.stdOk && t.medianOk !== false).padStart(6)}`;
	});

	const top = [1, 2, 3, 4];
	const pointsOf = (runs: TrainingRun[], tier: number, season: number) =>
		median(
			runs.flatMap((r) =>
				(r.training[season - 1] ?? [])
					.filter((t) => t.tier === tier)
					.flatMap((t) => t.points),
			),
		);
	const seasonRows: string[] = [];
	for (let s = 1; s <= seasons; s++) {
		const share = top.map((tier) => {
			const a = pointsOf(runsA, tier, s);
			const b = pointsOf(runsB, tier, s);
			return a > 0 ? `${f((b / a) * 100, 0)}%` : "—";
		});
		seasonRows.push(
			`${String(s).padStart(4)} ${f(perCoach(top, s, s), 2).padStart(9)} ${share.map((x) => x.padStart(6)).join(" ")}`,
		);
	}

	const { min, max } = TRANSFERS_PER_COACH_RANGE;
	const transfersPerCoach = perCoach(top, 2, seasons);
	const countOk =
		transfersPerCoach !== null &&
		transfersPerCoach >= min &&
		transfersPerCoach <= max;
	if (!countOk) failed.push("transfery na trenera");
	const minBalance = Math.min(...runsB.map((r) => r.minBalanceAfterPay));
	const balanceOk = minBalance >= 0;
	if (!balanceOk) failed.push("saldo poniżej zera");
	const { immediate } = base;
	if (!immediate.ok) failed.push("natychmiastowe spadki");
	const squadSizes = {
		min: Math.min(...runsB.map((r) => r.squadSizes.min)),
		max: Math.max(...runsB.map((r) => r.squadSizes.max)),
		outOfBounds: sum(runsB.map((r) => r.squadSizes.outOfBounds)),
	};
	const squadsOk = squadSizes.outOfBounds === 0;
	if (!squadsOk) failed.push("wielkość kadr");
	const total = (pick: (t: TransfersTierSummary) => number) =>
		sum(tiers.map(pick));

	const p = TRANSFERS;
	const lines = [
		`transfery: sezonów ${seasons}, przebiegów ${opts.runs}, seed ${opts.seed}, ${Math.round(opts.ms)} ms; A bez treningu i transferów, B z sesjami i transferami trenerów AI (obie z rozwojem${runsB.some((r) => r.generations.length > 0) ? " i pokoleniami" : ""})`,
		`parametry: cena ${p.pricePerPoint} stawki za punkt nad progiem (min. ${p.minPrice}), sprzedający ${p.sellerShare}, limit lato ${p.limits.summer} / zima ${p.limits.winter}, AI: szansa lato ${p.aiChance.summer} / zima ${p.aiChance.winter}, rezerwa ${p.reserveStakes} stawek, zysk od ${p.aiMinGain}, wiek do ${p.aiMaxAge}, lista ${p.aiShortlist}, wartość punktu ${p.valuePerPoint}, sprzedający chce ${p.sellerValuePerPoint} za punkt straty`,
		"proxy: punkty trenerów z kolejek (jak training:report, bez pucharu, baraży i premii sezonu), trener zostaje w klubie, bez kontuzji w oknie, zimowe zakupy grają w nowym klubie dopiero od następnego sezonu, zyski sesji po sezonie",
		`poz. ${"transf.".padStart(7)} ${"cena".padStart(7)} ${"wydano".padStart(7)} ${"zarob.".padStart(7)} ${"góra/=/dół".padStart(13)} ${"sesje".padStart(6)} ${"med. A".padStart(7)} ${"med. B".padStart(7)} ${"ovr A".padStart(6)} ${"ovr B".padStart(6)} ${"std A".padStart(6)} ${"std B".padStart(6)} ${"wynik".padStart(6)}`,
		...tierRows,
		`(transfery = kupna na trenera AI i sezon od sezonu 2; cena w punktach za transfer; wydano, zarobiono i sesje na trenera i sezon; kierunek zawodnika względem poziomu ligi, suma przebiegów, według ligi kupującego; mediana punktów trenerów i overall po ostatnim sezonie, bramka mediany B ≥ ${TRANSFERS_MEDIAN_MIN_SHARE * 100}% A; std = rozrzut punktów ligi, bramka B ≤ ${POINTS_STD_MAX} albo ≤ A + ${POINTS_STD_MARGIN})`,
		`sez. ${"transfery".padStart(9)} ${"med B/A: poz. 1".padStart(6)} ${"2".padStart(6)} ${"3".padStart(6)} ${"4".padStart(6)}`,
		...seasonRows,
		`transfery na trenera AI i sezon (poziomy 1–4, od sezonu 2): ${f(transfersPerCoach, 2)}, dopuszczalne ${min}–${max} → ${verdict(countOk)}`,
		`kierunek zawodników (wszystkie poziomy): w górę ${total((t) => t.upTier)}, ten sam poziom ${total((t) => t.sameTier)}, w dół ${total((t) => t.downTier)}`,
		requestsLine(runsB),
		...(countriesOf(runsB).length > 1 ? countryLines(runsA, runsB) : []),
		`natychmiastowe spadki beniaminków (poziomy razem): A ${f(immediate.a)}%, B ${f(immediate.b)}%, dopuszczalne ±${IMMEDIATE_RELEGATION_MARGIN_PP} pp → ${verdict(immediate.ok)}`,
		`najniższe saldo po opłaceniu sesji lub transferu: ${f(Number.isFinite(minBalance) ? minBalance : null, 2)} → ${verdict(balanceOk)}`,
		`kadry: ${squadSizes.min}–${squadSizes.max} zawodników, granice ${p.squad.min}–${p.squad.max} i minimum na pozycję, wyjścia poza granice ${squadSizes.outOfBounds} → ${verdict(squadsOk)}`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return {
		lines,
		exitCode: failed.length === 0 ? 0 : 1,
		failed,
		tiers,
		transfersPerCoach,
		minBalanceAfterPay: minBalance,
		immediate,
		squadSizes,
	};
}

export type TraderTierSummary = {
	startTier: number;
	/** Per season of the active trader. */
	bought: number;
	sold: number;
	soldOnRequest: number;
	kept: number;
	lapsed: number;
	spent: number;
	keepCost: number;
	earned: number;
	/** The same club after the last season, as an AI club (A) and as the trader (B). */
	tierA: number;
	tierB: number;
	pointsA: number;
	pointsB: number;
	elevenA: number;
	elevenB: number;
	overallA: number;
	overallB: number;
};

export type TraderReport = {
	lines: string[];
	exitCode: number;
	failed: string[];
	tiers: TraderTierSummary[];
	/** Squad overall of the traders after the last season, B - A, mean of the tiers; null = none. */
	overallChange: number | null;
	minBalanceAfterPay: number;
	limitBreaches: number;
	squadSizes: { min: number; max: number; outOfBounds: number };
};

/**
 * Summary and gates of the active traders: runs of the AI world (A) and of the same world with the
 * traders (B; same seeds, same order). Gates (exit 1 on FAIL), all on B: no balance below zero after
 * paying; no window takes a squad out of the bounds of TRANSFERS.squad; no club above the limits of a
 * window; squad overall of the traders after the last season (mean of the tiers) at most that of the
 * same clubs in A + TRACKED_OVERALL_MARGIN.
 */
export function summarizeTraderReport(
	runsA: TrainingRun[],
	runsB: TrainingRun[],
	opts: { seasons: number; runs: number; seed: number; ms: number },
): TraderReport {
	const { seasons } = opts;
	const failed: string[] = [];
	const seasonsOf = (runs: TrainingRun[], tier: number): TraderSeason[][] =>
		runs.flatMap((r) =>
			r.traders.filter((t) => t.startTier === tier).map((t) => t.seasons),
		);
	const startTiers = [
		...new Set(runsB.flatMap((r) => r.traders.map((t) => t.startTier))),
	].sort((a, b) => a - b);
	const after = (
		runs: TrainingRun[],
		tier: number,
		pick: (s: TraderSeason) => number,
		season = seasons,
	) =>
		mean(
			seasonsOf(runs, tier).flatMap((list) => {
				const row = list[season - 1];
				return row ? [pick(row)] : [];
			}),
		);
	const tiers = startTiers.map((startTier): TraderTierSummary => {
		const own = seasonsOf(runsB, startTier).flat();
		const per = (pick: (s: TraderSeason) => number) => mean(own.map(pick));
		return {
			startTier,
			bought: per((s) => s.bought),
			sold: per((s) => s.sold),
			soldOnRequest: per((s) => s.soldOnRequest),
			kept: per((s) => s.kept),
			lapsed: per((s) => s.lapsed),
			spent: per((s) => s.spent),
			keepCost: per((s) => s.keepCost),
			earned: per((s) => s.earned),
			tierA: after(runsA, startTier, (s) => s.tier),
			tierB: after(runsB, startTier, (s) => s.tier),
			pointsA: after(runsA, startTier, (s) => s.points),
			pointsB: after(runsB, startTier, (s) => s.points),
			elevenA: after(runsA, startTier, (s) => s.eleven),
			elevenB: after(runsB, startTier, (s) => s.eleven),
			overallA: after(runsA, startTier, (s) => s.overall),
			overallB: after(runsB, startTier, (s) => s.overall),
		};
	});
	const tierRows = tiers.map(
		(t) =>
			`${String(t.startTier).padStart(4)} ${f(t.bought, 2).padStart(6)} ${f(t.sold, 2).padStart(6)} ${`${f(t.soldOnRequest, 2)}/${f(t.kept, 2)}/${f(t.lapsed, 2)}`.padStart(15)} ${f(t.spent).padStart(8)} ${f(t.keepCost).padStart(8)} ${f(t.earned).padStart(8)} ${`${f(t.tierA)}/${f(t.tierB)}`.padStart(8)} ${f(t.pointsA, 0).padStart(7)} ${f(t.pointsB, 0).padStart(7)} ${f(t.elevenA).padStart(7)} ${f(t.elevenB).padStart(7)} ${signed(t.elevenB - t.elevenA).padStart(7)} ${f(t.overallA).padStart(6)} ${f(t.overallB).padStart(6)} ${signed(t.overallB - t.overallA).padStart(7)}`,
	);
	const countries = countriesOf(runsB);
	/** The traders of one country, over its tiers and the runs. */
	const countryRows = (countries.length > 1 ? countries : []).map((country) => {
		const of = (runs: TrainingRun[]) =>
			runs.flatMap((r) => r.traders.filter((t) => t.country === country));
		const all = of(runsB).flatMap((t) => t.seasons);
		const last = (runs: TrainingRun[], pick: (s: TraderSeason) => number) =>
			mean(
				of(runs).flatMap((t) => {
					const row = t.seasons[seasons - 1];
					return row ? [pick(row)] : [];
				}),
			);
		const delta = (pick: (s: TraderSeason) => number) =>
			signed(last(runsB, pick) - last(runsA, pick));
		return `${country}: kupna ${f(mean(all.map((s) => s.bought)), 2)}, sprzedaże ${f(mean(all.map((s) => s.sold)), 2)} na sezon; po sezonie ${seasons} Δ jedenastki ${delta((s) => s.eleven)}, Δ overall ${delta((s) => s.overall)}`;
	});
	const change = (pick: (s: TraderSeason) => number, season: number) =>
		mean(
			startTiers.map(
				(tier) =>
					after(runsB, tier, pick, season) - after(runsA, tier, pick, season),
			),
		);
	const seasonRows = Array.from({ length: seasons }, (_, i) => {
		const s = i + 1;
		return `${String(s).padStart(4)} ${signed(change((x) => x.eleven, s)).padStart(7)} ${signed(change((x) => x.overall, s)).padStart(7)}`;
	});

	const overallChange =
		tiers.length > 0 ? mean(tiers.map((t) => t.overallB - t.overallA)) : null;
	const overallOk =
		overallChange !== null && overallChange <= TRACKED_OVERALL_MARGIN;
	if (!overallOk) failed.push("ucieczka siły");
	const minBalance = Math.min(...runsB.map((r) => r.minBalanceAfterPay));
	const balanceOk = minBalance >= 0;
	if (!balanceOk) failed.push("saldo poniżej zera");
	const limitBreaches = sum(runsB.map((r) => r.limitBreaches));
	const limitsOk = limitBreaches === 0;
	if (!limitsOk) failed.push("limity okna");
	const squadSizes = {
		min: Math.min(...runsB.map((r) => r.squadSizes.min)),
		max: Math.max(...runsB.map((r) => r.squadSizes.max)),
		outOfBounds: sum(runsB.map((r) => r.squadSizes.outOfBounds)),
	};
	const squadsOk = squadSizes.outOfBounds === 0;
	if (!squadsOk) failed.push("wielkość kadr");

	const { limits, squad, requests } = TRANSFERS;
	const lines = [
		`aktywny gracz na rynku: sezonów ${seasons}, przebiegów ${opts.runs}, seed ${opts.seed}, ${Math.round(opts.ms)} ms; A = świat z transferami AI, B = ten sam świat, w którym jeden klub na ${countries.length > 1 ? "kraj i " : ""}poziom 1–4 (środek ligi wg siły) handluje jak gracz w każdym oknie`,
		`parametry: limit lato ${limits.summer} / zima ${limits.winter}, prośby o odejście po ponad ${requests.minSeasons} sezonach z szansą ${requests.chance}, zatrzymanie za ${requests.keepShare.min}–${requests.keepShare.max} wartości rynkowej`,
		"zasady gracza: zatrzymuje proszącego, gdy go stać, inaczej sprzedaje; kupuje największy zysk (punkty minus cena) do zera na koncie; sprzedaje rezerwowych za najlepszy wpływ; trenuje jak trener AI; pozostałe proxy jak transfers:report",
		`poz. ${"kupna".padStart(6)} ${"sprz.".padStart(6)} ${"prośby s/z/w".padStart(15)} ${"wydano".padStart(8)} ${"zatrzym.".padStart(8)} ${"zarob.".padStart(8)} ${"liga A/B".padStart(8)} ${"pkt A".padStart(7)} ${"pkt B".padStart(7)} ${"jeden.A".padStart(7)} ${"jeden.B".padStart(7)} ${"Δ".padStart(7)} ${"ovr A".padStart(6)} ${"ovr B".padStart(6)} ${"Δ".padStart(7)}`,
		...tierRows,
		"(poziom startowy klubu; kupna do zarobiono: na sezon w B; prośby: sprzedani na prośbę / zatrzymani / wygasłe; liga, punkty, jedenastka i overall kadry po ostatnim sezonie, średnia przebiegów)",
		`sez. ${"Δ jed.".padStart(7)} ${"Δ ovr".padStart(7)}  (średnia poziomów, B − A)`,
		...seasonRows,
		requestsLine(runsB),
		...countryRows,
		...(countries.length > 1 ? [borderLine(runsB)] : []),
		`overall kadry graczy po sezonie ${seasons} (średnia poziomów): ${overallChange === null ? "—" : signed(overallChange)}, najwyżej +${TRACKED_OVERALL_MARGIN} → ${verdict(overallOk)}`,
		`najniższe saldo po zapłacie: ${f(Number.isFinite(minBalance) ? minBalance : null, 2)} → ${verdict(balanceOk)}`,
		`transfery ponad limit okna: ${limitBreaches} → ${verdict(limitsOk)}`,
		`kadry: ${squadSizes.min}–${squadSizes.max} zawodników, granice ${squad.min}–${squad.max} i minimum na pozycję, wyjścia poza granice ${squadSizes.outOfBounds} → ${verdict(squadsOk)}`,
		failed.length === 0 ? "→ PASS" : `→ FAIL (${failed.join(", ")})`,
	];
	return {
		lines,
		exitCode: failed.length === 0 ? 0 : 1,
		failed,
		tiers,
		overallChange,
		minBalanceAfterPay: minBalance,
		limitBreaches,
		squadSizes,
	};
}

/**
 * Everything in one process: `runs` runs of A and B (run r uses runSeedOf(seed, r) in both), then
 * summarizeTransfersReport. The CLI runs the same simulateTrainingRun calls in parallel processes.
 */
export function buildTransfersReport(
	input: DevelopmentReportInput,
	opts: TrainingReportOptions = {},
): TransfersReport {
	const seasons = opts.seasons ?? 10;
	const runs = opts.runs ?? 15;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const t0 = now();
	const run = (variant: "A" | "B") =>
		Array.from({ length: runs }, (_, i) =>
			simulateTrainingRun(input, {
				seasons,
				runSeed: runSeedOf(seed, i + 1),
				variant,
				transfers: true,
				generations: true,
				...(opts.firstYear !== undefined ? { firstYear: opts.firstYear } : {}),
				...(opts.engine ? { engine: opts.engine } : {}),
			}),
		);
	const runsA = run("A");
	const runsB = run("B");
	return summarizeTransfersReport(runsA, runsB, {
		seasons,
		runs,
		seed,
		ms: now() - t0,
	});
}
