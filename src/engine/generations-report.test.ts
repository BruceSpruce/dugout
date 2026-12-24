import { describe, expect, it } from "vitest";

import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import type {
	DevelopmentLeague,
	DevelopmentReportInput,
} from "./development-report";
import {
	buildGenerationsReport,
	ELEVEN_AGE_RANGE,
	GENERATIONS_RELEGATION_MARGIN_PP,
	LEVEL_MARGIN,
	summarizeGenerationsReport,
} from "./generations-report";
import { CAREER_LEAGUE_SIZES, type CareerLeagueId } from "./season-transition";
import {
	runSeedOf,
	simulateTrainingRun,
	type TrainingRun,
} from "./training-report";
import { TRANSFERS } from "./transfers";
import { TRANSFERS_PER_COACH_RANGE } from "./transfers-report";

const LEAGUES: [CareerLeagueId, number][] = [
	[39, 1],
	[40, 2],
	[41, 3],
	[42, 4],
	[900001, 5],
	[900002, 5],
];

const SPEC: [Position, number][] = [
	["Goalkeeper", 3],
	["Defender", 8],
	["Midfielder", 8],
	["Attacker", 6],
];

/** The six career leagues at their real sizes; young, prime, old and unknown ages. */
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
					const born = [2005, 1998, 1988, null][playerId % 4] ?? null;
					birthDates.set(playerId, born === null ? null : `${born}-03-15`);
				}
			}
			squads.set(clubId, squad);
		}
		leagues.push({ leagueApiId, tier, clubs });
	}
	return { leagues, squads, birthDates };
}

const input = world();
type Squads = Map<number, PlayerAttributes[]>;
type Seen = { season: number; at: "summer" | "end"; squads: Squads };
const SEASONS = 3;
const run = (
	generations: boolean,
	opts: { variant?: "A" | "B"; runSeed?: number; seen?: Seen[] } = {},
) =>
	simulateTrainingRun(input, {
		seasons: SEASONS,
		engine: "analytic",
		firstYear: 2024,
		runSeed: opts.runSeed ?? 5,
		variant: opts.variant ?? "B",
		transfers: true,
		generations,
		onSquads: (season, at, squads) => opts.seen?.push({ season, at, squads }),
	});
const seen: Seen[] = [];
const a = run(false);
const b = run(true, { seen });

const playersOf = (squads: Squads) =>
	new Map([...squads.values()].flat().map((p) => [p.playerId, p] as const));
const at = (season: number, when: Seen["at"], from = seen) => {
	const found = from.find((s) => s.season === season && s.at === when);
	if (!found) throw new Error(`no squads ${season} ${when}`);
	return playersOf(found.squads);
};
const total = (r: TrainingRun, pick: "retired" | "joined", season?: number) =>
	r.generations
		.filter((g) => season === undefined || g.season === season)
		.reduce((n, g) => n + g[pick], 0);

describe("simulateTrainingRun with generations", () => {
	it("leaves the input alone and gives every player of the start a potential", () => {
		expect(input).toEqual(world());
		for (const p of at(1, "end").values()) {
			expect(p.potential).toEqual(expect.any(Number));
		}
	});

	it("retires and adds the counted players every summer, with new ids", () => {
		const highest = Math.max(...playersOf(input.squads).keys());
		const known = new Set(playersOf(input.squads).keys());
		for (const season of [2, 3]) {
			const before = at(season - 1, "end");
			const after = at(season, "summer");
			const joined = [...after.keys()].filter((id) => !before.has(id));
			const retired = [...before.keys()].filter((id) => !after.has(id));
			expect(joined).toHaveLength(total(b, "joined", season));
			expect(retired).toHaveLength(total(b, "retired", season));
			expect(joined.length).toBeGreaterThan(0);
			expect(retired.length).toBeGreaterThan(0);
			for (const id of joined) {
				expect(id).toBeGreaterThan(highest);
				expect(known.has(id)).toBe(false);
				known.add(id);
			}
		}
	});

	it("develops the players, the academy ones towards their potential", () => {
		const summer = at(2, "summer");
		const end = at(3, "summer");
		const start = playersOf(input.squads);
		const gain = (ids: number[]) => {
			const diffs = ids.flatMap((id) => {
				const now = end.get(id);
				const was = summer.get(id);
				return now && was ? [now.overall - was.overall] : [];
			});
			expect(diffs.length).toBeGreaterThan(0);
			return diffs.reduce((s, x) => s + x, 0) / diffs.length;
		};
		const joined = [...summer.keys()].filter((id) => !start.has(id));
		expect(gain(joined)).toBeGreaterThan(0.5);
		// Born in 1988: they decline.
		expect(gain([...start.keys()].filter((id) => id % 4 === 2))).toBeLessThan(
			0,
		);
	});

	it("runs in variant A too, without training and transfers", () => {
		const own: Seen[] = [];
		const plain = run(true, { variant: "A", seen: own });
		expect(total(plain, "joined")).toBeGreaterThan(0);
		expect(plain.transfers).toEqual([]);
		expect(plain.minBalanceAfterPay).toBe(Number.POSITIVE_INFINITY);
		expect(at(3, "end", own).size).toBeGreaterThan(0);
	});

	it("measures the squads of every season and keeps them in the bounds", () => {
		expect(b.squads).toHaveLength(SEASONS);
		for (const season of b.squads) {
			expect(season.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
			for (const t of season) {
				expect(t.elevenOverall).toBeGreaterThan(0);
				expect(t.elevenAge).toBeGreaterThan(16);
				expect(t.stars.reduce((n, x) => n + x, 0)).toBeGreaterThan(0);
			}
		}
		expect(b.squadSizes.outOfBounds).toBe(0);
		expect(b.squadSizes.min).toBeGreaterThanOrEqual(TRANSFERS.squad.min);
		for (const t of b.transfers) {
			expect(t.youngUp).toBeLessThanOrEqual(t.upTier);
			expect(t.youngSame).toBeLessThanOrEqual(t.sameTier);
			expect(t.youngDown).toBeLessThanOrEqual(t.downTier);
		}
		expect(JSON.parse(JSON.stringify(b))).toEqual(b);
	});

	it("without the option nobody joins, retires or has a potential", () => {
		const own: Seen[] = [];
		const without = run(false, { seen: own });
		expect(without).toEqual(a);
		expect(a.generations).toEqual([]);
		expect(a.squads.flat().flatMap((t) => t.stars)).toEqual(
			Array(SEASONS * 5 * 5).fill(0),
		);
		expect([...at(3, "end", own).keys()].sort((x, y) => x - y)).toEqual(
			[...playersOf(input.squads).keys()].sort((x, y) => x - y),
		);
		expect([...at(3, "end", own).values()].some((p) => "potential" in p)).toBe(
			false,
		);
	});

	it("is deterministic", () => {
		expect(run(true)).toEqual(b);
		expect(run(true, { runSeed: 6 })).not.toEqual(b);
	});
});

describe("summarizeGenerationsReport", () => {
	const meta = { seasons: SEASONS, runs: 1, seed: 5, ms: 0 };
	/** Hand-made measures inside every gate. */
	const good = structuredClone(b);
	const calm = structuredClone(a);
	for (const r of [calm, good]) {
		for (const t of r.squads.flat()) {
			t.elevenOverall = 50;
			t.elevenAge = 26;
		}
		for (const s of r.seasons.flat()) {
			s.pointsStd = 15;
			s.promoted = 100;
			s.promotedRelegated = 40;
		}
		for (const t of r.transfers) {
			const coaches =
				r.training[t.season - 1]?.find((x) => x.tier === t.tier)?.coaches ?? 0;
			t.count = coaches / 4;
		}
	}
	const check = (mutate: (r: TrainingRun) => void) => {
		const copy = structuredClone(good);
		mutate(copy);
		return summarizeGenerationsReport([calm], [copy], meta);
	};
	const last = (r: TrainingRun) => r.squads.slice(1).flat();

	it("passes a calm world and prints a row per season and tier", () => {
		const report = check(() => {});
		expect(report.failed).toEqual([]);
		expect(report.exitCode).toBe(0);
		expect(report.lines.at(-1)).toBe("→ PASS");
		expect(report.lines.join("\n")).toContain("prośby o odejście");
		expect(report.transfersPerCoach).toBeCloseTo(0.5, 9);
		expect(report.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
	});

	const fails = (mutate: (r: TrainingRun) => void, what: string) => {
		const report = check(mutate);
		expect(report.exitCode).toBe(1);
		expect(report.failed.join()).toContain(what);
	};

	it("fails a level that rises or falls", () => {
		// The last five seasons are all three here, season 1 among them: two thirds of the change.
		const change = (d: number) => (r: TrainingRun) => {
			for (const t of last(r)) t.elevenOverall += d * 1.5;
		};
		fails(change(LEVEL_MARGIN + 0.1), "siła poziom 1");
		fails(change(-LEVEL_MARGIN - 0.1), "siła poziom 5");
		expect(check(change(LEVEL_MARGIN - 0.1)).failed).toEqual([]);
	});

	it("fails best elevens that are too old or too young", () => {
		const age = (value: number) => (r: TrainingRun) => {
			for (const t of r.squads.flat()) t.elevenAge = value;
		};
		fails(age(ELEVEN_AGE_RANGE.max + 0.1), "wiek poziom 1");
		fails(age(ELEVEN_AGE_RANGE.min - 0.1), "wiek poziom 1");
	});

	it("fails too few or too many transfers, also only in the last seasons", () => {
		const share = (value: number, from: number) => (r: TrainingRun) => {
			for (const t of r.transfers) {
				if (t.season >= from) t.count *= value / 0.5;
			}
		};
		fails(share(TRANSFERS_PER_COACH_RANGE.max + 0.05, 1), "na trenera");
		fails(share(TRANSFERS_PER_COACH_RANGE.min - 0.05, 1), "na trenera");
		fails(
			share(TRANSFERS_PER_COACH_RANGE.min - 0.05, 1),
			"w ostatnich sezonach",
		);
		const report = summarizeGenerationsReport(
			[calm],
			[
				{
					...good,
					squads: Array(8).fill(good.squads[0]),
					seasons: Array(8).fill(good.seasons[0]),
					training: Array(8).fill(good.training[0]),
					transfers: Array.from({ length: 8 }, (_, i) =>
						good.transfers
							.filter((t) => t.season === 2)
							.map((t) => ({
								...t,
								season: i + 1,
								count: t.count * (i < 3 ? 1.2 : 0.65),
							})),
					).flat(),
				},
			],
			{ ...meta, seasons: 8 },
		);
		expect(report.failed).toContain("transfery w ostatnich sezonach");
		expect(report.failed).not.toContain("transfery na trenera");
	});

	it("fails more immediate relegations than A + 3 pp, not fewer", () => {
		const relegated = (d: number) => (r: TrainingRun) => {
			for (const s of r.seasons.flat()) s.promotedRelegated = 40 + d;
		};
		fails(relegated(GENERATIONS_RELEGATION_MARGIN_PP + 1), "spadki");
		expect(check(relegated(GENERATIONS_RELEGATION_MARGIN_PP)).failed).toEqual(
			[],
		);
		expect(check(relegated(-20)).failed).toEqual([]);
	});

	it("fails the points spread, the balance and the squad bounds", () => {
		fails((r) => {
			for (const s of r.seasons.flat()) s.pointsStd = 40;
		}, "std pkt");
		fails((r) => {
			r.minBalanceAfterPay = -0.5;
		}, "saldo");
		fails((r) => {
			r.squadSizes.outOfBounds = 1;
		}, "wielkość kadr");
	});
});

describe("buildGenerationsReport", () => {
	it("is the sequential run of the same tasks", () => {
		const built = buildGenerationsReport(input, {
			seasons: SEASONS,
			runs: 1,
			seed: 9,
			engine: "analytic",
			firstYear: 2024,
			now: () => 0,
		});
		const runSeed = runSeedOf(9, 1);
		const manual = summarizeGenerationsReport(
			[run(false, { runSeed })],
			[run(true, { runSeed })],
			{ seasons: SEASONS, runs: 1, seed: 9, ms: 0 },
		);
		expect(built.lines).toEqual(manual.lines);
	});
});
