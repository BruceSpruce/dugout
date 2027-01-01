// Coach market rarity report: the career world chained over several seasons (simulateWorld, as the
// development report) with both coach windows of every season applied by the market rules
// (coach-market.ts), as the game plays them: the sackings per country on their own draws (England's do
// not depend on Spain), then one hiring chain of the whole world. Prints per country the sackings per
// season in tiers 1-4 (mean, min, max, by reason) and the hires by source, then the hires across the
// border and the cup upsets; gate: mean sackings per season of every country within
// marketSackingsRange.
// Proxies of the career ledger: a loss run comes from the league results between the windows
// (league rounds mapped to world steps, split after WINTER_WINDOW_AFTER_LEAGUE_STEP; cup matches
// count only as upsets), coach points are the seed points of the club's place in the league table
// at the window (the unemployed keep the points they had when sacked), and every cup of the calendar
// (CALENDAR.cups) whose country is in the world is drawn with its rules (cups.ts) and decided with outcomeProbabilities of the
// clubs' mean kickoff ratings.
// Every club is AI (no human seat).
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	byCareerLeague,
	CAREER_LEAGUES,
	type CareerCountry,
	careerLeagueOf,
	MARKET_COUNTRIES,
} from "./career-leagues";
import { leagueTable } from "./club-strength";
import {
	COACH_MARKET,
	type CoachWindow,
	hiringChain,
	longestLossRun,
	type MarketSeat,
	median,
	newCoachPoints,
	SACKING_MAX_TIER,
	type SackReason,
	sackings,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
} from "./coach-market";
import { seedPoints } from "./coach-points";
import { type CopaClub, copaOrder } from "./copa-del-rey";
import { CUP_RULES, secondLegPairs } from "./cups";
import {
	type DevelopmentReportInput,
	simulateWorld,
	type WorldSeason,
} from "./development-report";
import { deriveSeed } from "./live-match";
import { MATCH_MODEL, type MatchModel, outcomeProbabilities } from "./match";
import { createRng, hashString } from "./rng";
import type { SeasonEngine } from "./season";
import {
	blamelessRelegations,
	CAREER_LEAGUE_SIZES,
	type CareerLeagueId,
} from "./season-transition";
import {
	CALENDAR,
	COPA_DEL_REY_ID,
	type CupId,
	LEAGUE_CUP_ID,
	stepOfRound,
} from "./world-calendar";

/** Gate of England: mean sackings per season (tiers 1-4, both windows) within this range. */
export const MARKET_SACKINGS_RANGE = { min: 5, max: 10 } as const;

/** Clubs of a country whose coaches can be sacked: 92 in England, 172 in Spain. */
const sackingClubs = (country: CareerCountry): number =>
	CAREER_LEAGUES.filter(
		(l) => l.country === country && l.tier <= SACKING_MAX_TIER,
	).reduce(
		(sum, l) => sum + CAREER_LEAGUE_SIZES[l.leagueApiId as CareerLeagueId],
		0,
	);

/** Gate of a country: the range of England at the same rate per club (Spain 9.3-18.7). */
export function marketSackingsRange(country: CareerCountry): {
	min: number;
	max: number;
} {
	const share = sackingClubs(country) / sackingClubs("England");
	return {
		min: MARKET_SACKINGS_RANGE.min * share,
		max: MARKET_SACKINGS_RANGE.max * share,
	};
}

/** Sub-keys of the run seed (simulateWorld uses 1 and 2). */
const KEY_CUP = 11;
const KEY_MARKET = 12;
/** Streams of the cup: entrants of rounds 1-2, draws, results. */
const CUP_ENTRANTS = 1;
const CUP_DRAW = 100;
const CUP_RESULT = 200;

/** League whose model plays the cups of a country (tier 2, as the game). */
const CUP_MODEL_LEAGUE: Readonly<
	Partial<Record<CareerCountry, CareerLeagueId>>
> = {
	England: 40,
	Spain: 141,
};

const REASONS: SackReason[] = ["losses", "relegation", "cupUpset", "random"];

/** One window of one season of a run; a hire counts for the country of the hiring club. */
export type WindowCounts = {
	sacked: Record<SackReason, number>;
	hired: { unemployed: number; poached: number; new: number };
	/** Hires of coaches whose last club was in another country (of the unemployed and the poached). */
	fromAbroad: number;
};

/** The windows of one country in one season of one run. */
export type CountrySeason = {
	winter: WindowCounts;
	summer: WindowCounts;
	/** Sackings in both windows. */
	sackings: number;
	/** Cup exits of a tier 1-4 club against a lower-tier club in the cups of the country. */
	upsets: number;
};

/** One season of one run (winter window of the season, then the summer window after it). */
export type MarketSeason = CountrySeason & {
	/** The countries of the world, which the counts above add up. */
	countries: ReadonlyMap<CareerCountry, CountrySeason>;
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
	fromAbroad: 0,
});

const sackedIn = (c: WindowCounts) =>
	REASONS.reduce((sum, r) => sum + c.sacked[r], 0);

function addCounts(all: WindowCounts[]): WindowCounts {
	const out = emptyCounts();
	for (const c of all) {
		for (const r of REASONS) out.sacked[r] += c.sacked[r];
		out.hired.unemployed += c.hired.unemployed;
		out.hired.poached += c.hired.poached;
		out.hired.new += c.hired.new;
		out.fromAbroad += c.fromAbroad;
	}
	return out;
}

const countrySeason = (
	winter: WindowCounts,
	summer: WindowCounts,
	upsets: number,
): CountrySeason => ({
	winter,
	summer,
	sackings: sackedIn(winter) + sackedIn(summer),
	upsets,
});

/** Seed of a country's sackings in a window; England keeps the window's own (as in the game). */
const sackingSeed = (seed: number, country: CareerCountry): number =>
	country === "England" ? seed : hashString(`${country}|${seed}`);

const isWinterStep = (step: number) => step <= WINTER_WINDOW_AFTER_LEAGUE_STEP;

/**
 * A cup of a season (`cup`, default the League Cup): entrants and draws of its rules (CUP_RULES),
 * each tie won by the home club with P(home win) + P(draw) / 2 of outcomeProbabilities (a draw
 * goes to a coin-flip shootout). A two-legged tie draws both legs and goes to the club that won more
 * of them, else to a coin flip; it counts once, at its second leg. `clubsByTier` holds the clubs of
 * the cup's tiers (of the Copa del Rey from copaOrder). Returns the upsets: ties won by a club of a
 * lower tier (a higher tier number).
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
	const chancesOf = (home: number, away: number) =>
		outcomeProbabilities(
			input.ratings.get(home) ?? fallback,
			input.ratings.get(away) ?? fallback,
			input.model,
		);
	const decided = (round: number, winner: number, loser: number) => {
		if (input.tierOf(winner) > input.tierOf(loser)) {
			upsets.push({ cup, round, loser, winner });
		}
		return winner;
	};
	/** The pairs of the last first leg with 1 / 0 / -1 = won, drawn or lost by its home club. */
	let firstLegs: { home: number; away: number; result: number }[] = [];
	for (let round = 1; round <= rules.rounds; round++) {
		const leg = rules.legOf(round);
		const rng = createRng(deriveSeed(input.seed, CUP_RESULT + round));
		/** 1 / 0 / -1 = the home club wins, draws or loses a leg. */
		const playLeg = (home: number, away: number) => {
			const p = chancesOf(home, away);
			const x = rng();
			return x < p.home ? 1 : x < p.home + p.draw ? 0 : -1;
		};
		if (leg === 2) {
			winners = secondLegPairs(firstLegs).map(({ home, away }, i) => {
				const lead = playLeg(home, away) - (firstLegs[i]?.result ?? 0);
				const homeWins = lead === 0 ? rng() < 0.5 : lead > 0;
				return homeWins
					? decided(round, home, away)
					: decided(round, away, home);
			});
			continue;
		}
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
		if (leg === 1) {
			firstLegs = pairs.map(({ home, away }) => ({
				home,
				away,
				result: playLeg(home, away),
			}));
			continue;
		}
		winners = pairs.map(({ home, away }) => {
			const p = chancesOf(home, away);
			return rng() < p.home + 0.5 * p.draw
				? decided(round, home, away)
				: decided(round, away, home);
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
	// A club never leaves its country.
	const countryOfClub = new Map(
		input.leagues.flatMap((l) =>
			l.clubs.map((c) => [c.clubId, careerLeagueOf(l.leagueApiId).country]),
		),
	);
	const countryOf = (clubId: number): CareerCountry => {
		const country = countryOfClub.get(clubId);
		if (country === undefined) {
			throw new Error(`coach-market-report: club ${clubId} has no country`);
		}
		return country;
	};
	const countries: CareerCountry[] = MARKET_COUNTRIES.filter((c) =>
		input.leagues.some((l) => careerLeagueOf(l.leagueApiId).country === c),
	);
	const cupModelOf = (country: CareerCountry) =>
		input.leagues.find((l) => l.leagueApiId === CUP_MODEL_LEAGUE[country])
			?.model ?? MATCH_MODEL;
	/** Place of every club in the season before, for the order of the Copa del Rey. */
	let previousPlaces = new Map<number, CopaClub["previous"]>(
		input.leagues.flatMap((l) =>
			l.clubs.map(({ clubId }, i) => [
				clubId,
				{
					tier: l.tier,
					position: input.spain?.startPlaces?.get(clubId)?.position ?? i + 1,
				},
			]),
		),
	);
	const coachOf = new Map<number, number>();
	const points = new Map<number, number>();
	/** Coaches without a club, with the country of the last one. */
	const unemployed = new Map<number, CareerCountry>();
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
	): Map<CareerCountry, WindowCounts> => {
		const counts = new Map(countries.map((c) => [c, emptyCounts()]));
		const countsOf = (clubId: number) =>
			counts.get(countryOf(clubId)) as WindowCounts;
		const tierOfClub = new Map(seats.map((s) => [s.clubId, s.tier]));
		for (const s of seats) {
			const coachId = coachOf.get(s.clubId);
			if (coachId === undefined) {
				throw new Error(`coach-market-report: club ${s.clubId} has no coach`);
			}
			points.set(coachId, s.points);
		}
		const sacked = countries.flatMap((country) => {
			const out = sackings({
				window,
				seats: seats
					.filter((s) => countryOf(s.clubId) === country)
					.map((s) => ({
						...s,
						coachId: coachOf.get(s.clubId) as number,
						isHuman: false,
					})),
				rng: createRng(sackingSeed(seed, country)),
			});
			const { sacked: reasons } = counts.get(country) as WindowCounts;
			for (const x of out) reasons[x.reason]++;
			return out;
		});
		const sackedIds = new Set(sacked.map((x) => x.coachId));
		const vacancies = seats
			.filter((s) => sackedIds.has(coachOf.get(s.clubId) as number))
			.map((s) => ({ clubId: s.clubId, tier: s.tier }));
		for (const v of vacancies) {
			unemployed.set(coachOf.get(v.clubId) as number, countryOf(v.clubId));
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
			unemployed: [...unemployed.keys()].map((coachId) => ({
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
			const own = countsOf(h.clubId);
			let lastCountry: CareerCountry | undefined;
			if (h.from === "unemployed") {
				lastCountry = unemployed.get(coachId);
				unemployed.delete(coachId);
				own.hired.unemployed++;
			} else if (h.from === "new") {
				own.hired.new++;
			} else {
				lastCountry = countryOf(h.from.clubId);
				coachOf.delete(h.from.clubId);
				own.hired.poached++;
			}
			if (lastCountry !== undefined && lastCountry !== countryOf(h.clubId)) {
				own.fromAbroad++;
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

	/** The first teams per tier from the best one of the season before (copaOrder). */
	const copaClubsOf = (
		clubsByTier: ReadonlyMap<number, readonly number[]>,
		places: ReadonlyMap<number, CopaClub["previous"]>,
	) =>
		copaOrder(
			[...clubsByTier].flatMap(([tier, clubs]) =>
				clubs.map((clubId) => {
					const previous = places.get(clubId);
					if (!previous) {
						throw new Error(`coach-market-report: club ${clubId} has no place`);
					}
					const reserve = input.spain?.seniors.has(clubId) ?? false;
					return { clubId, tier, reserve, previous };
				}),
			),
		);

	const onSeason = (ws: WorldSeason) => {
		const s = ws.season;
		const tierOf = new Map<number, number>();
		for (const l of ws.leagues) {
			for (const c of l.clubIds) tierOf.set(c, l.tier);
		}
		// Every cup of the world's countries but the super cups (a defeat there sacks nobody), each on its
		// own seed (the League Cup's as before).
		const upsets = CALENDAR.cups.flatMap((cupId) => {
			const { country, tiers, superCup } = CUP_RULES[cupId];
			if (superCup || !countries.includes(country)) return [];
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
				clubsByTier:
					cupId === COPA_DEL_REY_ID
						? copaClubsOf(clubsByTier, previousPlaces)
						: clubsByTier,
				tierOf: (c) => tierOf.get(c) ?? 99,
				ratings: ws.ratings,
				model: cupModelOf(country),
				seed:
					cupId === LEAGUE_CUP_ID
						? deriveSeed(opts.runSeed, s, KEY_CUP)
						: deriveSeed(opts.runSeed, s, KEY_CUP, cupId),
			}).upsets;
		});
		previousPlaces = new Map(
			ws.leagues.flatMap((l) =>
				leagueTable(
					l.results,
					l.clubIds.map((clubId) => ({ clubId, name: "" })),
				).map(({ clubId, points, goalDiff, goalsFor }) => [
					clubId,
					{
						tier: l.tier,
						position: l.table.indexOf(clubId) + 1,
						points,
						goalDiff,
						goalsFor,
					},
				]),
			),
		);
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

		const blameless = blamelessRelegations({
			tables: Object.fromEntries(
				ws.leagues.map((l) => [l.leagueApiId, l.table]),
			),
			dragged: ws.dragged,
		});
		const relegated = new Set(
			ws.moves
				.filter((m) => m.kind === "relegated" && !blameless.has(m.clubId))
				.map((m) => m.clubId),
		);
		const nextTier = new Map<number, number>();
		for (const [id, clubIds] of byCareerLeague(ws.nextLeagues)) {
			const { tier } = careerLeagueOf(id);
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
		out.push({
			...countrySeason(
				addCounts([...winter.values()]),
				addCounts([...summer.values()]),
				upsets.length,
			),
			countries: new Map(
				countries.map((c) => [
					c,
					countrySeason(
						winter.get(c) as WindowCounts,
						summer.get(c) as WindowCounts,
						upsets.filter((u) => CUP_RULES[u.cup].country === c).length,
					),
				]),
			),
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

/** Sackings of one country, or of the whole world. */
export type SackingSummary = {
	/** Sackings per season (tiers 1-4, both windows) over all runs and seasons. */
	mean: number;
	min: number;
	max: number;
	/** Mean sackings per season by reason. */
	byReason: Record<SackReason, number>;
};

export type CountryReport = SackingSummary & {
	country: CareerCountry;
	range: { min: number; max: number };
	ok: boolean;
	/** Mean hires per season of coaches from another country. */
	fromAbroad: number;
};

/** The counts of the whole world, and those of every country with its gate. */
export type MarketReport = SackingSummary & {
	lines: string[];
	exitCode: number;
	countries: CountryReport[];
	/** Mean cup upsets per season. */
	upsets: number;
	runs: MarketSeason[][];
};

const COUNTRY_LABELS: Record<CareerCountry, string> = {
	England: "Anglia",
	Spain: "Hiszpania",
	Italy: "Włochy",
	Germany: "Niemcy",
	France: "Francja",
	Netherlands: "Holandia",
	Portugal: "Portugalia",
};

const mean = (xs: number[]) =>
	xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
const f = (v: number, d = 1) => v.toFixed(d);

const meanOf = <T>(xs: T[], pick: (x: T) => number) => mean(xs.map(pick));

function summaryOf(seasons: CountrySeason[]): SackingSummary {
	const totals = seasons.map((x) => x.sackings);
	return {
		mean: mean(totals),
		min: totals.length ? Math.min(...totals) : 0,
		max: totals.length ? Math.max(...totals) : 0,
		byReason: Object.fromEntries(
			REASONS.map((r) => [
				r,
				meanOf(seasons, (x) => x.winter.sacked[r] + x.summer.sacked[r]),
			]),
		) as Record<SackReason, number>,
	};
}

/** The lines of a country (or of the world, label "razem") over all seasons. */
function summaryLines(
	label: string,
	{ mean: m, min, max, byReason }: SackingSummary,
	seasons: CountrySeason[],
): string[] {
	const hired = (k: keyof WindowCounts["hired"]) =>
		f(
			meanOf(seasons, (x) => x.winter.hired[k] + x.summer.hired[k]),
			2,
		);
	return [
		`${label}: zwolnienia na sezon (poziomy 1–4, oba okna): średnio ${f(m, 2)}, min ${min}, max ${max}`,
		`${label}: powody na sezon: seria porażek ${f(byReason.losses, 2)}, spadek ${f(byReason.relegation, 2)}, puchar ${f(byReason.cupUpset, 2)}, losowo ${f(byReason.random, 2)}`,
		`${label}: zatrudnienia na sezon: bezrobotni ${hired("unemployed")}, podkupieni ${hired("poached")}, nowi ${hired("new")}`,
	];
}

/**
 * `runs` runs of `seasons` seasons and the gate: in every country the mean sackings per season
 * within marketSackingsRange. Exit 1 on FAIL.
 */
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
	const world = summaryOf(all);
	const upsets = meanOf(all, (x) => x.upsets);
	const present = [...(all[0]?.countries.keys() ?? [])];
	const seasonsOf = (country: CareerCountry, xs: MarketSeason[]) =>
		xs.map((x) => x.countries.get(country) as CountrySeason);
	const countries = present.map((country): CountryReport => {
		const own = seasonsOf(country, all);
		const summary = summaryOf(own);
		const range = marketSackingsRange(country);
		return {
			...summary,
			country,
			range,
			ok: summary.mean >= range.min && summary.mean <= range.max,
			fromAbroad: meanOf(own, (x) => x.winter.fromAbroad + x.summer.fromAbroad),
		};
	});
	const failed = countries.filter((c) => !c.ok);

	const rows: string[] = [];
	for (let s = 0; s < seasons; s++) {
		const xs = runs.flatMap((run) => (run[s] ? [run[s] as MarketSeason] : []));
		for (const country of present) {
			const own = seasonsOf(country, xs);
			const t = own.map((x) => x.sackings);
			rows.push(
				`${String(s + 1).padStart(4)} ${COUNTRY_LABELS[country].padEnd(9)} ${f(mean(t)).padStart(6)} ${String(Math.min(...t)).padStart(4)} ${String(Math.max(...t)).padStart(4)} ${f(meanOf(own, (x) => sackedIn(x.winter))).padStart(6)} ${f(meanOf(own, (x) => sackedIn(x.summer))).padStart(6)}`,
			);
		}
	}
	const rangeText = ({ min, max }: CountryReport["range"]) =>
		`${Number(f(min))}–${Number(f(max))}`;

	const lines = [
		`okna trenerów: sezonów ${seasons}, przebiegów ${runCount}, seed ${seed}, ${Math.round(now() - t0)} ms`,
		"proxy: serie porażek z meczów ligowych między oknami (kolejki → kroki, zima po kroku 23), punkty trenera = seedPoints miejsca klubu w tabeli w oknie, puchar losowany i rozstrzygany analitycznie",
		`reguły: seria ${COACH_MARKET.lossRun} porażek → ${COACH_MARKET.lossRunSackChance}, spadek ${COACH_MARKET.relegationSackChance}, odpadnięcie z niższym ${COACH_MARKET.cupUpsetSackChance}, losowo ${COACH_MARKET.randomSackChance}/okno, podkupienie ≥ ${COACH_MARKET.poachMinShare} × mediana`,
		`sez. ${"kraj".padEnd(9)} ${"zwoln.".padStart(6)} ${"min".padStart(4)} ${"max".padStart(4)} ${"zima".padStart(6)} ${"lato".padStart(6)}`,
		...rows,
		...countries.flatMap((c) =>
			summaryLines(COUNTRY_LABELS[c.country], c, seasonsOf(c.country, all)),
		),
		...(countries.length > 1
			? [
					...summaryLines("razem", world, all),
					`zatrudnienia przez granicę na sezon: ${countries.map((c) => `do kraju ${COUNTRY_LABELS[c.country]} ${f(c.fromAbroad, 2)}`).join(", ")}`,
				]
			: []),
		`niespodzianki pucharowe na sezon (odpadnięcie z klubem niższego poziomu): ${f(upsets, 2)}`,
		failed.length === 0
			? `→ PASS (średnia: ${countries.map((c) => `${COUNTRY_LABELS[c.country]} w ${rangeText(c.range)}`).join(", ")})`
			: `→ FAIL (${failed.map((c) => `${COUNTRY_LABELS[c.country]}: średnia ${f(c.mean, 2)} poza ${rangeText(c.range)}`).join(", ")})`,
	];
	return {
		...world,
		lines,
		exitCode: failed.length === 0 ? 0 : 1,
		countries,
		upsets,
		runs,
	};
}
