import { describe, expect, it } from "vitest";

import { reportWorld } from "../test-kit/report-world";
import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import { careerLeagueOf } from "./career-leagues";
import {
	buildDevelopmentReport,
	type DevelopmentLeague,
	type DevelopmentReportInput,
	simulateWorld,
	type WorldSeason,
} from "./development-report";
import {
	blamelessRelegations,
	CAREER_LEAGUE_SIZES,
	type CareerLeagueId,
} from "./season-transition";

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

describe("simulateWorld afterMatches", () => {
	const input = world();
	const opts = {
		seasons: 2,
		runSeed: 7,
		develop: true,
		engine: "analytic" as const,
	};
	const plain = simulateWorld(input, opts);

	it("hands over the played leagues with a kickoff rating per match", () => {
		const seen: number[] = [];
		simulateWorld(input, {
			...opts,
			afterMatches: (played) => {
				seen.push(played.season);
				expect(played.leagues).toHaveLength(6);
				for (const l of played.leagues) {
					expect(l.matchRatings).toHaveLength(l.results.length);
					expect(l.results).toHaveLength(
						l.clubIds.length * (l.clubIds.length - 1),
					);
				}
				return played.squads;
			},
		});
		expect(seen).toEqual([1, 2]);
	});

	it("leaves the output identical when it changes nothing", () => {
		const same = simulateWorld(input, {
			...opts,
			afterMatches: (played) => played.squads,
		});
		expect(same.seasons).toEqual(plain.seasons);
		expect(valuesOf(same.squads)).toEqual(valuesOf(plain.squads));
		expect(same.coachInfo).toEqual(plain.coachInfo);
	});

	it("applies the returned squads before the development, shadow world included", () => {
		const boosted = simulateWorld(input, {
			...opts,
			afterMatches: (played) =>
				new Map(
					[...played.squads].map(([clubId, squad]) => [
						clubId,
						squad.map((p) => ({
							...p,
							values: { ...p.values, finishing: 99.9 },
						})),
					]),
				),
		});
		const finishing = (w: typeof plain) =>
			[...w.squads.values()].flat().map((p) => p.values.finishing);
		expect(Math.min(...finishing(boosted))).toBeGreaterThan(
			Math.max(...finishing(plain)),
		);
		// The shadow world got the same change: rank and zero stay comparable.
		expect(
			Math.abs((boosted.coachInfo?.rank ?? 0) - (boosted.coachInfo?.zero ?? 0)),
		).toBeLessThan(0.5);
	});
});

describe("simulateWorld beforeSeason", () => {
	const input = world();
	const opts = {
		seasons: 2,
		runSeed: 7,
		develop: true,
		engine: "analytic" as const,
	};
	const plain = simulateWorld(input, opts);

	it("gets the new composition from season 2 and changes nothing by itself", () => {
		const seen: number[] = [];
		const nextLeagues: Record<number, number[]>[] = [];
		const same = simulateWorld(input, {
			...opts,
			seasons: 3,
			onSeason: (s) => nextLeagues.push(s.nextLeagues),
			beforeSeason: ({ season, leagues, squads }) => {
				seen.push(season);
				expect(
					Object.fromEntries(leagues.map((l) => [l.leagueApiId, l.clubIds])),
				).toEqual(nextLeagues[season - 2]);
				expect(leagues.map((l) => l.tier)).toEqual([1, 2, 3, 4, 5, 5]);
				return squads;
			},
		});
		expect(seen).toEqual([2, 3]);
		expect(same.seasons.slice(0, 2)).toEqual(plain.seasons);
	});

	it("plays and develops a moved player at his new club, his changes reach the shadow", () => {
		const moved = input.squads.get(1)?.[0]?.playerId ?? 0;
		const values: number[] = [];
		const run = simulateWorld(input, {
			...opts,
			beforeSeason: ({ squads }) => {
				const player = squads.get(1)?.find((p) => p.playerId === moved);
				if (!player) throw new Error("no player");
				return new Map(squads)
					.set(1, squads.get(1)?.filter((p) => p !== player) ?? [])
					.set(140, [...(squads.get(140) ?? []), { ...player, clubId: 140 }]);
			},
			afterMatches: ({ season, squads }) => {
				const p = squads
					.get(season === 1 ? 1 : 140)
					?.find((x) => x.playerId === moved);
				values.push(p?.values.finishing ?? Number.NaN);
				if (season === 1) return squads;
				// A gain earned at the new club.
				return new Map(
					[...squads].map(([clubId, squad]) => [
						clubId,
						squad.map((x) =>
							x.playerId === moved
								? { ...x, values: { ...x.values, finishing: 99.9 } }
								: x,
						),
					]),
				);
			},
		});
		expect(values.every(Number.isFinite)).toBe(true);
		const ids = [...run.squads.values()].flat().map((p) => p.playerId);
		expect(ids.filter((id) => id === moved)).toHaveLength(1);
		expect(ids).toHaveLength(new Set(ids).size);
		const after = run.squads.get(140)?.find((p) => p.playerId === moved);
		expect(after?.clubId).toBe(140);
		expect(after?.values.finishing).toBeGreaterThan(90);
		// Both worlds got the gain although the shadow keeps him at his old club.
		expect(
			Math.abs((run.coachInfo?.rank ?? 0) - (run.coachInfo?.zero ?? 0)),
		).toBeLessThan(0.5);
	});
});

describe("simulateWorld with Spain", () => {
	const opts = {
		seasons: 2,
		runSeed: 7,
		develop: false,
		engine: "analytic" as const,
	};
	const play = (input: DevelopmentReportInput, seasons = 2) => {
		const seen: WorldSeason[] = [];
		simulateWorld(input, { ...opts, seasons, onSeason: (s) => seen.push(s) });
		return seen;
	};
	const isEngland = (leagueApiId: number) =>
		careerLeagueOf(leagueApiId).country === "England";

	it("plays England as without Spain", () => {
		const both = play(reportWorld(["England", "Spain"]));
		const alone = play(reportWorld(["England"]));
		expect(both).toHaveLength(2);
		for (const [i, s] of both.entries()) {
			expect(s.leagues.filter((l) => isEngland(l.leagueApiId))).toEqual(
				alone[i]?.leagues,
			);
			expect(s.moves.filter((m) => isEngland(m.from))).toEqual(alone[i]?.moves);
			expect(alone[i]?.dragged).toEqual([]);
		}
	});

	it("ends the season of Spain by its rules, the league sizes stay", () => {
		for (const s of play(reportWorld(["England", "Spain"]))) {
			const down = [1, 2, 3, 4].map(
				(tier) =>
					s.moves.filter(
						(m) =>
							!isEngland(m.from) &&
							m.kind === "relegated" &&
							careerLeagueOf(m.from).tier === tier,
					).length,
			);
			expect(down).toEqual([3, 4, 10, 27]);
			for (const [id, clubs] of Object.entries(s.nextLeagues)) {
				expect(clubs).toHaveLength(CAREER_LEAGUE_SIZES[Number(id) as 39]);
			}
		}
	});

	it("reports a reserve team its senior team sent down, blameless from a safe place", () => {
		const base = reportWorld(["Spain"]);
		const tierOf = new Map(
			base.leagues.flatMap((l) => l.clubs.map((c) => [c.clubId, l.tier])),
		);
		const [reserve, senior] = [...(base.spain?.seniors ?? [])].find(
			([r, s]) => tierOf.get(s) === (tierOf.get(r) ?? 0) - 1,
		) as [number, number];
		// The senior team finishes last, the reserve team near the top.
		const [season] = play(
			reportWorld(
				["England", "Spain"],
				new Map([
					[senior, 20],
					[reserve, 85],
				]),
			),
			1,
		);
		if (!season) throw new Error("no season");
		expect(season.dragged.map((d) => d.clubId)).toContain(reserve);
		expect(season.moves.find((m) => m.clubId === reserve)?.kind).toBe(
			"relegated",
		);
		const tables = Object.fromEntries(
			season.leagues.map((l) => [l.leagueApiId, l.table]),
		);
		expect(
			blamelessRelegations({ tables, dragged: season.dragged }).has(reserve),
		).toBe(true);
	});

	it("needs the club data of Spain", () => {
		const { spain: _spain, ...input } = reportWorld(["England", "Spain"]);
		expect(() => play(input, 1)).toThrow(/Spain/);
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
