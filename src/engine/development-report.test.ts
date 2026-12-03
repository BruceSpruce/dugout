import { describe, expect, it } from "vitest";

import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import {
	buildDevelopmentReport,
	type DevelopmentLeague,
	type DevelopmentReportInput,
	simulateWorld,
} from "./development-report";
import { CAREER_LEAGUE_SIZES, type CareerLeagueId } from "./season-transition";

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

/**
 * The smallest world transitionWorld accepts: the six career leagues at their real sizes (140
 * clubs), 15 players per club, strength falling with the tier and the table place.
 */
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
					// Young, prime, old and unknown ages.
					const born = [2003, 1998, 1990, null][playerId % 4] ?? null;
					birthDates.set(playerId, born === null ? null : `${born}-03-15`);
				}
			}
			squads.set(clubId, squad);
		}
		leagues.push({ leagueApiId, tier, clubs });
	}
	return { leagues, squads, birthDates };
}

const valuesOf = (squads: Map<number, PlayerAttributes[]>) =>
	[...squads.values()].flat().map((p) => p.values);

describe("simulateWorld", () => {
	const input = world();
	const opts = { seasons: 3, runSeed: 7 };
	const a = simulateWorld(input, { ...opts, develop: false });
	const b = simulateWorld(input, { ...opts, develop: true });

	it("A keeps the attributes, B changes them", () => {
		expect(valuesOf(a.squads)).toEqual(valuesOf(input.squads));
		expect(valuesOf(b.squads)).not.toEqual(valuesOf(input.squads));
		expect(a.coachInfo).toBeNull();
		expect(b.coachInfo).not.toBeNull();
		expect(b.coachInfo?.rank).toEqual(expect.any(Number));
		expect(b.coachInfo?.zero).toEqual(expect.any(Number));
		// Rank offsets sum to 0 per league, so the mean overall stays close to coach 0.
		expect(
			Math.abs((b.coachInfo?.rank ?? 0) - (b.coachInfo?.zero ?? 0)),
		).toBeLessThan(0.5);
		// ...but they do move the individual squads.
		expect(b.coachInfo?.rank).not.toBe(b.coachInfo?.zero);
	});

	it("coachMax 0: B equals its coach-0 shadow", () => {
		const zero = simulateWorld(input, { ...opts, develop: true, coachMax: 0 });
		expect(zero.coachInfo?.rank).toBe(zero.coachInfo?.zero);
		// Season 1 is played before any development: the same points as with the rank offsets.
		const std = (w: typeof b) =>
			[...(w.seasons[0]?.values() ?? [])].map((t) => t.pointsStd);
		expect(std(zero)).toEqual(std(b));
	});

	it("measures every tier in every season; season 1 is the same in A and B", () => {
		expect(a.seasons).toHaveLength(3);
		for (const season of [...a.seasons, ...b.seasons]) {
			expect([...season.keys()]).toEqual([1, 2, 3, 4, 5]);
		}
		const pointsStd = (s: Map<number, { pointsStd: number }> | undefined) =>
			[...(s?.values() ?? [])].map((t) => t.pointsStd);
		expect(pointsStd(b.seasons[0])).toEqual(pointsStd(a.seasons[0]));
		// Nobody is promoted before season 1; from season 2 on every tier but the top gets clubs.
		expect(a.seasons[0]?.get(2)?.promoted).toBe(0);
		expect(a.seasons[1]?.get(1)?.promoted).toBe(3);
		expect(a.seasons[1]?.get(4)?.promoted).toBe(2);
		expect(a.seasons[1]?.get(5)?.promoted).toBe(0);
		// League One: 2 + playoff up, 4 down.
		expect(a.seasons[0]?.get(3)?.moved).toBe(7);
	});

	it("is deterministic for the same seed", () => {
		const again = simulateWorld(input, { ...opts, develop: true });
		expect(again.seasons).toEqual(b.seasons);
		expect(valuesOf(again.squads)).toEqual(valuesOf(b.squads));
	});
});

describe("buildDevelopmentReport", () => {
	it("prints a PASS/FAIL line and the gate summary", () => {
		const report = buildDevelopmentReport(world(), {
			seasons: 2,
			runs: 1,
			seed: 3,
			engine: "analytic",
			now: () => 0,
		});
		expect(report.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
		expect(report.lines.at(-1)).toMatch(/^→ (PASS|FAIL)/);
		expect(report.exitCode).toBe(report.failed.length === 0 ? 0 : 1);
	});
});
