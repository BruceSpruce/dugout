import { describe, expect, it } from "vitest";
import promotionFixture from "./__fixtures__/promotion-world.json";
import type { Counters, PlayerInput, Position } from "./attributes";
import {
	buildCalibrationReport,
	buildPromotionReport,
	type CalibrationReportInput,
	calibrationFitInput,
	coachRatingOffsets,
	GOALS_RANGE,
	INJURIES_PER_MATCH_RANGE,
	LINEUP_FITNESS_RANGE,
	leagueRange,
	POINTS_STD_RANGE,
	type PromotionLeague,
	type PromotionReportInput,
	pointsStdRange,
	tiredElevenLambda,
} from "./calibration-report";
import { COACH_EFFECT } from "./coach-effect";
import type { MatchModel } from "./match";
import { STATE_MODEL, type StateModel } from "./player-state";
import { doubleRoundRobin } from "./schedule";
import { DEFAULT_TACTIC } from "./tactics";
import { computeTierAttributes } from "./tier-strength";

const counters = (goals: number): Counters => ({
	goals,
	penaltyScored: 0,
	shotsTotal: goals * 4,
	shotsOn: goals * 2,
	assists: goals,
	passesKey: 5 + goals,
	passesTotal: 500,
	dribblesSuccess: 5,
	tackles: 20,
	interceptions: 10,
	blocks: 5,
	duels: 100,
	duelsWon: 50,
	dribblesPast: 5,
	saves: 20,
	goalsConceded: 20,
	penaltySaved: 0,
	foulsCommitted: 10,
	yellowCards: 2,
	yellowRedCards: 0,
	redCards: 0,
});

const POSITIONS: Position[] = [
	"Goalkeeper",
	...Array<Position>(5).fill("Defender"),
	...Array<Position>(5).fill("Midfielder"),
	...Array<Position>(4).fill("Attacker"),
];

const N_CLUBS = 20;

function build(): CalibrationReportInput {
	const clubs = Array.from({ length: N_CLUBS }, (_, i) => ({
		clubId: i + 1,
		name: `Club ${i + 1}`,
		apiId: 100 + i + 1,
	}));
	const players: PlayerInput[] = [];
	let id = 1;
	for (const c of clubs) {
		POSITIONS.forEach((position, k) => {
			players.push({
				playerId: id,
				name: `Player ${id}`,
				clubId: c.clubId,
				position,
				// Starters play a lot, reserves little; quality falls with club number.
				minutes: k % 2 === 0 ? 2800 - k * 20 : 600 + k * 30,
				ratingMinutes: 7.8 - c.clubId * 0.006 - (k % 3) * 0.1,
				clubPlayedMinutes: 38 * 90,
				heightCm: null,
				counters: counters(
					Math.max(0, Math.round(26 - c.clubId * 0.15) - (k % 4)),
				),
			});
			id++;
		});
	}
	// Double round-robin (circle method): 38 rounds x 10 matches, each pair home and away.
	const fixtures = [];
	const results = [];
	const ids = clubs.map((c) => c.clubId);
	for (let leg = 0; leg < 2; leg++) {
		for (let r = 0; r < N_CLUBS - 1; r++) {
			for (let i = 0; i < N_CLUBS / 2; i++) {
				const x = ids[i] ?? 0;
				const y = ids[N_CLUBS - 1 - i] ?? 0;
				const flip = ((i + r) % 2 === 0) !== (leg === 0);
				const h = flip ? y : x;
				const a = flip ? x : y;
				fixtures.push({
					round: leg * (N_CLUBS - 1) + r + 1,
					homeClubId: h,
					awayClubId: a,
				});
				// Results inside the PRD ranges, the stronger club (lower id) favoured:
				// 25% draws, ~44% home wins, ~2.7 goals per match.
				const k = results.length % 20;
				let score: [number, number];
				if (k < 5) score = [1, 1];
				else if (h < a) score = [2, 1];
				else score = k < 8 ? [2, 1] : [1, 2];
				results.push({
					homeClubId: h,
					awayClubId: a,
					homeGoals: score[0],
					awayGoals: score[1],
				});
			}
			ids.splice(1, 0, ids.pop() ?? 0);
		}
	}
	return { season: "39/2024", players, clubs, results, fixtures };
}

const SEASONS = 30;
const fixedNow = () => 0;
// Report and fit logic on the fast analytic match (numbers tuned on it); the event engine is the default.
// Calibrated for this synthetic league (its attack/defense offset differs from PL 2024).
const CALIBRATED_MATCH: MatchModel = {
	logBaseGoals: -0.15,
	homeAdvantage: 0.25,
	strengthBeta: 0.055,
	drawRho: -0.1,
};
// Explicit card rate for the synthetic league (yellows/match inside 3.6-4.8).
const YELLOW_OK: StateModel = { ...STATE_MODEL, yellowBase: 0.17 };

describe("buildCalibrationReport", () => {
	it("prints header, metrics, top 6, two lineup lines and a final verdict in <= 30 lines", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
		});
		expect([0, 3]).toContain(r.exitCode);
		expect(r.lines.length).toBeLessThanOrEqual(30);
		expect(r.lines[0]).toContain(`sezonów ${SEASONS}`);
		expect(r.lines[0]).toContain("seed 1");
		expect(r.lines[0]).toContain("ms/sezon");
		const text = r.lines.join("\n");
		for (const label of [
			"gole/mecz",
			"wygrane gosp. %",
			"remisy %",
			"wygrane gości %",
			"odch. std pkt",
			"mistrz pkt",
			"ostatni pkt",
			"Spearman",
		]) {
			expect(text).toContain(label);
		}
		expect(r.lines.filter((l) => /^ {0,1}\d\. /.test(l))).toHaveLength(6);
		expect(r.lines.filter((l) => l.includes("2·SE"))).toHaveLength(2);
		// (j) tactic info lines: style and formation, goals scored/conceded per match.
		expect(
			r.lines.filter((l) => /styl ofensywny vs defensywny\s+gole \d/.test(l)),
		).toHaveLength(1);
		expect(
			r.lines.filter((l) => /formacja 4-3-3 vs 5-3-2\s+gole \d/.test(l)),
		).toHaveLength(1);
		const last = r.lines[r.lines.length - 1] ?? "";
		expect(last.startsWith("→ PASS") || last.startsWith("→ FAIL (")).toBe(true);
		expect(r.exitCode === 0).toBe(last === "→ PASS");
	});

	it("fails with exit 3 and the gate name when goals leave the PRD range", () => {
		const model: MatchModel = {
			logBaseGoals: 1.5,
			homeAdvantage: 0.22,
			strengthBeta: 0.02,
			drawRho: 0,
		};
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model,
		});
		expect(r.exitCode).toBe(3);
		const last = r.lines[r.lines.length - 1] ?? "";
		expect(last).toMatch(/^→ FAIL \(.*goalsPerMatch/);
	});

	it("simulates with the input's model, which opts.model overrides", () => {
		const inflated: MatchModel = {
			logBaseGoals: 1.5,
			homeAdvantage: 0.22,
			strengthBeta: 0.02,
			drawRho: 0,
		};
		const input = { ...build(), model: inflated };
		const opts = {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic" as const,
		};
		const own = buildCalibrationReport(input, opts);
		expect(own.lines[own.lines.length - 1]).toMatch(
			/^→ FAIL \(.*goalsPerMatch/,
		);
		const overridden = buildCalibrationReport(input, {
			...opts,
			model: CALIBRATED_MATCH,
		});
		expect(overridden.lines[overridden.lines.length - 1]).not.toMatch(
			/goalsPerMatch/,
		);
	}, 15_000);

	it("passes all gates for a calibrated model on a 20-club league", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model: {
				// drawRho re-fitted after the slot-order fix: empty middle slots no longer shift strikers.
				logBaseGoals: -0.08,
				homeAdvantage: 0.25,
				strengthBeta: 0.055,
				drawRho: -0.13,
			},
		});
		expect(r.exitCode).toBe(0);
		expect(r.lines[r.lines.length - 1]).toBe("→ PASS");
	});

	it("fails on pointsStd when strength does not spread the table", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			// S-03 model: league averages inside the PRD ranges, table too flat.
			model: {
				logBaseGoals: 0.17,
				homeAdvantage: 0.22,
				strengthBeta: 0.02,
				drawRho: 0,
			},
		});
		expect(r.exitCode).toBe(3);
		expect(r.lines[r.lines.length - 1]).toBe("→ FAIL (pointsStd)");
	});

	it("fails on homeWinPct when home advantage is strongly negative", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model: {
				logBaseGoals: 0.17,
				homeAdvantage: -1,
				strengthBeta: 0.02,
				drawRho: 0,
			},
		});
		expect(r.exitCode).toBe(3);
		expect(r.lines[r.lines.length - 1]).toMatch(/^→ FAIL \(.*homeWinPct/);
	});

	it("fails on drawPct when goals are so rare that 0-0 dominates", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model: {
				logBaseGoals: -1.5,
				homeAdvantage: 0.22,
				strengthBeta: 0.02,
				drawRho: 0,
			},
		});
		expect(r.exitCode).toBe(3);
		expect(r.lines[r.lines.length - 1]).toMatch(/^→ FAIL \(.*drawPct/);
	});

	it("prints the card and state rows and passes the yellowsPerMatch gate", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model: CALIBRATED_MATCH,
			stateModel: YELLOW_OK,
		});
		const text = r.lines.join("\n");
		for (const label of [
			"żółte/mecz",
			"czerwone/mecz",
			"kontuzjowani/klub",
			"pauzy/klub/sezon",
			"kondycja 11",
			"kontuzje/mecz",
			"λ 11 przy kondycji 77% vs 100%",
		]) {
			expect(text).toContain(label);
		}
		const fitnessRow = r.lines.find((l) => l.startsWith("kondycja 11"));
		expect(fitnessRow).toMatch(/85–95 PASS$/);
		const injuryRow = r.lines.find((l) => l.startsWith("kontuzje/mecz"));
		expect(injuryRow).toMatch(/1\.32–1\.62 PASS$/);
		expect(r.lines.length).toBeLessThanOrEqual(30);
		expect(r.exitCode).toBe(0);
		expect(r.lines[r.lines.length - 1]).toBe("→ PASS");
	});

	// 3x yellows ban ~30 players per club and season: 15-man squads leave slots empty, so fewer
	// players are on the pitch and injuries per match fall below the baseline as well.
	it("fails only on yellowsPerMatch and injuriesPerMatch when yellow cards are 3x too frequent", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model: CALIBRATED_MATCH,
			stateModel: { ...YELLOW_OK, yellowBase: YELLOW_OK.yellowBase * 3 },
		});
		expect(r.exitCode).toBe(3);
		expect(r.lines[r.lines.length - 1]).toBe(
			"→ FAIL (yellowsPerMatch, injuriesPerMatch)",
		);
	});

	it("returns exit 1 and one line for an unknown club", () => {
		const r = buildCalibrationReport(build(), {
			seasons: SEASONS,
			club: "Nowhere FC",
		});
		expect(r.exitCode).toBe(1);
		expect(r.lines).toEqual(["Unknown club: Nowhere FC"]);
	});

	it("accepts --club by name (case-insensitive) and by apiId", () => {
		const byName = buildCalibrationReport(build(), {
			seasons: SEASONS,
			club: "club 3",
			now: fixedNow,
			engine: "analytic",
		});
		const byId = buildCalibrationReport(build(), {
			seasons: SEASONS,
			club: "103",
			now: fixedNow,
			engine: "analytic",
		});
		expect(byName.lines.join("\n")).toContain("test składu: Club 3");
		expect(byId.lines).toEqual(byName.lines);
	});

	it("is deterministic for the same seed and differs for another seed", () => {
		const a = buildCalibrationReport(build(), {
			seasons: 10,
			seed: 7,
			now: fixedNow,
			engine: "analytic",
		});
		const b = buildCalibrationReport(build(), {
			seasons: 10,
			seed: 7,
			now: fixedNow,
			engine: "analytic",
		});
		const c = buildCalibrationReport(build(), {
			seasons: 10,
			seed: 8,
			now: fixedNow,
			engine: "analytic",
		});
		expect(b.lines).toEqual(a.lines);
		expect(c.lines).not.toEqual(a.lines);
	});
});

describe("coachRatingOffsets", () => {
	it("maps every club by its table place: champion +max, last -max(1 - 2/n)", () => {
		const n = 24;
		const table = Array.from({ length: n }, (_, i) => ({
			clubId: 100 + i,
			position: i + 1,
		}));
		const offsets = coachRatingOffsets(table, 3);
		const max = COACH_EFFECT.maxRating;
		expect(offsets.size).toBe(n);
		expect(offsets.get(100)).toBeCloseTo(max, 10);
		expect(offsets.get(100 + n - 1)).toBeCloseTo(-max * (1 - 2 / n), 10);
		// max x (n + 2 - 2p) / n for every place.
		for (const { clubId, position } of table) {
			expect(offsets.get(clubId)).toBeCloseTo(
				(max * (n + 2 - 2 * position)) / n,
				10,
			);
		}
	});
});

describe("--coach-effect in the report", () => {
	const opts = {
		seasons: 3,
		seed: 1,
		now: fixedNow,
		engine: "analytic" as const,
		club: "Club 1",
	};

	it("needs the league tier", () => {
		const r = buildCalibrationReport(build(), { ...opts, coachEffect: true });
		expect(r.exitCode).toBe(1);
		expect(r.lines[0]).toContain("--coach-effect needs the league tier");
	});

	it("prints the offset range and changes the simulation", () => {
		const input = { ...build(), tier: 1 as const };
		const off = buildCalibrationReport(input, opts);
		const on = buildCalibrationReport(input, { ...opts, coachEffect: true });
		const n = N_CLUBS;
		const max = COACH_EFFECT.maxRating;
		expect(on.lines[1]).toBe(
			`efekt trenera (poziom 1, punkty startu kariery): przesunięcia ${(-max * (1 - 2 / n)).toFixed(3)}…${max.toFixed(3)}, maxRating ${max}`,
		);
		expect(off.lines.some((l) => l.startsWith("efekt trenera"))).toBe(false);
		expect(on.lines.slice(2)).not.toEqual(off.lines.slice(1));
	});
});

// Real league with ~3.08 goals per match (gate range ~2.88-3.28): every 3rd home team scores one more.
const highScoring = (): CalibrationReportInput => {
	const input = build();
	return {
		...input,
		results: input.results.map((r, i) => ({
			...r,
			homeGoals: r.homeGoals + (i % 3 === 0 ? 1 : 0),
		})),
	};
};

describe("league goal range in the report", () => {
	const goalsLine = (lines: string[]) =>
		lines.find((l) => l.startsWith("gole/mecz")) ?? "";
	const run = (logBaseGoals: number) =>
		buildCalibrationReport(highScoring(), {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model: { ...CALIBRATED_MATCH, logBaseGoals },
		});

	it("passes the goals gate when the simulation is within 0.2 of the real league", () => {
		const r = run(-0.05);
		expect(goalsLine(r.lines)).toMatch(/2\.9\d\s+3\.08\s+2\.88–3\.28 PASS$/);
		expect(r.lines[r.lines.length - 1]).not.toMatch(/goalsPerMatch/);
	}, 15_000);

	it("fails the goals gate when the simulation is outside real ± 0.2", () => {
		const r = run(-0.1);
		expect(goalsLine(r.lines)).toMatch(/2\.7\d\s+3\.08\s+2\.88–3\.28 FAIL$/);
		expect(r.lines[r.lines.length - 1]).toMatch(/^→ FAIL \(.*goalsPerMatch/);
	}, 15_000);

	it("labels the range column 'zakres'", () => {
		expect(run(-0.05).lines[1]).toContain("zakres");
	}, 15_000);
});

describe("fixed target of a league without results", () => {
	const target = {
		goalsPerMatch: 2.75,
		homeWinPct: 43,
		drawPct: 25,
		pointsStd: 2,
	};
	const noResults = { ...build(), results: [] };
	const run = (input: CalibrationReportInput, model = CALIBRATED_MATCH) =>
		buildCalibrationReport(input, {
			seasons: SEASONS,
			now: fixedNow,
			engine: "analytic",
			model,
			stateModel: YELLOW_OK,
		});
	const line = (lines: string[], label: string) =>
		lines.find((l) => l.startsWith(label)) ?? "";

	it("gates goals, home wins and draws around the target, the points spread never", () => {
		const r = run({ ...noResults, target });
		expect(r.lines[1]).toMatch(/sim\s+cel\s+zakres/);
		expect(line(r.lines, "gole/mecz")).toMatch(/2\.75\s+2\.55–2\.95 PASS$/);
		expect(line(r.lines, "wygrane gosp")).toMatch(/43\.0\s+38–48 PASS$/);
		expect(line(r.lines, "remisy")).toMatch(/25\.0\s+20–30 PASS$/);
		// The simulated spread is far from 2.
		expect(line(r.lines, "odch. std pkt")).toMatch(/2\.0\s+— info$/);
		expect(line(r.lines, "wygrane gości")).toMatch(/32\.0\s+info$/);
		expect(line(r.lines, "mistrz pkt")).toMatch(/—\s+info$/);
		expect(r.failed).toEqual([]);
		expect(r.exitCode).toBe(0);
	});

	it("fails a gate that misses the target", () => {
		const r = run({ ...noResults, target: { ...target, drawPct: 40 } });
		expect(r.failed).toEqual(["drawPct"]);
		expect(r.exitCode).toBe(3);
	});

	it("is ignored by a league with results", () => {
		const input = build();
		expect(run({ ...input, target }).lines).toEqual(run(input).lines);
	});

	it("keeps the PRD ranges without results and target", () => {
		const r = run(noResults);
		expect(r.lines[1]).toMatch(/sim\s+real\s+zakres/);
		expect(line(r.lines, "gole/mecz")).toMatch(/2\.5–2\.9 PASS$/);
		expect(line(r.lines, "odch. std pkt")).toMatch(/15–21 (PASS|FAIL)$/);
	});

	it("is what the fit aims at, unless the league has results", () => {
		expect(calibrationFitInput({ ...noResults, target }).target).toEqual({
			goalsPerMatch: 2.75,
			pointsStd: 2,
		});
		expect(calibrationFitInput(noResults).target).toBeNull();
		expect(calibrationFitInput({ ...build(), target }).target).toEqual(
			calibrationFitInput(build()).target,
		);
	});
});

describe("leagueRange", () => {
	it("real value ± tolerance when the league has results", () => {
		expect(leagueRange(3.1, 0.2, GOALS_RANGE)).toEqual([2.9, 3.3]);
		expect(leagueRange(44, 5, [40, 48])).toEqual([39, 49]);
	});

	it("falls back to the PRD range without results", () => {
		expect(leagueRange(null, 0.2, GOALS_RANGE)).toEqual(GOALS_RANGE);
		expect(leagueRange(Number.NaN, 5, [22, 28])).toEqual([22, 28]);
	});

	it("rounds to 2 decimals", () => {
		expect(leagueRange(2.8763, 0.2, GOALS_RANGE)).toEqual([2.68, 3.08]);
	});
});

describe("pointsStdRange", () => {
	it("real std ± 3, rounded to 1 decimal", () => {
		expect(pointsStdRange(18.1)).toEqual([15.1, 21.1]);
		expect(pointsStdRange(15.44)).toEqual([12.4, 18.4]);
	});

	it("falls back to the PRD range without real results", () => {
		expect(pointsStdRange(null)).toEqual(POINTS_STD_RANGE);
	});
});

const WORLD_SQUAD: Position[] = [
	"Goalkeeper",
	"Goalkeeper",
	...Array<Position>(6).fill("Defender"),
	...Array<Position>(6).fill("Midfielder"),
	...Array<Position>(4).fill("Attacker"),
];

/** The JSON world: clubs in final-table order; in a real table the higher placed club always wins. */
function promotionWorld(): PromotionReportInput {
	let playerId = 1;
	return {
		season: promotionFixture.season,
		leagues: promotionFixture.leagues.map((l) => {
			const clubs = l.clubs.map((c) => ({
				clubId: c.clubId,
				name: c.name,
				apiId: null,
			}));
			const players: PlayerInput[] = l.clubs.flatMap((c) =>
				WORLD_SQUAD.map((position, k) => {
					const id = playerId++;
					return {
						playerId: id,
						name: `Player ${id}`,
						clubId: c.clubId,
						position,
						minutes: 2600 - k * 90,
						ratingMinutes: c.quality - (k % 3) * 0.05,
						clubPlayedMinutes: 38 * 90,
						heightCm: null,
						counters: counters(Math.round(c.quality * 10) - 55 - (k % 4)),
					};
				}),
			);
			const order = clubs.map((c) => c.clubId);
			const fixtures = doubleRoundRobin(order, l.leagueApiId);
			const place = (clubId: number) => order.indexOf(clubId);
			return {
				leagueApiId: l.leagueApiId as PromotionLeague["leagueApiId"],
				tier: l.tier as PromotionLeague["tier"],
				players,
				clubs,
				fixtures,
				results: l.results
					? fixtures.map((x) => {
							const homeWins = place(x.homeClubId) < place(x.awayClubId);
							return {
								homeClubId: x.homeClubId,
								awayClubId: x.awayClubId,
								homeGoals: homeWins ? 2 : 0,
								awayGoals: homeWins ? 0 : 2,
							};
						})
					: [],
			};
		}),
	};
}

describe("buildPromotionReport", () => {
	const flat = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
	const steep = { 1: 0, 2: 60, 3: 60, 4: 60, 5: 60 };
	const run = (opts: Parameters<typeof buildPromotionReport>[1] = {}) =>
		buildPromotionReport(promotionWorld(), {
			seasons: 20,
			now: fixedNow,
			engine: "analytic",
			...opts,
		});

	it("swaps the real relegated clubs for the real promoted ones", () => {
		const [pl, championship, leagueOne, leagueTwo] = run().boundaries;
		expect(pl).toMatchObject({
			upper: 39,
			lower: [40],
			relegated: [106, 107, 108],
			// Two direct places and the best placed playoff club.
			promoted: [201, 202, 203],
		});
		expect(championship).toMatchObject({
			relegated: [206, 207, 208],
			promoted: [301, 302, 303],
		});
		expect(leagueOne).toMatchObject({
			relegated: [305, 306, 307, 308],
			promoted: [401, 402, 403, 404],
		});
		// The pool has no real table: its group winners are simulated every season.
		expect(leagueTwo).toMatchObject({
			upper: 42,
			lower: [900001, 900002],
			relegated: [407, 408],
			promoted: null,
		});
	});

	it("prints one row per boundary and per league with results", () => {
		const r = run();
		expect(r.lines.length).toBeLessThanOrEqual(14);
		expect(r.lines[0]).toContain("sezonów 20, seed 1");
		expect(r.lines.filter((l) => /^\d↔\d /.test(l))).toHaveLength(4);
		const leagues = r.lines.filter((l) => /^(39|40|41|42) /.test(l));
		expect(leagues).toHaveLength(4);
		expect(r.lines.some((l) => l.startsWith("900001"))).toBe(false);
		for (const b of r.boundaries) {
			expect(b.ci[0]).toBeLessThanOrEqual(b.rate);
			expect(b.ci[1]).toBeGreaterThanOrEqual(b.rate);
		}
	});

	it("relegates promoted clubs more often when the offset hits only their side", () => {
		const without = run({ offsets: flat }).boundaries;
		// Boundary i: every tier below it loses 60 points, the tiers above lose nothing.
		for (const [i, offsets] of [
			{ 1: 0, 2: 60, 3: 60, 4: 60, 5: 60 },
			{ 1: 0, 2: 0, 3: 60, 4: 60, 5: 60 },
			{ 1: 0, 2: 0, 3: 0, 4: 60, 5: 60 },
			{ 1: 0, 2: 0, 3: 0, 4: 0, 5: 60 },
		].entries()) {
			const rate = run({ offsets }).boundaries[i]?.rate ?? 0;
			expect(rate).toBeGreaterThan(without[i]?.rate ?? 100);
			expect(rate).toBeGreaterThan(90);
		}
	}, 30_000);

	it("fails with exit 3 and the boundary when the target is missed", () => {
		const r = run({ offsets: steep });
		expect(r.exitCode).toBe(3);
		expect(r.lines.at(-1)).toMatch(/^→ FAIL \(1↔2/);
	});

	it("shows a league without and with the offset, unchanged for tier 1", () => {
		const row = (prefix: string, lines: string[]) =>
			lines.find((l) => l.startsWith(prefix)) ?? "";
		const [goals] = row("39 ", run({ offsets: steep }).lines)
			.trim()
			.split(/\s+/)
			.slice(1);
		const [before, after] = (goals ?? "").split("→");
		expect(before).toBeDefined();
		expect(after).toBe(before);
	});

	it("keeps only the player's one club of the world", () => {
		const world = promotionWorld();
		// Everyone stays at his club except the promoted clubs of the Championship, left empty.
		const clubOf = new Map(
			world.leagues
				.flatMap((l) => l.players)
				.filter((p) => p.clubId < 201 || p.clubId > 203)
				.map((p) => [p.playerId, p.clubId]),
		);
		const r = buildPromotionReport(
			{ ...world, clubOf },
			{ seasons: 20, now: fixedNow, engine: "analytic", offsets: flat },
		);
		expect(r.boundaries[0]?.rate).toBe(100);
	});

	it("is deterministic for the same seed", () => {
		expect(run({ seed: 5 }).lines).toEqual(run({ seed: 5 }).lines);
	});

	it("throws without a league of the world", () => {
		const world = promotionWorld();
		expect(() =>
			buildPromotionReport(
				{ ...world, leagues: world.leagues.slice(0, 5) },
				{ seasons: 1 },
			),
		).toThrow(/900002/);
	});
});

describe("bramki kondycji i kontuzji (lineup-subs-hints)", () => {
	it("zakres kontuzji = baza ±10%, kondycja 85–95", () => {
		expect(INJURIES_PER_MATCH_RANGE).toEqual([1.32, 1.62]);
		expect(LINEUP_FITNESS_RANGE).toEqual([85, 95]);
	});

	it("kondycja poza 85–95 (regeneracja >= koszt) to FAIL avgLineupFitness", () => {
		const r = buildCalibrationReport(build(), {
			seasons: 10,
			now: fixedNow,
			engine: "analytic",
			model: CALIBRATED_MATCH,
			stateModel: { ...YELLOW_OK, fitnessRecovery: YELLOW_OK.fitnessCost },
		});
		expect(r.failed).toContain("avgLineupFitness");
	});

	it("dopasowanie liczy na kadrach z przesunięciem siły ligi", () => {
		const input = build();
		const squads = calibrationFitInput({ ...input, strengthOffset: 7 }).season
			.squads;
		expect([...squads.values()].flat()).toEqual(
			expect.arrayContaining(computeTierAttributes(input.players, 1, 7)),
		);
		expect(squads).not.toEqual(calibrationFitInput(input).season.squads);
	});

	it("λ zmeczonej jedenastki: mniej strzelonych, wiecej straconych", () => {
		const input = build();
		const squad = computeTierAttributes(
			input.players.filter((p) => p.clubId === 1),
			1,
		);
		const t = tiredElevenLambda(squad, DEFAULT_TACTIC, CALIBRATED_MATCH);
		expect(t.scored).toBeLessThan(1);
		expect(t.conceded).toBeGreaterThan(1);
		expect(t.strengthDrop).toBeLessThan(0);
		expect(t.scored * t.conceded).toBeGreaterThan(0);
	});
});
