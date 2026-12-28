import { afterEach, describe, expect, it } from "vitest";

import { reportWorld } from "../test-kit/report-world";
import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import { COACH_MARKET } from "./coach-market";
import {
	buildMarketReport,
	marketSackingsRange,
	playCup,
	simulateMarket,
} from "./coach-market-report";
import {
	type DevelopmentLeague,
	type DevelopmentReportInput,
	simulateWorld,
	type WorldSeason,
} from "./development-report";
import { MATCH_MODEL } from "./match";
import {
	blamelessRelegations,
	CAREER_LEAGUE_SIZES,
	type CareerLeagueId,
} from "./season-transition";
import { COPA_DEL_REY_ID, FA_CUP_ID } from "./world-calendar";

const LEAGUES: [CareerLeagueId, number][] = [
	[39, 1],
	[40, 2],
	[41, 3],
	[42, 4],
	[900001, 5],
	[900002, 5],
];

const SPEC: [Position, number][] = [
	["Goalkeeper", 2],
	["Defender", 5],
	["Midfielder", 5],
	["Attacker", 3],
];

/** The six career leagues at their real sizes, 15 players per club, strength by tier and place. */
function world(): DevelopmentReportInput {
	let clubId = 0;
	let playerId = 0;
	const leagues: DevelopmentLeague[] = [];
	const squads = new Map<number, PlayerAttributes[]>();
	const birthDates = new Map<number, string | null>();
	for (const [leagueApiId, tier] of LEAGUES) {
		const clubs: DevelopmentLeague["clubs"] = [];
		for (let k = 0; k < CAREER_LEAGUE_SIZES[leagueApiId]; k++) {
			clubId++;
			clubs.push({ clubId, name: `C${clubId}` });
			const level = 80 - tier * 8 - k * 0.5;
			const squad: PlayerAttributes[] = [];
			for (const [position, n] of SPEC) {
				for (let i = 0; i < n; i++) {
					playerId++;
					const values = flatValues(level - i);
					squad.push({
						playerId,
						name: `P${playerId}`,
						clubId,
						position,
						minutes: 2000,
						...aggregateAttributes(values, position),
						values,
						heightCm: null,
					});
					birthDates.set(playerId, "1998-03-15");
				}
			}
			squads.set(clubId, squad);
		}
		leagues.push({ leagueApiId, tier, clubs });
	}
	return { leagues, squads, birthDates };
}

const input = world();
const opts = {
	seasons: 2,
	runSeed: 7,
	develop: false,
	engine: "analytic" as const,
};

describe("simulateWorld onSeason hook", () => {
	const seen: WorldSeason[] = [];
	const hooked = simulateWorld(input, {
		...opts,
		onSeason: (s) => seen.push(s),
	});
	const plain = simulateWorld(input, opts);

	it("does not change the run", () => {
		expect(hooked.seasons).toEqual(plain.seasons);
	});

	it("hands over every season with results in round order, tables and moves", () => {
		expect(seen.map((s) => s.season)).toEqual([1, 2]);
		for (const s of seen) {
			expect(s.leagues).toHaveLength(6);
			for (const l of s.leagues) {
				const n = l.clubIds.length;
				expect(l.totalRounds).toBe(2 * (n - 1));
				expect(l.results).toHaveLength(n * (n - 1));
				const rounds = l.results.map((r) => r.round);
				expect(rounds).toEqual([...rounds].sort((a, b) => a - b));
				expect([...l.table].sort((a, b) => a - b)).toEqual(
					[...l.clubIds].sort((a, b) => a - b),
				);
			}
			expect(s.ratings.size).toBe(140);
			expect(s.moves.length).toBeGreaterThan(0);
		}
	});
});

describe("playCup", () => {
	it("plays 7 rounds of the 92 clubs of tiers 1-4 and reports lower-tier winners", () => {
		const clubsByTier = new Map(
			input.leagues
				.filter((l) => l.tier <= 4)
				.map((l) => [l.tier, l.clubs.map((c) => c.clubId)]),
		);
		const tierOf = (c: number) => (c <= 20 ? 1 : 1 + Math.ceil((c - 20) / 24));
		const ratings = new Map(
			[...clubsByTier.values()]
				.flat()
				.map((c) => [c, { attack: 2 - tierOf(c) * 0.2, defense: 1 }]),
		);
		const cup = playCup({
			clubsByTier,
			tierOf,
			ratings,
			model: MATCH_MODEL,
			seed: 3,
		});
		expect(tierOf(cup.winner)).toBeGreaterThanOrEqual(1);
		for (const u of cup.upsets) {
			expect(tierOf(u.winner)).toBeGreaterThan(tierOf(u.loser));
			expect(u.round).toBeGreaterThanOrEqual(1);
			expect(u.round).toBeLessThanOrEqual(7);
		}
		expect(
			playCup({ clubsByTier, tierOf, ratings, model: MATCH_MODEL, seed: 3 }),
		).toEqual(cup);
	});

	it("plays the FA Cup (9 rounds, the pool included) by its rules", () => {
		const clubsByTier = new Map<number, number[]>();
		const tiers = new Map<number, number>();
		for (const l of input.leagues) {
			clubsByTier.set(l.tier, [
				...(clubsByTier.get(l.tier) ?? []),
				...l.clubs.map((c) => c.clubId),
			]);
			for (const c of l.clubs) tiers.set(c.clubId, l.tier);
		}
		const tierOf = (c: number) => tiers.get(c) ?? 99;
		const ratings = new Map(
			[...tiers.keys()].map((c) => [
				c,
				{ attack: 2 - tierOf(c) * 0.2, defense: 1 },
			]),
		);
		const cup = playCup({
			cup: FA_CUP_ID,
			clubsByTier,
			tierOf,
			ratings,
			model: MATCH_MODEL,
			seed: 3,
		});
		expect(tiers.has(cup.winner)).toBe(true);
		for (const u of cup.upsets) {
			expect(u.cup).toBe(FA_CUP_ID);
			expect(u.round).toBeLessThanOrEqual(9);
			expect(tierOf(u.winner)).toBeGreaterThan(tierOf(u.loser));
		}
	});
});

describe("simulateMarket", () => {
	const run = simulateMarket(input, opts);

	it("counts both windows of every season and is deterministic", () => {
		expect(run).toHaveLength(2);
		for (const s of run) {
			const sacked =
				Object.values(s.winter.sacked).reduce((a, b) => a + b, 0) +
				Object.values(s.summer.sacked).reduce((a, b) => a + b, 0);
			expect(s.sackings).toBe(sacked);
			// Every sacking opens a vacancy filled by a hire; a poach opens one more.
			for (const w of [s.winter, s.summer]) {
				const out = Object.values(w.sacked).reduce((a, b) => a + b, 0);
				expect(w.hired.unemployed + w.hired.poached + w.hired.new).toBe(
					out + w.hired.poached,
				);
			}
		}
		expect(simulateMarket(input, opts)).toEqual(run);
	});
});

describe("simulateMarket with Spain", () => {
	const rules = { ...COACH_MARKET };
	afterEach(() => {
		Object.assign(COACH_MARKET, rules);
	});
	const BOTH = ["England", "Spain"] as const;

	it("sacks in England as without Spain; the totals add up the countries", () => {
		const both = simulateMarket(reportWorld([...BOTH]), opts);
		const alone = simulateMarket(reportWorld(["England"]), opts);
		for (const [i, s] of both.entries()) {
			const [england, spain] = BOTH.map((c) => s.countries.get(c));
			if (!england || !spain) throw new Error("no country");
			expect(england.winter.sacked).toEqual(alone[i]?.winter.sacked);
			expect(england.summer.sacked).toEqual(alone[i]?.summer.sacked);
			expect(england.upsets).toBe(alone[i]?.upsets);
			expect(spain.upsets).toBeGreaterThan(0);
			expect(s.upsets).toBe(england.upsets + spain.upsets);
			expect(s.sackings).toBe(england.sackings + spain.sackings);
			expect(alone[i]?.winter.fromAbroad).toBe(0);
			expect(alone[i]?.summer.fromAbroad).toBe(0);
		}
	});

	it("sacks for every relegation but the blameless ones, and coaches cross the border", () => {
		// The weakest senior team above its reserve team, which finishes near the top.
		const base = reportWorld(["Spain"]);
		const tierOf = new Map(
			base.leagues.flatMap((l) => l.clubs.map((c) => [c.clubId, l.tier])),
		);
		const [reserve, senior] = [...(base.spain?.seniors ?? [])].find(
			([r, s]) => tierOf.get(s) === (tierOf.get(r) ?? 0) - 1,
		) as [number, number];
		const world = reportWorld(
			[...BOTH],
			new Map([
				[senior, 20],
				[reserve, 85],
			]),
		);
		const seen: WorldSeason[] = [];
		simulateWorld(world, {
			...opts,
			seasons: 1,
			onSeason: (s) => seen.push(s),
		});
		const blameless = blamelessRelegations({
			tables: Object.fromEntries(
				(seen[0]?.leagues ?? []).map((l) => [l.leagueApiId, l.table]),
			),
			dragged: seen[0]?.dragged ?? [],
		});
		expect(blameless.has(reserve)).toBe(true);

		Object.assign(COACH_MARKET, {
			lossRunSackChance: 0,
			cupUpsetSackChance: 0,
			randomSackChance: 0,
			relegationSackChance: 1,
		});
		const [season] = simulateMarket(world, { ...opts, seasons: 1 });
		const [england, spain] = BOTH.map((c) => season?.countries.get(c)?.summer);
		expect(england?.sacked.relegation).toBe(12);
		expect(spain?.sacked.relegation).toBe(44 - blameless.size);
		expect(england?.fromAbroad).toBeGreaterThan(0);
		expect(spain?.fromAbroad).toBeGreaterThan(0);
	});
});

describe("buildMarketReport", () => {
	it("scales the range of a country by its league clubs", () => {
		expect(marketSackingsRange("England")).toEqual({ min: 5, max: 10 });
		const { min, max } = marketSackingsRange("Spain");
		expect(min).toBeCloseTo((5 * 172) / 92, 9);
		expect(max).toBeCloseTo((10 * 172) / 92, 9);
	});

	it("judges every country on its own range", () => {
		const report = buildMarketReport(reportWorld(["England", "Spain"]), {
			seasons: 1,
			runs: 1,
			seed: 3,
			develop: false,
			engine: "analytic",
			now: () => 0,
		});
		expect(report.countries.map((c) => c.country)).toEqual([
			"England",
			"Spain",
		]);
		for (const c of report.countries) {
			expect(c.ok).toBe(c.mean >= c.range.min && c.mean <= c.range.max);
		}
		expect(report.exitCode).toBe(report.countries.every((c) => c.ok) ? 0 : 1);
		expect(report.countries.reduce((sum, c) => sum + c.mean, 0)).toBe(
			report.mean,
		);
	});

	it("prints the summary and a PASS/FAIL line with the matching exit code", () => {
		const report = buildMarketReport(input, {
			seasons: 2,
			runs: 1,
			seed: 3,
			develop: false,
			engine: "analytic",
			now: () => 0,
		});
		expect(report.runs).toHaveLength(1);
		expect(report.lines.at(-1)).toMatch(/^→ (PASS|FAIL)/);
		const ok = report.mean >= 5 && report.mean <= 10;
		expect(report.exitCode).toBe(ok ? 0 : 1);
		expect(report.min).toBeLessThanOrEqual(report.mean);
		expect(report.max).toBeGreaterThanOrEqual(report.mean);
		const byReason = Object.values(report.byReason).reduce((a, b) => a + b, 0);
		expect(byReason).toBeCloseTo(report.mean, 9);
	});
});

describe("playCup: Copa del Rey", () => {
	const world = reportWorld(["Spain"]);
	const tiers = new Map(
		world.leagues.flatMap((l) => l.clubs.map((c) => [c.clubId, l.tier])),
	);
	const tierOf = (c: number) => tiers.get(c) ?? 99;
	const seniors = world.spain?.seniors ?? new Map();
	const clubsByTier = new Map<number, number[]>();
	for (const l of world.leagues) {
		clubsByTier.set(l.tier, [
			...(clubsByTier.get(l.tier) ?? []),
			...l.clubs.map((c) => c.clubId).filter((c) => !seniors.has(c)),
		]);
	}
	const play = (seed: number, strong?: number) =>
		playCup({
			cup: COPA_DEL_REY_ID,
			clubsByTier,
			tierOf,
			ratings: new Map(
				[...tiers.keys()].map((c) => [
					c,
					c === strong
						? { attack: 60, defense: 60 }
						: { attack: 1, defense: 1 },
				]),
			),
			model: MATCH_MODEL,
			seed,
		});

	it("counts a two-legged semi-final once, at its second leg", () => {
		const semis = [];
		for (let seed = 1; seed <= 60; seed++) {
			const { upsets } = play(seed);
			expect(upsets.some((u) => u.round === 7)).toBe(false);
			const semi = upsets.filter((u) => u.round === 8);
			expect(semi.length).toBeLessThanOrEqual(2);
			semis.push(...semi);
			for (const u of upsets) expect(seniors.has(u.winner)).toBe(false);
		}
		expect(semis.length).toBeGreaterThan(0);
	});

	it("a far stronger club wins both legs and the cup", () => {
		const strong = clubsByTier.get(1)?.[5] as number;
		for (let seed = 1; seed <= 10; seed++) {
			expect(play(seed, strong).winner).toBe(strong);
		}
	});
});
