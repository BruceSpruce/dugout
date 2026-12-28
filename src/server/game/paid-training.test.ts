import { describe, expect, it } from "vitest";

import {
	ATTRIBUTE_IDS,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type Position,
} from "~/engine/attributes";
import { PAID_TRAINING, sessionPrice } from "~/engine/paid-training";
import { freshState } from "~/engine/player-state";
import { CALENDAR, LEAGUE_CUP_ID, WORLD_STEPS } from "~/engine/world-calendar";
import {
	aiTrainers,
	aiTrainingStepOf,
	type StartGuard,
	sessionView,
	startRefusal,
	sumSeasonGains,
	type TrainingFacts,
	type TrainingSession,
	trainableByArea,
	trainedValues,
	trainingBlock,
	trainingStepOf,
} from "./paid-training";

const LAST_LEAGUE = CALENDAR.positionOfLeagueStep(WORLD_STEPS);
const at = (round: number) => ({ seasonNo: 1, round });

const squadPlayer = (
	playerId: number,
	position: Position,
	value = 50,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId: 1,
	position,
	minutes: 0,
	attack: value,
	creativity: value,
	defense: value,
	goalkeeping: value,
	discipline: value,
	overall: value,
	heightCm: null,
	values: Object.fromEntries(
		[...ATTRIBUTE_IDS, "class"].map((id) => [id, value]),
	) as PlayerAttributeValues,
});

describe("startRefusal", () => {
	const guard: StartGuard = {
		live: false,
		sessions: 2,
		transfers: 1,
		settled: 1,
		openRequests: 0,
	};

	it("lets a start write when nothing changed since the world was read", () => {
		expect(startRefusal(guard, { ...guard })).toBeNull();
	});

	it("roundMoved after a session, a transfer or a settled request", () => {
		for (const key of ["sessions", "transfers", "settled"] as const) {
			expect(startRefusal(guard, { ...guard, [key]: guard[key] + 1 })).toBe(
				"roundMoved",
			);
		}
	});

	it("a live match comes first, then the requests waiting", () => {
		const now = { ...guard, transfers: 2, openRequests: 1 };
		expect(startRefusal(guard, now)).toBe("transferRequestsPending");
		expect(startRefusal(guard, { ...now, live: true })).toBe("matchInProgress");
	});
});

describe("trainingStepOf", () => {
	it("a league position: its own step; a cup position: the league step after it", () => {
		expect(trainingStepOf(1, "England")).toBe(1);
		expect(trainingStepOf(2, "England")).toBe(2);
		expect(CALENDAR.cupAt(3, "England")).toEqual({
			cup: LEAGUE_CUP_ID,
			round: 1,
		});
		expect(trainingStepOf(3, "England")).toBe(3);
		expect(trainingStepOf(4, "England")).toBe(3);
	});

	it("open at the last league position, closed in the play-offs and at the season end", () => {
		expect(trainingStepOf(LAST_LEAGUE, "England")).toBe(WORLD_STEPS);
		for (let p = LAST_LEAGUE + 1; p <= CALENDAR.SEASON_END_POSITION; p++) {
			expect(trainingStepOf(p, "England")).toBeNull();
		}
	});
});

describe("aiTrainingStepOf", () => {
	it("every season position by position: each league step from 2 on exactly once", () => {
		const steps: number[] = [];
		for (let p = 1; p < CALENDAR.SEASON_END_POSITION; p++) {
			const step = aiTrainingStepOf(at(p), at(p + 1), "England");
			if (step !== null) steps.push(step);
		}
		expect(steps).toEqual(
			Array.from({ length: WORLD_STEPS - 1 }, (_, i) => i + 2),
		);
	});

	it("a cup write gives none, a write of two league steps one", () => {
		expect(aiTrainingStepOf(at(3), at(4), "England")).toBeNull();
		expect(aiTrainingStepOf(at(1), at(3), "England")).toBe(3);
	});

	it("Spain: the write 60 -> 61 and its play-offs give none, England trains for step 46", () => {
		expect(aiTrainingStepOf(at(59), at(60), "Spain")).toBe(45);
		expect(aiTrainingStepOf(at(60), at(61), "Spain")).toBeNull();
		expect(aiTrainingStepOf(at(62), at(63), "Spain")).toBeNull();
		expect(aiTrainingStepOf(at(60), at(61), "England")).toBe(46);
	});

	it("none after the last league step and in the play-offs", () => {
		expect(
			aiTrainingStepOf(at(LAST_LEAGUE), at(LAST_LEAGUE + 1), "England"),
		).toBeNull();
		expect(
			aiTrainingStepOf(at(LAST_LEAGUE + 1), at(LAST_LEAGUE + 2), "England"),
		).toBeNull();
	});
});

describe("aiTrainers", () => {
	const seats = (n: number, points: number, tier: number | null = 1) =>
		Array.from({ length: n }, (_, i) => ({
			coach_id: i + 1,
			club_id: 1000 + i,
			points,
			tier,
		}));
	const input = {
		gameId: 7,
		seasonNo: 1,
		leagueStep: 2,
		humanCoachId: null,
		used: new Map<number, number>(),
	};

	it("rich coaches train at about aiSessionChance, the same ones for the same key", () => {
		const all = aiTrainers({ ...input, seats: seats(4000, 5000) });
		expect(all.length / 4000).toBeCloseTo(PAID_TRAINING.aiSessionChance, 2);
		expect(all.length).toBeGreaterThan(0);
		expect(aiTrainers({ ...input, seats: seats(4000, 5000) })).toEqual(all);
		const next = { ...input, leagueStep: 3, seats: seats(4000, 5000) };
		expect(aiTrainers(next)).not.toEqual(all);
		const first = all[0];
		expect(first?.clubId).toBe(999 + (first?.coachId ?? 0));
	});

	it("skips the human, clubs outside the leagues and coaches without a surplus", () => {
		const [first] = aiTrainers({ ...input, seats: seats(4000, 5000) });
		if (!first) throw new Error("nobody trains");
		const without = aiTrainers({
			...input,
			humanCoachId: first.coachId,
			seats: seats(4000, 5000),
		});
		expect(without.some((t) => t.coachId === first.coachId)).toBe(false);
		expect(aiTrainers({ ...input, seats: seats(500, 5000, null) })).toEqual([]);
		expect(
			aiTrainers({ ...input, seats: seats(4000, sessionPrice(1)) }),
		).toEqual([]);
	});

	it("a coach at the season limit is skipped, the others stay the same", () => {
		const all = aiTrainers({ ...input, seats: seats(4000, 5000) });
		const [first, second] = all;
		if (!first || !second) throw new Error("fewer than two train");
		const max = PAID_TRAINING.maxSessionsPerSeason;
		const used = new Map([
			[first.coachId, max],
			[second.coachId, max - 1],
		]);
		expect(aiTrainers({ ...input, used, seats: seats(4000, 5000) })).toEqual(
			all.slice(1),
		);
	});

	it("pool coaches train too", () => {
		expect(
			aiTrainers({ ...input, seats: seats(500, 5, 5) }).length,
		).toBeGreaterThan(0);
	});
});

describe("trainingBlock", () => {
	const open: TrainingFacts = {
		offersPending: false,
		live: false,
		tier: 4,
		country: "England",
		seasonNo: 2,
		round: 3,
		points: sessionPrice(4),
		last: null,
		sessionsUsed: 0,
	};

	it("a club in Spain: closed from the position after its last league step", () => {
		const spain = { ...open, country: "Spain" };
		expect(trainingBlock({ ...spain, round: 60 })).toBeNull();
		expect(trainingBlock({ ...spain, round: 61 })).toBe("trainingClosed");
		expect(trainingBlock({ ...open, round: 61 })).toBeNull();
	});

	it("open with exactly the price, closed just below it", () => {
		expect(trainingBlock(open)).toBeNull();
		expect(trainingBlock({ ...open, points: sessionPrice(4) - 1e-9 })).toBe(
			"trainingTooExpensive",
		);
	});

	it("used: the same season and league step, also from the cup position before it", () => {
		const last = { seasonNo: 2, leagueStep: 3 };
		expect(trainingBlock({ ...open, last })).toBe("trainingUsed");
		expect(trainingBlock({ ...open, round: 4, last })).toBe("trainingUsed");
		expect(trainingBlock({ ...open, round: 5, last })).toBeNull();
		expect(trainingBlock({ ...open, seasonNo: 3, last })).toBeNull();
	});

	it("limit: 14 sessions of the season may train, the 15th one used up the limit", () => {
		const max = PAID_TRAINING.maxSessionsPerSeason;
		expect(trainingBlock({ ...open, sessionsUsed: max - 1 })).toBeNull();
		expect(trainingBlock({ ...open, sessionsUsed: max })).toBe("trainingLimit");
		expect(trainingBlock({ ...open, sessionsUsed: max + 1 })).toBe(
			"trainingLimit",
		);
		// A new season starts from none; the limit comes before used and price, after closed.
		expect(trainingBlock({ ...open, seasonNo: 3, sessionsUsed: 0 })).toBeNull();
		const last = { seasonNo: 2, leagueStep: 3 };
		expect(trainingBlock({ ...open, sessionsUsed: max, last, points: 0 })).toBe(
			"trainingLimit",
		);
		expect(
			trainingBlock({ ...open, sessionsUsed: max, round: LAST_LEAGUE + 1 }),
		).toBe("trainingClosed");
	});

	it("the other reasons, in order", () => {
		const closed = { ...open, round: LAST_LEAGUE + 1, points: 0 };
		expect(trainingBlock(closed)).toBe("trainingClosed");
		expect(trainingBlock({ ...closed, tier: null })).toBe("unemployed");
		expect(trainingBlock({ ...closed, tier: null, live: true })).toBe(
			"matchInProgress",
		);
		expect(trainingBlock({ ...closed, live: true, offersPending: true })).toBe(
			"offersPending",
		);
	});
});

describe("trainableByArea", () => {
	it("goalkeepers, outfield players and everyone; injured left out, suspended kept", () => {
		const squad = [
			squadPlayer(1, "Goalkeeper"),
			squadPlayer(2, "Defender"),
			squadPlayer(3, "Midfielder"),
			squadPlayer(4, "Attacker"),
		];
		const areas = trainableByArea(
			squad,
			new Map([
				[2, { ...freshState(), suspendedFor: 2 }],
				[3, { ...freshState(), injuredFor: 1 }],
			]),
		);
		expect(areas).toEqual({
			goalkeeping: [1],
			physical: [1, 2, 4],
			attack: [2, 4],
			creativity: [2, 4],
			defense: [2, 4],
		});
	});
});

describe("trainedValues", () => {
	it("adds tenths exactly, only for the players who improved, without changing the input", () => {
		const squad = [
			squadPlayer(1, "Defender", 60.7),
			squadPlayer(2, "Defender"),
		];
		const out = trainedValues(squad, [
			{ gains: [{ playerId: 1, attribute: "tackling", tenths: 12 }] },
			{ gains: [] },
		]);
		expect(out).toHaveLength(1);
		expect(out[0]?.playerId).toBe(1);
		expect(out[0]?.values.tackling).toBe(61.9);
		expect(out[0]?.values.pace).toBe(60.7);
		expect(squad[0]?.values.tackling).toBe(60.7);
	});
});

describe("sessionView", () => {
	const session: TrainingSession = {
		seasonNo: 1,
		leagueStep: 3,
		coachId: 5,
		clubId: 1,
		step: 3,
		kind: "team",
		area: "physical",
		playerId: null,
		cost: 0.25,
		gains: [{ playerId: 1, attribute: "pace", tenths: 12 }],
		injuries: [{ playerId: 2, matches: 4 }],
	};

	it("names the players, gains in attribute points", () => {
		const view = sessionView(session, new Map([[1, "Adam"]]));
		expect(view.player).toBeNull();
		expect(view.gains).toEqual([
			{ playerId: 1, name: "Adam", attribute: "pace", gain: 1.2 },
		]);
		expect(view.injuries).toEqual([{ playerId: 2, name: "#2", matches: 4 }]);
	});

	it("an individual session carries its player", () => {
		const view = sessionView(
			{ ...session, kind: "individual", playerId: 1, gains: [], injuries: [] },
			new Map([[1, "Adam"]]),
		);
		expect(view.player).toEqual({ playerId: 1, name: "Adam" });
	});
});

describe("sumSeasonGains", () => {
	const sess = (
		...gains: {
			playerId: number;
			attribute: "finishing" | "pace";
			tenths: number;
		}[]
	) => ({ gains });

	it("sums two sessions on the same attribute and keeps first-seen order", () => {
		const m = sumSeasonGains(
			[
				sess({ playerId: 1, attribute: "finishing", tenths: 36 }),
				sess(
					{ playerId: 1, attribute: "pace", tenths: 36 },
					{ playerId: 1, attribute: "finishing", tenths: 36 },
				),
			],
			new Set([1]),
		);
		expect(m.get(1)).toEqual([
			{ attribute: "finishing", tenths: 72 },
			{ attribute: "pace", tenths: 36 },
		]);
	});

	it("filters out other players; a player without gains is absent", () => {
		const m = sumSeasonGains(
			[sess({ playerId: 2, attribute: "pace", tenths: 36 })],
			new Set([1]),
		);
		expect(m.has(2)).toBe(false);
		expect(m.has(1)).toBe(false);
	});
});
