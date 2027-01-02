import { describe, expect, it } from "vitest";

import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import {
	type BackgroundGroup,
	type BackgroundInput,
	type BackgroundRun,
	simulateBackgroundRun,
} from "./background-world";
import type { AcademyStanding } from "./generations";
import {
	buildBackgroundReport,
	ELEVEN_AGE_RANGE,
	LEVEL_MARGIN,
	SPREAD_SHARE_RANGE,
	summarizeBackgroundReport,
} from "./generations-report";
import type { CareerLeagueId } from "./season-transition";
import { runSeedOf } from "./training-report";
import { TRANSFERS } from "./transfers";

const SPEC: [Position, number][] = [
	["Goalkeeper", 3],
	["Defender", 8],
	["Midfielder", 8],
	["Attacker", 6],
];
const LEAGUES: [CareerLeagueId, string, number][] = [
	[135, "Italy", 65],
	[94, "Portugal", 60],
];
const SEASONS = 4;

/** Two leagues of ten clubs and a pool of ten; young, prime, old and unknown ages. */
function world(): BackgroundInput {
	let clubId = 0;
	let playerId = 0;
	const squads = new Map<number, PlayerAttributes[]>();
	const birthDates = new Map<number, string | null>();
	const standings = new Map<number, AcademyStanding>();
	const clubsOf = (level: number, strengthOffset: number) =>
		Array.from({ length: 10 }, (_, k) => {
			clubId++;
			const squad: PlayerAttributes[] = [];
			for (const [position, n] of SPEC) {
				for (let i = 0; i < n; i++) {
					playerId++;
					const values = flatValues(level - k - i);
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
			standings.set(clubId, {
				strengthOffset,
				position: k + 1,
				clubs: 10,
				spread: 1,
			});
			return { clubId, name: `C${clubId}` };
		});
	const groups = LEAGUES.map(([leagueApiId, name, level]): BackgroundGroup => {
		const clubs = clubsOf(level, 70 - level);
		return { name, clubs, league: { leagueApiId, tier: 1, clubs } };
	});
	groups.push({ name: "pool", clubs: clubsOf(50, 20), league: null });
	return { groups, squads, birthDates, standings };
}

const input = world();
type Seen = Map<number, PlayerAttributes[]>[];
const run = (anchored: boolean, seen?: Seen, runSeed = 5) =>
	simulateBackgroundRun(input, {
		seasons: SEASONS,
		runSeed,
		anchored,
		engine: "analytic",
		firstYear: 2024,
		onSquads: (_, squads) => seen?.push(squads),
	});
const seen: Seen = [];
const a = run(false);
const b = run(true, seen);

describe("simulateBackgroundRun", () => {
	it("leaves the input alone, is deterministic and plain data", () => {
		expect(input).toEqual(world());
		expect(run(true)).toEqual(b);
		expect(run(true, undefined, 6)).not.toEqual(b);
		expect(JSON.parse(JSON.stringify(b))).toEqual(b);
	});

	it("keeps the clubs of every group and the sizes of their squads in the bounds", () => {
		expect(b.seasons).toHaveLength(SEASONS);
		for (const season of b.seasons) {
			expect(season.map((g) => g.strengths.length)).toEqual([10, 10, 10]);
			for (const g of season) {
				expect(g.minSquad).toBeGreaterThanOrEqual(TRANSFERS.squad.min);
				expect(g.maxSquad).toBeLessThanOrEqual(TRANSFERS.squad.max);
			}
		}
	});

	it("starts both variants alike and moves no player between clubs", () => {
		expect(a.seasons[0]).toEqual(b.seasons[0]);
		const clubOf = new Map<number, number>();
		for (const squads of seen) {
			for (const [clubId, squad] of squads) {
				for (const p of squad) {
					expect(clubOf.get(p.playerId) ?? clubId).toBe(clubId);
					clubOf.set(p.playerId, clubId);
				}
			}
		}
	});

	it("renews the pool like a league, without matches", () => {
		for (const season of b.seasons.slice(1)) {
			for (const g of season) expect(g.joined).toBeGreaterThanOrEqual(20);
		}
		const first = seen[0];
		const last = seen.at(-1);
		const poolClub = input.groups[2]?.clubs[0]?.clubId ?? 0;
		const ids = (squads?: Map<number, PlayerAttributes[]>) =>
			new Set((squads?.get(poolClub) ?? []).map((p) => p.playerId));
		const gone = [...ids(first)].filter((id) => !ids(last).has(id));
		expect(gone.length).toBeGreaterThan(0);
	});

	it("gives the academies the potentials of the standing in B only", () => {
		const potential = (r: BackgroundRun, g: number) => {
			const rows = r.seasons.map((season) => season[g]);
			return (
				rows.reduce((s, x) => s + (x?.potentialSum ?? 0), 0) /
				rows.reduce((s, x) => s + (x?.joined ?? 0), 0)
			);
		};
		expect(potential(a, 2)).toBeGreaterThan(potential(b, 2) + 8);
		expect(potential(b, 0)).toBeGreaterThan(potential(b, 1));
		expect(potential(b, 1)).toBeGreaterThan(potential(b, 2));
	});
});

describe("summarizeBackgroundReport", () => {
	const names = input.groups.map((g) => g.name);
	const meta = { seasons: 20, runs: 1, seed: 5, ms: 0 };
	/** Hand-made runs of 20 equal seasons, inside every gate. */
	const calm = (): BackgroundRun => ({
		runSeed: 1,
		seasons: Array.from({ length: 20 }, () =>
			names.map(() => ({
				strengths: [70, 60, 50],
				elevenAge: 26,
				minSquad: 25,
				maxSquad: 50,
				joined: 7,
				potentialSum: 350,
			})),
		),
	});
	const failedOf = (
		mutate: (g: BackgroundRun["seasons"][number][number]) => void,
		from = 16,
	) => {
		const runB = calm();
		for (const season of runB.seasons.slice(from - 1)) {
			if (season[1]) mutate(season[1]);
		}
		const report = summarizeBackgroundReport(names, [calm()], [runB], meta);
		expect(report.exitCode).toBe(report.failed.length > 0 ? 1 : 0);
		return report.failed;
	};

	it("passes a calm background", () => {
		const report = summarizeBackgroundReport(names, [calm()], [calm()], meta);
		expect(report.failed).toEqual([]);
		expect(report.exitCode).toBe(0);
		expect(report.lines.at(-1)).toBe("→ PASS");
		expect(report.groups.map((g) => g.name)).toEqual(names);
		expect(report.groups[0]).toMatchObject({
			levelFirst: 60,
			levelLast: 60,
			spreadShare: 1,
			order: 1,
			potential: 50,
		});
	});

	it("does not gate variant A", () => {
		const bad = calm();
		for (const g of bad.seasons.slice(15).flat()) g.strengths = [90, 90, 90];
		const report = summarizeBackgroundReport(names, [bad], [calm()], meta);
		expect(report.failed).toEqual([]);
	});

	it("fails a league that rises or falls, by the last five seasons", () => {
		const moved = (d: number, from?: number) =>
			failedOf((g) => {
				g.strengths = g.strengths.map((s) => s + d);
			}, from);
		expect(moved(LEVEL_MARGIN + 0.1)).toEqual(["siła Portugal"]);
		expect(moved(-LEVEL_MARGIN - 0.1)).toEqual(["siła Portugal"]);
		expect(moved(LEVEL_MARGIN - 0.1)).toEqual([]);
		// One season of five.
		expect(moved(LEVEL_MARGIN + 0.1, 20)).toEqual([]);
	});

	it("fails clubs that become alike or drift apart", () => {
		const scaled = (share: number) =>
			failedOf((g) => {
				g.strengths = [60 + 10 * share, 60, 60 - 10 * share];
			});
		expect(scaled(SPREAD_SHARE_RANGE.min - 0.01)).toEqual(["rozrzut Portugal"]);
		expect(scaled(SPREAD_SHARE_RANGE.max + 0.01)).toEqual(["rozrzut Portugal"]);
		expect(scaled(SPREAD_SHARE_RANGE.min + 0.01)).toEqual([]);
	});

	it("fails elevens too young or too old and squads out of the bounds", () => {
		for (const age of [ELEVEN_AGE_RANGE.min - 0.1, ELEVEN_AGE_RANGE.max + 0.1])
			expect(
				failedOf((g) => {
					g.elevenAge = age;
				}),
			).toEqual(["wiek Portugal"]);
		// Any season from the second.
		expect(
			failedOf((g) => {
				g.minSquad = TRANSFERS.squad.min - 1;
			}, 20),
		).toEqual(["kadry Portugal"]);
		expect(
			failedOf((g) => {
				g.maxSquad = TRANSFERS.squad.max + 1;
			}, 2),
		).toEqual(["kadry Portugal"]);
	});
});

describe("buildBackgroundReport", () => {
	it("is the sequential run of the same tasks", () => {
		const built = buildBackgroundReport(input, {
			seasons: SEASONS,
			runs: 1,
			seed: 9,
			engine: "analytic",
			firstYear: 2024,
			now: () => 0,
		});
		const runSeed = runSeedOf(9, 1);
		const manual = summarizeBackgroundReport(
			input.groups.map((g) => g.name),
			[run(false, undefined, runSeed)],
			[run(true, undefined, runSeed)],
			{ seasons: SEASONS, runs: 1, seed: 9, ms: 0 },
		);
		expect(built.lines).toEqual(manual.lines);
	});
});
