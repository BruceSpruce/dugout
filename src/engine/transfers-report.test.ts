import { describe, expect, it } from "vitest";

import { reportWorld } from "../test-kit/report-world";
import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import { careerLeagueOf } from "./career-leagues";
import type {
	DevelopmentLeague,
	DevelopmentReportInput,
} from "./development-report";
import { summarizeGenerationsReport } from "./generations-report";
import { CAREER_LEAGUE_SIZES, type CareerLeagueId } from "./season-transition";
import {
	applyGains,
	applyTransfers,
	runSeedOf,
	simulateTrainingRun,
	summarizeTrainingReport,
	TRACKED_OVERALL_MARGIN,
	type TrainingRun,
	trackedClubs,
} from "./training-report";
import { TRANSFERS } from "./transfers";
import {
	borderLine,
	buildTransfersReport,
	countriesOf,
	requestsLine,
	summarizeTraderReport,
	summarizeTransfersReport,
	TRANSFERS_PER_COACH_RANGE,
} from "./transfers-report";

const LEAGUES: [CareerLeagueId, number][] = [
	[39, 1],
	[40, 2],
	[41, 3],
	[42, 4],
	[900001, 5],
	[900002, 5],
];

/** 25 players: every position above its minimum, so clubs can sell. */
const SPEC: [Position, number][] = [
	["Goalkeeper", 3],
	["Defender", 8],
	["Midfielder", 8],
	["Attacker", 6],
];

/** The 25 players of a club; their birth dates go to `birthDates`. */
function squadOf(
	clubId: number,
	level: number,
	nextId: () => number,
	birthDates: Map<number, string | null>,
): PlayerAttributes[] {
	return SPEC.flatMap(([position, n]) =>
		Array.from({ length: n }, (_, i) => {
			const playerId = nextId();
			const values = flatValues(level - i);
			const born = [2003, 1998, 1995, null][playerId % 4] ?? null;
			birthDates.set(playerId, born === null ? null : `${born}-03-15`);
			return {
				playerId,
				name: `P${playerId}`,
				clubId,
				position,
				minutes: 2000,
				...aggregateAttributes(values, position),
				values,
				heightCm: null,
			};
		}),
	);
}

/** The six career leagues at their real sizes, strength falling with the tier and the place. */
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
			const squad = squadOf(clubId, level, () => ++playerId, birthDates);
			squads.set(clubId, squad);
		}
		leagues.push({ leagueApiId, tier, clubs });
	}
	return { leagues, squads, birthDates };
}

const input = world();
type Squads = Map<number, PlayerAttributes[]>;
const seen: { season: number; at: "summer" | "end"; squads: Squads }[] = [];
const run = (variant: "A" | "B", runSeed = 5) =>
	simulateTrainingRun(input, {
		seasons: 3,
		engine: "analytic",
		firstYear: 2024,
		runSeed,
		variant,
		transfers: true,
		...(variant === "B" && runSeed === 5
			? {
					onSquads: (season, at, squads) => {
						seen.push({ season, at, squads });
					},
				}
			: {}),
	});
const a = run("A");
const b = run("B");

const clubOf = (squads: Squads) =>
	new Map(
		[...squads].flatMap(([clubId, squad]) =>
			squad.map((p) => [p.playerId, clubId] as const),
		),
	);
const count = (r: TrainingRun) => r.transfers.reduce((n, t) => n + t.count, 0);

describe("applyTransfers and applyGains", () => {
	const ids = (squads: Squads) =>
		[...squads.values()]
			.flat()
			.map((p) => p.playerId)
			.sort((x, y) => x - y);

	it("moves the player, keeps his attributes and leaves the input unchanged", () => {
		const player = input.squads.get(1)?.[4];
		if (!player) throw new Error("no player");
		const after = applyTransfers(input.squads, [
			{ playerId: player.playerId, fromClubId: 1, toClubId: 50 },
		]);
		expect(after.get(1)).toHaveLength(24);
		expect(after.get(50)).toHaveLength(26);
		expect(after.get(50)?.at(-1)).toEqual({ ...player, clubId: 50 });
		expect(ids(after)).toEqual(ids(input.squads));
		expect(input.squads.get(1)).toHaveLength(25);
		expect(after.get(2)).toBe(input.squads.get(2));
	});

	it("keeps the session gains of a player who moved", () => {
		const player = input.squads.get(1)?.[4];
		if (!player) throw new Error("no player");
		const { playerId } = player;
		const moved = applyTransfers(input.squads, [
			{ playerId, fromClubId: 1, toClubId: 50 },
		]);
		const after = applyGains(
			moved,
			new Map([[playerId, [{ attribute: "finishing" as const, tenths: 36 }]]]),
		);
		const values = {
			...player.values,
			finishing: Math.round(player.values.finishing * 10 + 36) / 10,
		};
		expect(after.get(50)?.at(-1)).toEqual({
			...player,
			clubId: 50,
			...aggregateAttributes(values, player.position),
			values,
		});
		expect(after.get(1)).toEqual(moved.get(1));
	});

	it("throws for a player who is not in the club he leaves", () => {
		expect(() =>
			applyTransfers(input.squads, [
				{ playerId: 1, fromClubId: 2, toClubId: 3 },
			]),
		).toThrow("player 1");
	});
});

describe("simulateTrainingRun with transfers", () => {
	it("A never trades nor trains, B does both, nobody trains always", () => {
		expect(count(a)).toBe(0);
		expect(a.minBalanceAfterPay).toBe(Number.POSITIVE_INFINITY);
		expect(count(b)).toBeGreaterThan(0);
		expect(b.training.flat().some((t) => t.sessions > 0)).toBe(true);
		for (const r of [a, b]) {
			expect(r.tracked).toEqual([]);
			expect(r.training[0]?.find((t) => t.tier === 1)?.coaches).toBe(
				CAREER_LEAGUE_SIZES[39],
			);
		}
		expect(JSON.parse(JSON.stringify(b))).toEqual(b);
	});

	it("runs the winter window of every season and the summer one from the second", () => {
		const windows = b.transfers
			.filter((t) => t.tier === 1)
			.map((t) => `${t.season} ${t.window}`);
		expect(windows).toEqual([
			"1 winter",
			"2 summer",
			"2 winter",
			"3 summer",
			"3 winter",
		]);
		for (const t of b.transfers) {
			expect(t.upTier + t.sameTier + t.downTier).toBe(t.count);
		}
		const sum = (pick: (t: (typeof b.transfers)[number]) => number) =>
			b.transfers.reduce((n, t) => n + pick(t), 0);
		expect(sum((t) => t.earned)).toBeGreaterThan(0);
		expect(sum((t) => t.earned)).toBeLessThanOrEqual(
			TRANSFERS.sellerShare * sum((t) => t.spent) + 1e-9,
		);
		expect(b.minBalanceAfterPay).toBeGreaterThanOrEqual(0);
		expect(b.squadSizes.outOfBounds).toBe(0);
	});

	it("loses and duplicates no player, and the moves are those of the report", () => {
		expect(seen.map((s) => `${s.season} ${s.at}`)).toEqual([
			"1 end",
			"2 summer",
			"2 end",
			"3 summer",
			"3 end",
		]);
		const all = [...clubOf(input.squads).keys()].sort((x, y) => x - y);
		let before = clubOf(input.squads);
		for (const { season, at, squads } of seen) {
			const ids = [...squads.values()].flat().map((p) => p.playerId);
			expect(ids.sort((x, y) => x - y)).toEqual(all);
			for (const [clubId, squad] of squads) {
				expect(squad.every((p) => p.clubId === clubId)).toBe(true);
			}
			const now = clubOf(squads);
			const moved = all.filter((id) => now.get(id) !== before.get(id)).length;
			const window = at === "summer" ? "summer" : "winter";
			const expected = b.transfers
				.filter((t) => t.season === season && t.window === window)
				.reduce((n, t) => n + t.count, 0);
			expect(moved).toBe(expected);
			before = now;
		}
	});

	it("is deterministic", () => {
		expect(run("B", 6)).toEqual(run("B", 6));
		expect(run("B", 6).transfers).not.toEqual(b.transfers);
	});
});

describe("summarizeTransfersReport", () => {
	const meta = { seasons: 3, runs: 1, seed: 5, ms: 0 };
	/** B with a number of transfers inside the gate. */
	const good = structuredClone(b);
	for (const t of good.transfers) {
		const coaches =
			good.training[t.season - 1]?.find((x) => x.tier === t.tier)?.coaches ?? 0;
		t.count = coaches / 4;
	}
	const report = summarizeTransfersReport([a], [good], meta);

	it("counts purchases per coach over the seasons with both windows", () => {
		expect(report.transfersPerCoach).toBeCloseTo(0.5, 9);
		expect(report.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
		expect(report.failed).not.toContain("transfery na trenera");
		expect(report.lines.at(-1)).toMatch(/^→ (PASS|FAIL)/);
		expect(report.exitCode).toBe(report.failed.length === 0 ? 0 : 1);
		// The gates of the always-training clubs do not leak in from the training report.
		expect(report.failed.join()).not.toContain("trening");
	});

	const fails = (mutate: (r: TrainingRun) => void, what: string) => {
		const copy = structuredClone(good);
		mutate(copy);
		const r = summarizeTransfersReport([a], [copy], meta);
		expect(r.exitCode).toBe(1);
		expect(r.failed.join()).toContain(what);
	};

	it("fails too few or too many transfers", () => {
		for (const share of [
			TRANSFERS_PER_COACH_RANGE.min - 0.05,
			TRANSFERS_PER_COACH_RANGE.max + 0.05,
		]) {
			fails((r) => {
				for (const t of r.transfers) t.count *= share / 0.5;
			}, "transfery na trenera");
		}
	});

	it("fails a report without a season of both windows", () => {
		const r = summarizeTransfersReport([a], [good], { ...meta, seasons: 1 });
		expect(r.transfersPerCoach).toBeNull();
		expect(r.failed).toContain("transfery na trenera");
	});

	it("fails a balance below zero", () => {
		fails((r) => {
			r.minBalanceAfterPay = -0.5;
		}, "saldo");
	});

	it("fails a squad taken out of the bounds", () => {
		fails((r) => {
			r.squadSizes.outOfBounds = 1;
		}, "wielkość kadr");
	});

	it("gates the median coach points at 45% of A, the training report at 50%", () => {
		const withShare = (share: number) => {
			const copy = structuredClone(good);
			const last = a.training.at(-1) ?? [];
			for (const [i, s] of (copy.training.at(-1) ?? []).entries()) {
				s.points = (last[i]?.points ?? []).map((p) => p * share);
			}
			return copy;
		};
		const failed = (share: number, report: typeof summarizeTransfersReport) =>
			report([a], [withShare(share)], meta).failed.join();
		expect(failed(0.46, summarizeTransfersReport)).not.toContain("mediana");
		expect(failed(0.44, summarizeTransfersReport)).toContain("mediana");
		const training = summarizeTrainingReport([a], [withShare(0.46)], meta);
		expect(training.failed.join()).toContain("mediana");
	});

	it("fails coach points below half of A", () => {
		fails((r) => {
			for (const s of r.training.at(-1) ?? []) {
				s.points = s.points.map((p) => p * 0.1);
			}
		}, "mediana punktów");
	});

	it("fails a points spread above both limits and the immediate relegations", () => {
		fails((r) => {
			for (const s of r.seasons.flat()) s.pointsStd = 40;
		}, "std pkt");
		fails((r) => {
			for (const s of r.seasons.flat()) s.promotedRelegated = s.promoted;
		}, "natychmiastowe spadki");
	});
});

describe("requests to leave in the runs", () => {
	/** Five seasons: the first requests can come in the winter of season 4. */
	const long = (trader: boolean) =>
		simulateTrainingRun(input, {
			seasons: 5,
			engine: "analytic",
			firstYear: 2024,
			runSeed: 11,
			variant: "B",
			transfers: true,
			generations: true,
			trader,
		});
	const plain = long(false);
	const traded = long(true);
	const meta = { seasons: 5, runs: 1, seed: 11, ms: 0 };

	it("start in the winter of season 4 and force some transfers", () => {
		const asked = plain.transfers.filter((t) => t.asked > 0);
		expect(new Set(asked.map((t) => `${t.season} ${t.window}`))).toEqual(
			new Set(["4 winter", "5 summer", "5 winter"]),
		);
		const sum = (pick: (t: (typeof asked)[number]) => number) =>
			plain.transfers.reduce((n, t) => n + pick(t), 0);
		expect(sum((t) => t.onRequest)).toBeGreaterThan(0);
		expect(sum((t) => t.onRequest)).toBeLessThan(sum((t) => t.count));
		expect(requestsLine([plain])).toContain(`: ${sum((t) => t.asked)};`);
		expect(requestsLine([plain])).toContain(
			`${sum((t) => t.onRequest)} z ${sum((t) => t.count)}`,
		);
	});

	it("follows the same clubs with and without the active trader", () => {
		for (const r of [plain, traded]) {
			expect(
				new Map(r.traders.map((t) => [t.clubId, t.startTier] as const)),
			).toEqual(trackedClubs(input));
			for (const t of r.traders) {
				expect(t.seasons).toHaveLength(5);
				expect(t.seasons.every((s) => s.overall > 0 && s.eleven > 0)).toBe(
					true,
				);
			}
			expect(r.limitBreaches).toBe(0);
			expect(r.squadSizes.outOfBounds).toBe(0);
			expect(r.minBalanceAfterPay).toBeGreaterThanOrEqual(0);
		}
		const bought = (r: TrainingRun) =>
			r.traders
				.flatMap((t) => t.seasons)
				.reduce((n, s) => n + s.bought + s.sold, 0);
		expect(bought(traded)).toBeGreaterThan(bought(plain));
		// An AI club never pays to keep a player.
		const kept = plain.traders.flatMap((t) => t.seasons.map((s) => s.keepCost));
		expect(kept.every((x) => x === 0)).toBe(true);
	});

	it("gates the traders: strength, balance, limits and squads", () => {
		const report = summarizeTraderReport([plain], [traded], meta);
		expect(report.tiers.map((t) => t.startTier)).toEqual([1, 2, 3, 4]);
		expect(report.lines.at(-1)).toMatch(/^→ (PASS|FAIL)/);
		const level = (r: TrainingRun, change: number) => {
			const copy = structuredClone(r);
			for (const t of copy.traders) {
				for (const s of t.seasons) s.overall = 50 + change;
			}
			return copy;
		};
		const failed = (
			change: number,
			mutate: (r: TrainingRun) => void = () => {},
		) => {
			const b = level(traded, change);
			mutate(b);
			return summarizeTraderReport([level(plain, 0)], [b], meta);
		};
		const calm = failed(TRACKED_OVERALL_MARGIN - 0.1);
		expect(calm.failed).toEqual([]);
		expect(calm.exitCode).toBe(0);
		expect(failed(TRACKED_OVERALL_MARGIN + 0.1).failed).toEqual([
			"ucieczka siły",
		]);
		const broken = failed(0, (r) => {
			r.minBalanceAfterPay = -0.5;
			r.limitBreaches = 1;
			r.squadSizes.outOfBounds = 1;
		});
		expect(broken.failed).toEqual([
			"saldo poniżej zera",
			"limity okna",
			"wielkość kadr",
		]);
		expect(broken.exitCode).toBe(1);
		// Without a followed club there is nothing to gate.
		const none = structuredClone(traded);
		none.traders = [];
		expect(summarizeTraderReport([plain], [none], meta).exitCode).toBe(1);
	});
});

describe("a world of two countries", () => {
	/** reportWorld with the squads of this file, so that clubs have players to sell. */
	const both = () => {
		const base = reportWorld(["England", "Spain"]);
		const squads = new Map<number, PlayerAttributes[]>();
		const birthDates = new Map<number, string | null>();
		let playerId = 0;
		for (const l of base.leagues) {
			for (const [k, { clubId }] of l.clubs.entries()) {
				const level = 80 - l.tier * 8 - k * 0.5;
				squads.set(
					clubId,
					squadOf(clubId, level, () => ++playerId, birthDates),
				);
			}
		}
		return { ...base, squads, birthDates };
	};
	const world2 = both();
	const spanish = new Set(
		world2.leagues
			.filter((l) => careerLeagueOf(l.leagueApiId).country === "Spain")
			.flatMap((l) => l.clubs.map((c) => c.clubId)),
	);
	const play = (trader: boolean) =>
		simulateTrainingRun(world2, {
			seasons: 2,
			engine: "analytic",
			firstYear: 2024,
			runSeed: 3,
			variant: "B",
			transfers: true,
			generations: true,
			trader,
		});
	const plain = play(false);
	const traded = play(true);
	const meta = { seasons: 2, runs: 1, seed: 3, ms: 0 };

	it("follows a club per country and tier, those of England as alone", () => {
		const tracked = [...trackedClubs(world2)];
		expect(tracked.map(([, tier]) => tier)).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
		expect(tracked.map(([clubId]) => spanish.has(clubId))).toEqual(
			[0, 0, 0, 0, 1, 1, 1, 1].map(Boolean),
		);
		const england = new Map(
			[...world2.squads].filter(([clubId]) => !spanish.has(clubId)),
		);
		const alone = {
			...world2,
			squads: england,
			leagues: world2.leagues.filter(
				(l) => careerLeagueOf(l.leagueApiId).country === "England",
			),
		};
		expect([...trackedClubs(alone)]).toEqual(tracked.slice(0, 4));
		expect(traded.traders.map((t) => t.country)).toEqual([
			...Array(4).fill("England"),
			...Array(4).fill("Spain"),
		]);
	});

	it("counts the transfers across the border and the elevens per country", () => {
		const sum = (pick: (c: (typeof plain.countries)[number]) => number) =>
			plain.countries.reduce((n, c) => n + pick(c), 0);
		expect(sum((c) => c.boughtAbroad)).toBeGreaterThan(0);
		expect(sum((c) => c.boughtAbroad)).toBe(sum((c) => c.soldAbroad));
		expect(sum((c) => c.boughtAbroad)).toBeLessThan(count(plain));
		for (const country of ["England", "Spain"]) {
			expect(
				plain.countries.some(
					(c) => c.country === country && c.boughtAbroad > 0,
				),
			).toBe(true);
		}
		// Two seasons of two countries with five tiers each.
		expect(plain.countries).toHaveLength(20);
		expect(plain.finalElevens).toHaveLength(10);
		expect(plain.countries.every((c) => c.elevenOverall > 0)).toBe(true);
		expect(plain.finalElevens.every((c) => c.elevenOverall > 0)).toBe(true);
	});

	it("adds the informational lines only for several countries", () => {
		expect(countriesOf([plain])).toEqual(["England", "Spain"]);
		const line = borderLine([plain]);
		// Purchases a season into each country, and their share of all transfers.
		const bought = (country?: string) =>
			plain.countries
				.filter((c) => country === undefined || c.country === country)
				.reduce((n, c) => n + c.boughtAbroad, 0);
		const share = (bought() / count(plain)) * 100;
		expect(line).toContain(
			`England ${(bought("England") / 2).toFixed(1)}, Spain ${(bought("Spain") / 2).toFixed(1)}; udział we wszystkich transferach ${share.toFixed(1)}%`,
		);
		const lines = (r: TrainingRun) => [
			summarizeTransfersReport([r], [r], meta).lines,
			summarizeGenerationsReport([r], [r], meta).lines,
			summarizeTraderReport([r], [r], meta).lines,
		];
		for (const report of lines(plain)) expect(report).toContain(line);
		for (const report of lines(b)) {
			expect(report.join("\n")).not.toContain("przez granicę");
		}
		const trader = summarizeTraderReport([plain], [traded], meta);
		expect(trader.tiers.map((t) => t.startTier)).toEqual([1, 2, 3, 4]);
		for (const country of ["England", "Spain"]) {
			expect(trader.lines.some((l) => l.startsWith(`${country}: kupna `))).toBe(
				true,
			);
		}
	});
});

describe("buildTransfersReport", () => {
	it("is the sequential run of the same tasks", () => {
		const built = buildTransfersReport(input, {
			seasons: 3,
			runs: 1,
			seed: 9,
			engine: "analytic",
			firstYear: 2024,
			now: () => 0,
		});
		// Both sides of the report run with generations.
		const generated = (variant: "A" | "B") =>
			simulateTrainingRun(input, {
				seasons: 3,
				engine: "analytic",
				firstYear: 2024,
				runSeed: runSeedOf(9, 1),
				variant,
				transfers: true,
				generations: true,
			});
		const manual = summarizeTransfersReport(
			[generated("A")],
			[generated("B")],
			{ seasons: 3, runs: 1, seed: 9, ms: 0 },
		);
		expect(built.lines).toEqual(manual.lines);
	});
});
