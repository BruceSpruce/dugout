import { describe, expect, it } from "vitest";

import { BOARD_GOAL } from "~/engine/board-goal";
import type { ClubMove } from "~/engine/season-transition";
import {
	type ClubMoveRow,
	clubMovesOf,
	type EvaluationRow,
	evaluationsOf,
	finalClubGoals,
	type GoalRecord,
	goalView,
} from "./coach-goals";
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
				squadSource: "game_playoff",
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

/** The moves of the Championship in the world's transition: 1-2 up, the play-off winner, 22-24 down. */
const movesOf = (winner = 4): ClubMove[] =>
	[
		...[1, 2].map((clubId) => ({ clubId, kind: "promoted" as const })),
		{ clubId: winner, kind: "playoff" as const },
		...[22, 23, 24].map((clubId) => ({ clubId, kind: "relegated" as const })),
	].map((m) => ({ ...m, from: LEAGUE, to: m.kind === "relegated" ? 41 : 39 }));

const evaluate = (
	rows: EvaluationRow[],
	points = 10_000,
	winner?: number,
	blameless: ReadonlySet<number> = new Set(),
) =>
	evaluationsOf({
		moves: movesOf(winner),
		blameless,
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

	it("takes nothing for a relegation the coach is not blamed for", () => {
		const [e] = evaluate(
			[row(22, "survival", "midTable")],
			10_000,
			undefined,
			new Set([22]),
		);
		expect(e).toMatchObject({ move: "relegated", moveDelta: 0 });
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

describe("goalView", () => {
	/** A Championship row (tier 2, stake 60) not evaluated yet. */
	const record = (over: Partial<GoalRecord> = {}): GoalRecord => ({
		seasonNo: 1,
		clubId: 2,
		leagueApiId: LEAGUE,
		tier: 2,
		expectedPlace: 2,
		goal: "promotion",
		extraGoal: "title",
		finalPlace: null,
		outcome: null,
		move: null,
		goalDelta: 0,
		moveDelta: 0,
		cupDelta: 0,
		scorerDelta: 0,
		...over,
	});
	const { bonus } = BOARD_GOAL;

	it("passes the cup and scorer bonuses and the scorers into extra, before and after", () => {
		const scorers = [
			{
				playerId: 7,
				name: "P7",
				leagueApiId: LEAGUE,
				rank: 1,
				goals: 20,
				points: 100,
			},
		];
		const extra = { cupDelta: 12.5, scorerDelta: 100, scorers };
		expect(
			goalView(record({ cupDelta: 12.5, scorerDelta: 100 }), scorers).extra,
		).toEqual(extra);
		const done = goalView(
			record({
				finalPlace: 2,
				outcome: "met",
				cupDelta: 12.5,
				scorerDelta: 100,
			}),
			scorers,
		);
		expect(done.result).not.toBeNull();
		expect(done.extra).toEqual(extra);
		expect(goalView(record()).extra).toEqual({
			cupDelta: 0,
			scorerDelta: 0,
			scorers: [],
		});
	});

	it("shows the thresholds and the nominal bonuses before the evaluation", () => {
		const view = goalView(record());
		expect(view.goal).toEqual({ id: "promotion", place: 2, orPlayoff: true });
		expect(view.extraGoal).toEqual({
			id: "title",
			place: 1,
			orPlayoff: false,
		});
		expect(view.expectedPlace).toBe(2);
		expect(view.bonus).toEqual({
			met: 60 * bonus.met,
			exceeded: 60 * bonus.exceeded,
			failed: 60 * bonus.failed,
			promoted: 60 * bonus.promoted,
			relegated: 60 * bonus.relegated,
		});
		expect(view.maxPenaltyShare).toBe(BOARD_GOAL.maxPenaltyShare);
		expect(view.result).toBeNull();
	});

	it("needs no play-off note for a goal that covers the play-off places", () => {
		const view = goalView(record({ goal: "playoffs", extraGoal: "promotion" }));
		expect(view.goal).toEqual({ id: "playoffs", place: 6, orPlayoff: false });
	});

	it("has no promotion bonus in the top league and no relegation in the pool", () => {
		const top = goalView(
			record({ leagueApiId: 39, tier: 1, goal: "topFour", extraGoal: "title" }),
		);
		expect(top.bonus.promoted).toBeNull();
		expect(top.bonus.relegated).not.toBeNull();
		const pool = goalView(
			record({
				leagueApiId: 900001,
				tier: 5,
				goal: "topSix",
				extraGoal: "title",
			}),
		);
		expect(pool.bonus.relegated).toBeNull();
		expect(pool.bonus.promoted).toBeCloseTo(0.2 * bonus.promoted);
		expect(pool.goal.orPlayoff).toBe(false);
	});

	it("shows the evaluation with the stored bonuses", () => {
		const view = goalView(
			record({
				finalPlace: 22,
				outcome: "failed",
				move: "relegated",
				goalDelta: 60 * bonus.failed,
				moveDelta: 60 * bonus.relegated,
			}),
		);
		expect(view.result).toEqual({
			finalPlace: 22,
			outcome: "failed",
			move: "relegated",
			goalDelta: 60 * bonus.failed,
			moveDelta: 60 * bonus.relegated,
			cut: false,
		});
	});

	it.each([
		{ goalDelta: 0, moveDelta: 60 * bonus.relegated },
		{ goalDelta: 60 * bonus.failed, moveDelta: -50 },
	])("marks a cut penalty (%o) and keeps the stored values", (deltas) => {
		const view = goalView(
			record({
				finalPlace: 22,
				outcome: "failed",
				move: "relegated",
				...deltas,
			}),
		);
		expect(view.result).toMatchObject({ ...deltas, cut: true });
	});

	it("does not call a penalty cut when a relegation was not the coach's fault", () => {
		const view = goalView(
			record({
				finalPlace: 8,
				outcome: "exceeded",
				move: "relegated",
				goalDelta: 60 * bonus.exceeded,
				moveDelta: 0,
			}),
		);
		expect(view.result).toMatchObject({ move: "relegated", cut: false });
	});

	it("throws for a goal outside the league's ladder", () => {
		expect(() => goalView(record({ goal: "europe" }))).toThrow("no goal");
	});
});

describe("the club of the season's end", () => {
	const row = (over: Partial<ClubMoveRow>): ClubMoveRow => ({
		seasonNo: 1,
		clubId: 7,
		leftPosition: null,
		outcome: "failed",
		move: "relegated",
		...over,
	});

	it("the move comes from the row of the coach who took the club over", () => {
		// Sacked in the winter: his own row was left and never evaluated.
		const own = row({ leftPosition: 32, outcome: null, move: null });
		const successor = row({});
		for (const rows of [
			[own, successor],
			[successor, own],
		]) {
			expect(clubMovesOf(rows, [{ seasonNo: 1, clubId: 7 }])).toEqual(
				new Map([[1, { move: "relegated" }]]),
			);
		}
	});

	it("no move without an evaluated row, nor from another club or season", () => {
		const rows = [
			row({ leftPosition: 32, outcome: null, move: null }),
			row({ clubId: 8, move: "promoted" }),
			row({ seasonNo: 2, move: "promoted" }),
			row({ seasonNo: 3, outcome: "met", move: null }),
		];
		const clubs = [1, 3].map((seasonNo) => ({ seasonNo, clubId: 7 }));
		expect(clubMovesOf(rows, clubs)).toEqual(new Map([[3, { move: null }]]));
	});

	it("the goal is that of the last club, not of the one left in the winter", () => {
		// loadPlayerGoals: the row he holds first, then the clubs he left.
		const goals = [
			{ seasonNo: 1, clubId: 70, goal: "survival" },
			{ seasonNo: 1, clubId: 7, goal: "promotion" },
		];
		const of = finalClubGoals(goals, [{ seasonNo: 1, clubId: 70 }]);
		expect(of.get(1)?.goal).toBe("survival");
	});
});
