import { describe, expect, it } from "vitest";

import { type EvaluationRow, evaluationsOf } from "./coach-goals";
import type { SeasonOutcome } from "./load-transition";

/** The Championship (tier 2, stake 60) with 24 clubs: club N finishes in place N. */
const LEAGUE = 40;
const CLUBS = Array.from({ length: 24 }, (_, i) => i + 1);
const kickoffAt = new Date("2025-05-01T14:00:00Z");

/** The season with the play-off final between clubs 4 and 3, won by `winner`. */
function outcomeOf(winner = 4): SeasonOutcome {
	const pairs = CLUBS.flatMap((home) =>
		CLUBS.filter((away) => away > home).map((away) => ({ home, away })),
	);
	const fixtures = pairs.map((p, i) => ({
		fixtureId: i + 1,
		leagueApiId: LEAGUE,
		homeClubId: p.home,
		awayClubId: p.away,
		competitionSeasonId: 1,
		round: 1,
		kickoffAt,
	}));
	return {
		fixtures,
		results: fixtures.map((f) => ({
			fixtureId: f.fixtureId,
			homeGoals: 1,
			awayGoals: 0,
		})),
		playoffs: [
			{
				fixtureId: 1000,
				leagueApiId: LEAGUE,
				round: 3,
				homeClubId: 3,
				awayClubId: 4,
				kickoffAt,
				result: {
					homeGoals: 1,
					awayGoals: 1,
					extraTime: true,
					penalties: winner === 3 ? { home: 5, away: 4 } : { home: 4, away: 5 },
				},
			},
		],
		tiers: new Map([[LEAGUE, 2]]),
		clubs: CLUBS.map((clubId) => ({ clubId, name: `Club ${clubId}` })),
	};
}

/** The row of the coach (id = 100 + club) of a club. */
const row = (
	clubId: number,
	goal: EvaluationRow["goal"],
	extraGoal: EvaluationRow["extraGoal"],
	outcome: EvaluationRow["outcome"] = null,
): EvaluationRow => ({
	coachId: 100 + clubId,
	clubId,
	leagueApiId: LEAGUE,
	goal,
	extraGoal,
	outcome,
});

const evaluate = (rows: EvaluationRow[], points = 10_000, winner?: number) =>
	evaluationsOf({
		outcome: outcomeOf(winner),
		rows,
		points: new Map(rows.map((r) => [r.coachId, points])),
	});

describe("evaluationsOf", () => {
	it("counts a promotion by play-off for the goal and the move", () => {
		const [e] = evaluate([row(4, "playoffs", "promotion")]);
		expect(e).toMatchObject({
			coachId: 104,
			finalPlace: 4,
			outcome: "exceeded",
			move: "playoff",
		});
		expect(e?.moveDelta).toBeCloseTo(300);
		expect(e?.goalDelta).toBeCloseTo(180);
	});

	it("fails a promotion goal with a lost play-off", () => {
		const [e] = evaluate([row(4, "promotion", "title")], 10_000, 3);
		expect(e).toMatchObject({ finalPlace: 4, outcome: "failed", move: null });
		expect(e?.moveDelta).toBe(0);
		expect(e?.goalDelta).toBeCloseTo(-180);
	});

	it("promotes directly from the table", () => {
		const [e] = evaluate([row(2, "promotion", "title")]);
		expect(e).toMatchObject({
			finalPlace: 2,
			outcome: "met",
			move: "promoted",
		});
		expect(e?.moveDelta).toBeCloseTo(300);
		expect(e?.goalDelta).toBeCloseTo(120);
	});

	it("penalises a relegation and a failed goal", () => {
		const [e] = evaluate([row(22, "survival", "midTable")]);
		expect(e).toMatchObject({
			finalPlace: 22,
			outcome: "failed",
			move: "relegated",
		});
		expect(e?.moveDelta).toBeCloseTo(-300);
		expect(e?.goalDelta).toBeCloseTo(-180);
	});

	it("takes at most half of the points in penalties, the move first", () => {
		const [e] = evaluate([row(22, "survival", "midTable")], 100);
		expect(e?.moveDelta).toBe(-50);
		expect(e?.goalDelta).toBe(0);
	});

	it("leaves a row evaluated already alone", () => {
		const evaluations = evaluate([
			row(1, "promotion", "title", "exceeded"),
			row(10, "upperHalf", "playoffs"),
		]);
		expect(evaluations.map((e) => e.coachId)).toEqual([110]);
		expect(evaluations[0]).toMatchObject({ outcome: "met", move: null });
	});

	it("throws for a club without a place in its league", () => {
		expect(() => evaluate([row(99, "survival", "midTable")])).toThrow(
			"no table place",
		);
	});
});
