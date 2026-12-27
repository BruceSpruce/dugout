// Coach market rarity report: the career world chained over several seasons (simulateWorld, as the
// development report) with both coach windows of every season applied by the market rules
// (coach-market.ts); prints sackings per season in tiers 1-4 (mean, min, max, by reason), hires by
// source and cup upsets; gate: mean sackings per season within MARKET_SACKINGS_RANGE.
// Proxies of the career ledger: a loss run comes from the league results between the windows
// (league rounds mapped to world steps, split after WINTER_WINDOW_AFTER_LEAGUE_STEP; cup matches
// count only as upsets), coach points are the seed points of the club's place in the league table
// at the window (the unemployed keep the points they had when sacked), and every cup of the calendar
// (CALENDAR.cups) is drawn with its rules (cups.ts) and decided with outcomeProbabilities of the
// clubs' mean kickoff ratings.
// Every club is AI (no human seat).
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { careerLeagueOf } from "./career-leagues";
import { leagueTable } from "./club-strength";
import {
	COACH_MARKET,
	type CoachWindow,
	hiringChain,
	longestLossRun,
	type MarketSeat,
	median,
	newCoachPoints,
	type SackReason,
	sackings,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
} from "./coach-market";
import { seedPoints } from "./coach-points";
import { CUP_RULES } from "./cups";
import {
	type DevelopmentReportInput,
	simulateWorld,
	type WorldSeason,
} from "./development-report";
import { deriveSeed } from "./live-match";
import { MATCH_MODEL, type MatchModel, outcomeProbabilities } from "./match";
import { createRng } from "./rng";
import type { SeasonEngine } from "./season";
import {
	CALENDAR,
	type CupId,
	LEAGUE_CUP_ID,
	stepOfRound,
} from "./world-calendar";

/** Gate: mean sackings per season (tiers 1-4, both windows) within this range. */
export const MARKET_SACKINGS_RANGE = { min: 5, max: 10 } as const;

/** Sub-keys of the run seed (simulateWorld uses 1 and 2). */
const KEY_CUP = 11;
const KEY_MARKET = 12;
/** Streams of the cup: entrants of rounds 1-2, draws, results. */
const CUP_ENTRANTS = 1;
const CUP_DRAW = 100;
const CUP_RESULT = 200;

/** League whose model plays the cup (the Championship, as the game). */
const CUP_MODEL_LEAGUE = 40;

const REASONS: SackReason[] = ["losses", "relegation", "cupUpset", "random"];

/** One window of one season of a run. */
export type WindowCounts = {
	sacked: Record<SackReason, number>;
	hired: { unemployed: number; poached: number; new: number };
};

/** One season of one run (winter window of the season, then the summer window after it). */
export type MarketSeason = {
	winter: WindowCounts;
	summer: WindowCounts;
	/** Cup exits of a tier 1-4 club against a lower-tier club. */
	upsets: number;
	/** Sackings in both windows. */
	sackings: number;
};

export type CupUpset = {
	cup: CupId;
	round: number;
	loser: number;
	winner: number;
};

const emptyCounts = (): WindowCounts => ({
	sacked: { losses: 0, relegation: 0, cupUpset: 0, random: 0 },
	hired: { unemployed: 0, poached: 0, new: 0 },
});

const isWinterStep = (step: number) => step <= WINTER_WINDOW_AFTER_LEAGUE_STEP;

/**
 * A cup of a season (`cup`, default the League Cup): entrants and draws of its rules (CUP_RULES),
 * each tie won by the home club with P(home win) + P(draw) / 2 of outcomeProbabilities (a draw
 * goes to a coin-flip shootout). `clubsByTier` holds the clubs of the cup's tiers. Returns the
 * upsets: ties won by a club of a lower tier (a higher tier number).
 */
export function playCup(input: {
	cup?: CupId;
	clubsByTier: ReadonlyMap<number, readonly number[]>;
	tierOf: (clubId: number) => number;
	ratings: ReadonlyMap<number, { attack: number; defense: number }>;
	model: MatchModel;
	seed: number;
}): { upsets: CupUpset[]; winner: number } {
	const cup = input.cup ?? LEAGUE_CUP_ID;
	const rules = CUP_RULES[cup];
	const upsets: CupUpset[] = [];
	let winners: number[] = [];
	const fallback = { attack: 1, defense: 1 };
	for (let round = 1; round <= rules.rounds; round++) {
		const entrants = rules.entrants(
			round,
			input.clubsByTier,
			winners,
			createRng(deriveSeed(input.seed, CUP_ENTRANTS)),
		);
		const pairs = rules.draw(
			round,
			entrants,
			input.tierOf,
			createRng(deriveSeed(input.seed, CUP_DRAW + round)),
		);
		const rng = createRng(deriveSeed(input.seed, CUP_RESULT + round));
		winners = pairs.map(({ home, away }) => {
			const p = outcomeProbabilities(
				input.ratings.get(home) ?? fallback,
				input.ratings.get(away) ?? fallback,
				input.model,
			);
			const homeWins = rng() < p.home + 0.5 * p.draw;
			const [winner, loser] = homeWins ? [home, away] : [away, home];
			if (input.tierOf(winner) > input.tierOf(loser)) {
				upsets.push({ cup, round, loser, winner });
			}
			return winner;
		});
	}
	const winner = winners[0];
	if (winner === undefined)
		throw new Error("coach-market-report: no cup winner");
	return { upsets, winner };
}

/**
 * One run: simulateWorld for `seasons` seasons, and after each season its winter window (on the
 * results of league steps 1..WINTER_WINDOW_AFTER_LEAGUE_STEP) and the summer window that opens the
 * next season (on the rest of the season, the relegations and the new tiers).
 */
export function simulateMarket(
	input: DevelopmentReportInput,
	opts: {
		seasons: number;
		runSeed: number;
		develop?: boolean;
		engine?: SeasonEngine;
	},
): MarketSeason[] {
	const tierOfLeague = new Map(
		input.leagues.map((l) => [l.leagueApiId as number, l.tier]),
	);
	const cupModel =
		input.leagues.find((l) => l.leagueApiId === CUP_MODEL_LEAGUE)?.model ??
		MATCH_MODEL;
	const coachOf = new Map<number, number>();
	const points = new Map<number, number>();
	const unemployed = new Set<number>();
	let nextCoachId = 0;
	for (const l of input.leagues) {
		for (const c of l.clubs) {
			nextCoachId = Math.max(nextCoachId, c.clubId);
			coachOf.set(c.clubId, c.clubId);
		}
	}
	const out: MarketSeason[] = [];

	/** Applies one window; `seats` = every club of the world with its inputs and points. */
	const runWindow = (
		window: CoachWindow,
		seats: (Omit<MarketSeat, "coachId" | "isHuman"> & { points: number })[],
		seed: number,
	): WindowCounts => {
		const counts = emptyCounts();
		const tierOfClub = new Map(seats.map((s) => [s.clubId, s.tier]));
		for (const s of seats) {
			const coachId = coachOf.get(s.clubId);
			if (coachId === undefined) {
				throw new Error(`coach-market-report: club ${s.clubId} has no coach`);
			}
			points.set(coachId, s.points);
		}
		const sacked = sackings({
			window,
			seats: seats.map((s) => ({
				...s,
				coachId: coachOf.get(s.clubId) as number,
				isHuman: false,
			})),
			rng: createRng(seed),
		});
		const sackedIds = new Set(sacked.map((x) => x.coachId));
		const vacancies = seats
			.filter((s) => sackedIds.has(coachOf.get(s.clubId) as number))
			.map((s) => ({ clubId: s.clubId, tier: s.tier }));
		for (const x of sacked) counts.sacked[x.reason]++;
		for (const v of vacancies) {
			unemployed.add(coachOf.get(v.clubId) as number);
			coachOf.delete(v.clubId);
		}
		const employed = [...coachOf].map(([clubId, coachId]) => ({
			coachId,
			clubId,
			tier: tierOfClub.get(clubId) ?? 0,
			points: points.get(coachId) ?? 0,
			isHuman: false,
		}));
		const tierMedians: Record<number, number> = {};
		for (const tier of new Set(employed.map((e) => e.tier))) {
			tierMedians[tier] = median(
				employed.filter((e) => e.tier === tier).map((e) => e.points),
			);
		}
		const hires = hiringChain({
			vacancies,
			unemployed: [...unemployed].map((coachId) => ({
				coachId,
				points: points.get(coachId) ?? 0,
			})),
			employed,
			tierMedians,
			newCoachPoints,
			moved: sackedIds,
		});
		for (const h of hires) {
			let coachId: number;
			if (typeof h.coachId === "number") {
				coachId = h.coachId;
			} else {
				coachId = ++nextCoachId;
				points.set(coachId, h.coachId.points);
			}
			if (h.from === "unemployed") {
				unemployed.delete(coachId);
				counts.hired.unemployed++;
			} else if (h.from === "new") {
				counts.hired.new++;
			} else {
				coachOf.delete(h.from.clubId);
				counts.hired.poached++;
			}
			coachOf.set(h.clubId, coachId);
		}
		for (const s of seats) {
			if (!coachOf.has(s.clubId)) {
				throw new Error(
					`coach-market-report: club ${s.clubId} left without a coach`,
				);
			}
		}
		return counts;
	};

	const onSeason = (ws: WorldSeason) => {
		const s = ws.season;
		const tierOf = new Map<number, number>();
		for (const l of ws.leagues) {
			for (const c of l.clubIds) tierOf.set(c, l.tier);
		}
		// Every cup with slots in the calendar, each on its own seed (the League Cup's as before).
		const upsets = CALENDAR.cups.flatMap((cupId) => {
			const { country, tiers } = CUP_RULES[cupId];
			const clubsByTier = new Map<number, number[]>();
			for (const l of ws.leagues) {
				if (careerLeagueOf(l.leagueApiId).country !== country) continue;
				if (!tiers.includes(l.tier)) continue;
				clubsByTier.set(l.tier, [
					...(clubsByTier.get(l.tier) ?? []),
					...l.clubIds,
				]);
			}
			return playCup({
				cup: cupId,
				clubsByTier,
				tierOf: (c) => tierOf.get(c) ?? 99,
				ratings: ws.ratings,
				model: cupModel,
				seed:
					cupId === LEAGUE_CUP_ID
						? deriveSeed(opts.runSeed, s, KEY_CUP)
						: deriveSeed(opts.runSeed, s, KEY_CUP, cupId),
			}).upsets;
		});
		const winterUpset = new Set<number>();
		const summerUpset = new Set<number>();
		for (const u of upsets) {
			const step = CALENDAR.cupSlots(u.cup)[u.round - 1] ?? 0;
			(isWinterStep(step) ? winterUpset : summerUpset).add(u.loser);
		}

		// Loss runs and table places per half of the season.
		const winterRun = new Map<number, number>();
		const summerRun = new Map<number, number>();
		const winterPoints = new Map<number, number>();
		const finalPoints = new Map<number, number>();
		for (const l of ws.leagues) {
			const losses = new Map<number, { winter: boolean[]; summer: boolean[] }>(
				l.clubIds.map((c) => [c, { winter: [], summer: [] }]),
			);
			const winterResults = [];
			const { country } = careerLeagueOf(l.leagueApiId);
			for (const r of l.results) {
				const winter = isWinterStep(
					stepOfRound(r.round, l.totalRounds, country),
				);
				if (winter) winterResults.push(r);
				const half = winter ? "winter" : "summer";
				losses.get(r.homeClubId)?.[half].push(r.homeGoals < r.awayGoals);
				losses.get(r.awayClubId)?.[half].push(r.awayGoals < r.homeGoals);
			}
			for (const [c, ls] of losses) {
				winterRun.set(c, longestLossRun(ls.winter));
				summerRun.set(c, longestLossRun(ls.summer));
			}
			const clubs = l.clubIds.map((clubId) => ({ clubId, name: `${clubId}` }));
			const n = l.clubIds.length;
			for (const row of leagueTable(winterResults, clubs)) {
				winterPoints.set(
					row.clubId,
					seedPoints({ tier: l.tier, position: row.position, clubs: n }),
				);
			}
			for (const [i, clubId] of l.table.entries()) {
				finalPoints.set(
					clubId,
					seedPoints({ tier: l.tier, position: i + 1, clubs: n }),
				);
			}
		}

		const winter = runWindow(
			"winter",
			[...tierOf].map(([clubId, tier]) => ({
				clubId,
				tier,
				points: winterPoints.get(clubId) ?? 0,
				lossRunSinceLastWindow: winterRun.get(clubId) ?? 0,
				cupUpsetSinceLastWindow: winterUpset.has(clubId),
				relegated: false,
			})),
			deriveSeed(opts.runSeed, s, KEY_MARKET, 1),
		);

		const relegated = new Set(
			ws.moves.filter((m) => m.kind === "relegated").map((m) => m.clubId),
		);
		const nextTier = new Map<number, number>();
		for (const [id, clubIds] of Object.entries(ws.nextLeagues)) {
			const tier = tierOfLeague.get(Number(id)) ?? 0;
			for (const c of clubIds) nextTier.set(c, tier);
		}
		const summer = runWindow(
			"summer",
			[...nextTier].map(([clubId, tier]) => ({
				clubId,
				tier,
				points: finalPoints.get(clubId) ?? 0,
				lossRunSinceLastWindow: summerRun.get(clubId) ?? 0,
				cupUpsetSinceLastWindow: summerUpset.has(clubId),
				relegated: relegated.has(clubId),
				previousTier: tierOf.get(clubId) ?? tier,
			})),
			deriveSeed(opts.runSeed, s, KEY_MARKET, 2),
		);
		const total = (c: WindowCounts) =>
			REASONS.reduce((sum, r) => sum + c.sacked[r], 0);
		out.push({
			winter,
			summer,
			upsets: upsets.length,
			sackings: total(winter) + total(summer),
		});
	};

	simulateWorld(input, {
		seasons: opts.seasons,
		runSeed: opts.runSeed,
		develop: opts.develop ?? true,
		...(opts.engine ? { engine: opts.engine } : {}),
		onSeason,
	});
	return out;
}

export type MarketReportOptions = {
	seasons?: number;
	runs?: number;
	seed?: number;
	/** Player development between seasons (as the game); default true. */
	develop?: boolean;
	engine?: SeasonEngine;
	now?: () => number;
};

export type MarketReport = {
	lines: string[];
	exitCode: number;
	/** Sackings per season (tiers 1-4, both windows) over all runs and seasons. */
	mean: number;
	min: number;
	max: number;
	/** Mean sackings per season by reason. */
	byReason: Record<SackReason, number>;
	/** Mean cup upsets per season. */
	upsets: number;
	runs: MarketSeason[][];
};

const mean = (xs: number[]) =>
	xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
const f = (v: number, d = 1) => v.toFixed(d);

/** `runs` runs of `seasons` seasons and the gate: mean sackings per season in 5-10. Exit 1 on FAIL. */
export function buildMarketReport(
	input: DevelopmentReportInput,
	opts: MarketReportOptions = {},
): MarketReport {
	const seasons = opts.seasons ?? 10;
	const runCount = opts.runs ?? 5;
	const seed = opts.seed ?? 1;
	const now = opts.now ?? (() => performance.now());
	const t0 = now();
	const runs: MarketSeason[][] = [];
	for (let r = 1; r <= runCount; r++) {
		runs.push(
			simulateMarket(input, {
				seasons,
				runSeed: deriveSeed(seed, r),
				...(opts.develop !== undefined ? { develop: opts.develop } : {}),
				...(opts.engine ? { engine: opts.engine } : {}),
			}),
		);
	}
	const all = runs.flat();
	const totals = all.map((x) => x.sackings);
	const sum = (pick: (x: MarketSeason) => number, xs = all) =>
		mean(xs.map(pick));
	const byReason = Object.fromEntries(
		REASONS.map((r) => [
			r,
			sum((x) => x.winter.sacked[r] + x.summer.sacked[r]),
		]),
	) as Record<SackReason, number>;
	const m = mean(totals);
	const min = totals.length ? Math.min(...totals) : 0;
	const max = totals.length ? Math.max(...totals) : 0;
	const ok = m >= MARKET_SACKINGS_RANGE.min && m <= MARKET_SACKINGS_RANGE.max;
	const upsets = sum((x) => x.upsets);

	const rows: string[] = [];
	for (let s = 0; s < seasons; s++) {
		const xs = runs.flatMap((run) => (run[s] ? [run[s] as MarketSeason] : []));
		const t = xs.map((x) => x.sackings);
		const sacked = (w: "winter" | "summer") =>
			sum((x) => REASONS.reduce((acc, r) => acc + x[w].sacked[r], 0), xs);
		rows.push(
			`${String(s + 1).padStart(4)} ${f(mean(t)).padStart(6)} ${String(Math.min(...t)).padStart(4)} ${String(Math.max(...t)).padStart(4)} ${f(sacked("winter")).padStart(6)} ${f(sacked("summer")).padStart(6)} ${f(sum((x) => x.upsets, xs)).padStart(7)}`,
		);
	}
	const hired = (k: "unemployed" | "poached" | "new") =>
		sum((x) => x.winter.hired[k] + x.summer.hired[k]);

	const lines = [
		`okna trenerów: sezonów ${seasons}, przebiegów ${runCount}, seed ${seed}, ${Math.round(now() - t0)} ms`,
		"proxy: serie porażek z meczów ligowych między oknami (kolejki → kroki, zima po kroku 23), punkty trenera = seedPoints miejsca klubu w tabeli w oknie, puchar losowany i rozstrzygany analitycznie",
		`reguły: seria ${COACH_MARKET.lossRun} porażek → ${COACH_MARKET.lossRunSackChance}, spadek ${COACH_MARKET.relegationSackChance}, odpadnięcie z niższym ${COACH_MARKET.cupUpsetSackChance}, losowo ${COACH_MARKET.randomSackChance}/okno, podkupienie ≥ ${COACH_MARKET.poachMinShare} × mediana`,
		`sez. ${"zwoln.".padStart(6)} ${"min".padStart(4)} ${"max".padStart(4)} ${"zima".padStart(6)} ${"lato".padStart(6)} ${"niespodz.".padStart(7)}`,
		...rows,
		`zwolnienia na sezon (poziomy 1–4, oba okna): średnio ${f(m, 2)}, min ${min}, max ${max}`,
		`powody na sezon: seria porażek ${f(byReason.losses, 2)}, spadek ${f(byReason.relegation, 2)}, puchar ${f(byReason.cupUpset, 2)}, losowo ${f(byReason.random, 2)}`,
		`zatrudnienia na sezon: bezrobotni ${f(hired("unemployed"), 2)}, podkupieni ${f(hired("poached"), 2)}, nowi ${f(hired("new"), 2)}`,
		`niespodzianki pucharowe na sezon (odpadnięcie z klubem niższego poziomu): ${f(upsets, 2)}`,
		ok
			? `→ PASS (średnia w ${MARKET_SACKINGS_RANGE.min}–${MARKET_SACKINGS_RANGE.max})`
			: `→ FAIL (średnia ${f(m, 2)} poza ${MARKET_SACKINGS_RANGE.min}–${MARKET_SACKINGS_RANGE.max})`,
	];
	return {
		lines,
		exitCode: ok ? 0 : 1,
		mean: m,
		min,
		max,
		byReason,
		upsets,
		runs,
	};
}
