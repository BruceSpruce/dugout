// Transfer market balance report: the career world chained over several seasons as in the training
// report, variant A without paid training and without transfers, B with the AI coaches' sessions
// (paid-training.ts) and transfers (transfers.ts), both with player development and generations
// (generations.ts: retirements, academies, potentials), as the game is played. Prints per tier the
// transfers, their prices and directions, the coaches' points, the squads' strength and the points
// spread, and gates the prices and the frequency of transfers.
// The runs are simulateTrainingRun with `transfers`, so its proxies hold: points without cups,
// play-offs and season bonuses, a coach stays with his club, nobody is injured in a window, and a
// player bought in the winter plays for his new club only from the next season.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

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
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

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
		`parametry: cena ${p.pricePerPoint} stawki za punkt nad progiem (min. ${p.minPrice}), sprzedający ${p.sellerShare}, limit lato ${p.limits.summer} / zima ${p.limits.winter}, AI: szansa lato ${p.aiChance.summer} / zima ${p.aiChance.winter}, rezerwa ${p.aiReserveStakes} stawek, zysk od ${p.aiMinGain}, wiek do ${p.aiMaxAge}, lista ${p.aiShortlist}, wartość punktu ${p.valuePerPoint}, sprzedający chce ${p.sellerValuePerPoint} za punkt straty`,
		"proxy: punkty trenerów z kolejek (jak training:report, bez pucharu, baraży i premii sezonu), trener zostaje w klubie, bez kontuzji w oknie, zimowe zakupy grają w nowym klubie dopiero od następnego sezonu, zyski sesji po sezonie",
		`poz. ${"transf.".padStart(7)} ${"cena".padStart(7)} ${"wydano".padStart(7)} ${"zarob.".padStart(7)} ${"góra/=/dół".padStart(13)} ${"sesje".padStart(6)} ${"med. A".padStart(7)} ${"med. B".padStart(7)} ${"ovr A".padStart(6)} ${"ovr B".padStart(6)} ${"std A".padStart(6)} ${"std B".padStart(6)} ${"wynik".padStart(6)}`,
		...tierRows,
		`(transfery = kupna na trenera AI i sezon od sezonu 2; cena w punktach za transfer; wydano, zarobiono i sesje na trenera i sezon; kierunek zawodnika względem poziomu ligi, suma przebiegów, według ligi kupującego; mediana punktów trenerów i overall po ostatnim sezonie, bramka mediany B ≥ ${TRANSFERS_MEDIAN_MIN_SHARE * 100}% A; std = rozrzut punktów ligi, bramka B ≤ ${POINTS_STD_MAX} albo ≤ A + ${POINTS_STD_MARGIN})`,
		`sez. ${"transfery".padStart(9)} ${"med B/A: poz. 1".padStart(6)} ${"2".padStart(6)} ${"3".padStart(6)} ${"4".padStart(6)}`,
		...seasonRows,
		`transfery na trenera AI i sezon (poziomy 1–4, od sezonu 2): ${f(transfersPerCoach, 2)}, dopuszczalne ${min}–${max} → ${verdict(countOk)}`,
		`kierunek zawodników (wszystkie poziomy): w górę ${total((t) => t.upTier)}, ten sam poziom ${total((t) => t.sameTier)}, w dół ${total((t) => t.downTier)}`,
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
