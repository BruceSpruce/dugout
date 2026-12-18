import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { Position } from "./attributes";
import { COACH_POINTS, matchWeight } from "./coach-points";
import {
	aiChoice,
	canAfford,
	PAID_TRAINING,
	runSession,
	STREAM_TRAINING,
	sessionPrice,
	TRAINING_AREAS,
	type TrainingChoice,
	type TrainingPlayer,
	type TrainingStates,
	trainees,
} from "./paid-training";
import { POSITION_AREA, TRAINING_GROUPS } from "./player-development";
import { freshState, injuryHazard } from "./player-state";
import { createRng, type Rng } from "./rng";

const player = (
	playerId: number,
	position: Position,
	over: { value?: number; overall?: number } = {},
): TrainingPlayer => ({
	playerId,
	position,
	overall: over.overall ?? 60,
	values: flatValues(over.value ?? 50),
});

/** 2 goalkeepers (1-2), 8 defenders (3-10), 8 midfielders (11-18), 6 attackers (19-24). */
const squad = (): TrainingPlayer[] => [
	...[1, 2].map((i) => player(i, "Goalkeeper")),
	...[3, 4, 5, 6, 7, 8, 9, 10].map((i) => player(i, "Defender")),
	...[11, 12, 13, 14, 15, 16, 17, 18].map((i) => player(i, "Midfielder")),
	...[19, 20, 21, 22, 23, 24].map((i) => player(i, "Attacker")),
];
const ids = (ps: TrainingPlayer[]) => ps.map((p) => p.playerId);
const noStates = (): TrainingStates => new Map();

describe("sessionPrice / canAfford", () => {
	it("is priceShare of the stakes of the tier: 25 / 7.5 / 2.5 / 0.25 / 0.025", () => {
		const want = [25, 7.5, 2.5, 0.25, 0.025];
		for (const [i, w] of want.entries()) {
			expect(sessionPrice(i + 1)).toBeCloseTo(w, 12);
			expect(sessionPrice(i + 1)).toBeCloseTo(
				PAID_TRAINING.priceShare * COACH_POINTS.base * matchWeight(i + 1),
				12,
			);
		}
	});

	it("an unknown tier throws", () => {
		expect(() => sessionPrice(9)).toThrow();
	});

	it("affords exactly at the price, not a hair below", () => {
		for (const tier of [1, 2, 3, 4, 5]) {
			const price = sessionPrice(tier);
			expect(canAfford(price, tier)).toBe(true);
			expect(canAfford(price + 1, tier)).toBe(true);
			expect(canAfford(price - 1e-9, tier)).toBe(false);
			expect(canAfford(0, tier)).toBe(false);
		}
	});
});

describe("trainees", () => {
	const team = (area: (typeof TRAINING_AREAS)[number]): TrainingChoice => ({
		kind: "team",
		area,
	});

	it("has the five areas of the training focus, without balanced", () => {
		expect([...TRAINING_AREAS].sort()).toEqual(
			Object.keys(TRAINING_GROUPS).sort(),
		);
		expect(TRAINING_AREAS).not.toContain("balanced");
		expect(TRAINING_AREAS).toHaveLength(5);
	});

	it("goalkeeping trains goalkeepers only, physical everyone, the rest outfield players", () => {
		const s = squad();
		expect(ids(trainees(s, noStates(), team("goalkeeping")))).toEqual([1, 2]);
		expect(trainees(s, noStates(), team("physical"))).toHaveLength(24);
		for (const area of ["attack", "creativity", "defense"] as const) {
			const got = trainees(s, noStates(), team(area));
			expect(got).toHaveLength(22);
			expect(got.every((p) => p.position !== "Goalkeeper")).toBe(true);
		}
	});

	it("an injured player is excluded, a suspended one trains", () => {
		const states: TrainingStates = new Map([
			[3, { ...freshState(), injuredFor: 1 }],
			[4, { ...freshState(), suspendedFor: 3 }],
			[5, { ...freshState(), injuredFor: 2, suspendedFor: 1 }],
		]);
		const got = ids(trainees(squad(), states, team("physical")));
		expect(got).not.toContain(3);
		expect(got).not.toContain(5);
		expect(got).toContain(4);
		expect(got).toHaveLength(22);
	});

	it("individual: exactly the chosen player under the same eligibility, else nobody", () => {
		const s = squad();
		const one = (area: (typeof TRAINING_AREAS)[number], playerId: number) =>
			ids(trainees(s, noStates(), { kind: "individual", area, playerId }));
		expect(one("attack", 20)).toEqual([20]);
		expect(one("physical", 1)).toEqual([1]);
		expect(one("goalkeeping", 1)).toEqual([1]);
		expect(one("goalkeeping", 20)).toEqual([]);
		expect(one("attack", 1)).toEqual([]);
		expect(one("attack", 999)).toEqual([]);
		const injured: TrainingStates = new Map([
			[20, { ...freshState(), injuredFor: 1 }],
			[21, { ...freshState(), suspendedFor: 2 }],
		]);
		const ind = (playerId: number): TrainingChoice => ({
			kind: "individual",
			area: "attack",
			playerId,
		});
		expect(trainees(s, injured, ind(20))).toEqual([]);
		expect(ids(trainees(s, injured, ind(21)))).toEqual([21]);
	});
});

describe("runSession", () => {
	const counting = (inner: Rng) => {
		let n = 0;
		const rng: Rng = () => {
			n++;
			return inner();
		};
		return { rng, count: () => n };
	};

	it("is deterministic: same seed, same result", () => {
		const choice: TrainingChoice = { kind: "team", area: "physical" };
		const run = () =>
			runSession({ choice, squad: squad(), states: noStates() }, createRng(77));
		expect(run()).toEqual(run());
	});

	it("team chance is about 5% per trainee, gain 1.2 in an attribute of the area", () => {
		const choice: TrainingChoice = { kind: "team", area: "attack" };
		const s = squad();
		let gained = 0;
		let trained = 0;
		for (let seed = 1; seed <= 600; seed++) {
			const r = runSession(
				{ choice, squad: s, states: noStates() },
				createRng(seed),
			);
			trained += 22;
			gained += r.gains.length;
			for (const g of r.gains) {
				expect(g.tenths).toBe(12);
				expect(TRAINING_GROUPS.attack).toContain(g.attribute);
				expect(ids(trainees(s, noStates(), choice))).toContain(g.playerId);
			}
		}
		const rate = gained / trained;
		expect(rate).toBeGreaterThan(0.04);
		expect(rate).toBeLessThan(0.06);
	});

	it("individual chance is about 30%, gain 2.4, one player only", () => {
		const choice: TrainingChoice = {
			kind: "individual",
			area: "defense",
			playerId: 5,
		};
		let hits = 0;
		const n = 4000;
		const seen = new Set<string>();
		for (let seed = 1; seed <= n; seed++) {
			const r = runSession(
				{ choice, squad: squad(), states: noStates() },
				createRng(seed),
			);
			if (r.gains.length > 0) {
				hits++;
				expect(r.gains).toHaveLength(1);
				expect(r.gains[0]?.playerId).toBe(5);
				expect(r.gains[0]?.tenths).toBe(24);
				seen.add(r.gains[0]?.attribute ?? "");
			}
		}
		expect(hits / n).toBeGreaterThan(0.27);
		expect(hits / n).toBeLessThan(0.33);
		// Every attribute of the area is drawn, none outside it.
		expect([...seen].sort()).toEqual([...TRAINING_GROUPS.defense].sort());
	});

	it("an individual session never injures; a team session does at about injuryChance x hazard", () => {
		const ind: TrainingChoice = {
			kind: "individual",
			area: "physical",
			playerId: 12,
		};
		for (let seed = 1; seed <= 2000; seed++) {
			const r = runSession(
				{ choice: ind, squad: squad(), states: noStates() },
				createRng(seed),
			);
			expect(r.injuries).toEqual([]);
		}
		const team: TrainingChoice = { kind: "team", area: "physical" };
		let injured = 0;
		let trained = 0;
		for (let seed = 1; seed <= 1000; seed++) {
			const r = runSession(
				{ choice: team, squad: squad(), states: noStates() },
				createRng(seed),
			);
			trained += 24;
			injured += r.injuries.length;
			for (const i of r.injuries) expect(i.matches).toBeGreaterThan(0);
		}
		const want = PAID_TRAINING.injuryChance * injuryHazard(100, 50);
		expect(injured / trained).toBeGreaterThan(want * 0.75);
		expect(injured / trained).toBeLessThan(want * 1.25);
	});

	it("tired and injury-prone players are hurt more often (hazard)", () => {
		const choice: TrainingChoice = { kind: "team", area: "physical" };
		const rate = (fitness: number, proneness: number) => {
			const p = player(1, "Midfielder");
			p.values.injuryProneness = proneness;
			const states: TrainingStates = new Map([
				[1, { ...freshState(), fitness }],
			]);
			let n = 0;
			for (let seed = 1; seed <= 20000; seed++) {
				n += runSession({ choice, squad: [p], states }, createRng(seed))
					.injuries.length;
			}
			return n / 20000;
		};
		const fresh = rate(100, 50);
		const worn = rate(40, 90);
		expect(worn).toBeGreaterThan(fresh * 1.5);
		expect(fresh).toBeCloseTo(
			PAID_TRAINING.injuryChance * injuryHazard(100, 50),
			2,
		);
	});

	it("clamps the gain at 99.9 (a zero gain is not recorded)", () => {
		const choice = (playerId: number): TrainingChoice => ({
			kind: "individual",
			area: "attack",
			playerId,
		});
		const gainsAt = (value: number, c: TrainingChoice) => {
			const p = player(20, "Attacker", { value });
			const all: number[] = [];
			for (let seed = 1; seed <= 300; seed++) {
				const r = runSession(
					{ choice: c, squad: [p], states: noStates() },
					createRng(seed),
				);
				for (const g of r.gains) all.push(g.tenths);
			}
			return all;
		};
		// Room 0.2: gain 2.4 -> 2 tenths; at 99.9 nothing; room 1.0 -> 10; room 2.9 -> the full 24.
		const near = gainsAt(99.7, choice(20));
		expect(near.length).toBeGreaterThan(0);
		expect(new Set(near)).toEqual(new Set([2]));
		expect(gainsAt(99.9, choice(20))).toEqual([]);
		expect(new Set(gainsAt(98.9, choice(20)))).toEqual(new Set([10]));
		expect(new Set(gainsAt(97, choice(20)))).toEqual(new Set([24]));
		// Team gain 1.2: room 0.4 -> 4 tenths, room exactly 1.2 -> 12.
		const team: TrainingChoice = { kind: "team", area: "attack" };
		const many = Array.from({ length: 400 }, (_, i) =>
			player(100 + i, "Attacker", { value: 99.5 }),
		);
		const r = runSession(
			{ choice: team, squad: many, states: noStates() },
			createRng(3),
		);
		expect(r.gains.length).toBeGreaterThan(0);
		expect(new Set(r.gains.map((g) => g.tenths))).toEqual(new Set([4]));
		const exact = Array.from({ length: 400 }, (_, i) =>
			player(100 + i, "Attacker", { value: 98.7 }),
		);
		const r2 = runSession(
			{ choice: team, squad: exact, states: noStates() },
			createRng(3),
		);
		expect(new Set(r2.gains.map((g) => g.tenths))).toEqual(new Set([12]));
	});

	it("takes exactly 5 rng draws per trainee, whatever the outcome", () => {
		const s = squad();
		for (const choice of [
			{ kind: "team", area: "physical" },
			{ kind: "team", area: "goalkeeping" },
			{ kind: "individual", area: "attack", playerId: 20 },
		] as TrainingChoice[]) {
			const n = trainees(s, noStates(), choice).length;
			for (const seed of [1, 2, 3]) {
				const c = counting(createRng(seed));
				runSession({ choice, squad: s, states: noStates() }, c.rng);
				expect(c.count()).toBe(5 * n);
			}
		}
		// A saturated player (no gain recorded) still consumes its draws.
		const c = counting(createRng(1));
		runSession(
			{
				choice: { kind: "individual", area: "attack", playerId: 1 },
				squad: [player(1, "Attacker", { value: 99.9 })],
				states: noStates(),
			},
			c.rng,
		);
		expect(c.count()).toBe(5);
	});

	it("nobody to train gives an empty result without draws", () => {
		const c = counting(createRng(1));
		const r = runSession(
			{
				choice: { kind: "individual", area: "attack", playerId: 999 },
				squad: squad(),
				states: noStates(),
			},
			c.rng,
		);
		expect(r).toEqual({ gains: [], injuries: [] });
		expect(c.count()).toBe(0);
	});
});

describe("aiChoice", () => {
	const tier = 1;
	const price = sessionPrice(tier);
	const reserve =
		PAID_TRAINING.aiReserveStakes * COACH_POINTS.base * matchWeight(tier);
	const always = (...values: number[]): Rng => {
		let i = 0;
		return () => values[Math.min(i++, values.length - 1)] ?? 0;
	};

	it("trains exactly at the reserve, not just below", () => {
		const s = squad();
		const at = aiChoice(
			{ points: price + reserve, tier, squad: s, states: noStates() },
			always(0),
		);
		expect(at).not.toBeNull();
		const below = aiChoice(
			{ points: price + reserve - 1e-6, tier, squad: s, states: noStates() },
			always(0),
		);
		expect(below).toBeNull();
		expect(
			aiChoice({ points: 0, tier, squad: s, states: noStates() }, always(0)),
		).toBeNull();
	});

	it("the reserve scales with the tier, pool coaches (tier 5) may train", () => {
		for (const t of [2, 3, 4, 5]) {
			const need =
				sessionPrice(t) +
				PAID_TRAINING.aiReserveStakes * COACH_POINTS.base * matchWeight(t);
			expect(
				aiChoice(
					{ points: need, tier: t, squad: squad(), states: noStates() },
					always(0),
				),
			).not.toBeNull();
			expect(
				aiChoice(
					{ points: need * 0.999, tier: t, squad: squad(), states: noStates() },
					always(0),
				),
			).toBeNull();
		}
	});

	it("the chance roll: below aiSessionChance trains, at it does not", () => {
		const input = {
			points: 1e6,
			tier,
			squad: squad(),
			states: noStates(),
		};
		expect(
			aiChoice(input, always(PAID_TRAINING.aiSessionChance - 1e-9, 0, 0)),
		).not.toBeNull();
		expect(
			aiChoice(input, always(PAID_TRAINING.aiSessionChance, 0, 0)),
		).toBeNull();
		let hits = 0;
		for (let seed = 1; seed <= 5000; seed++) {
			if (aiChoice(input, createRng(seed))) hits++;
		}
		expect(hits / 5000).toBeGreaterThan(0.05);
		expect(hits / 5000).toBeLessThan(0.09);
	});

	it("no roll is taken when the reserve is not kept", () => {
		let n = 0;
		aiChoice({ points: 0, tier, squad: squad(), states: noStates() }, () => {
			n++;
			return 0;
		});
		expect(n).toBe(0);
	});

	it("is deterministic for a seed", () => {
		const input = { points: 1e6, tier, squad: squad(), states: noStates() };
		for (let seed = 1; seed <= 50; seed++) {
			expect(aiChoice(input, createRng(seed))).toEqual(
				aiChoice(input, createRng(seed)),
			);
		}
	});

	it("team and individual with equal chance; team never goalkeeping", () => {
		const input = { points: 1e6, tier, squad: squad(), states: noStates() };
		let team = 0;
		let individual = 0;
		const areas = new Set<string>();
		for (let seed = 1; seed <= 20000; seed++) {
			const c = aiChoice(input, createRng(seed));
			if (!c) continue;
			if (c.kind === "team") {
				team++;
				areas.add(c.area);
			} else individual++;
		}
		expect(team + individual).toBeGreaterThan(
			20000 * PAID_TRAINING.aiSessionChance * 0.8,
		);
		expect(team / (team + individual)).toBeGreaterThan(0.45);
		expect(team / (team + individual)).toBeLessThan(0.55);
		expect([...areas].sort()).toEqual(
			["attack", "creativity", "defense", "physical"].sort(),
		);
	});

	it("an individual pick is an available player of the best eleven, with the area of his position", () => {
		// Overall = id, so the best eleven are ids 24..14; the injured 24 gives way to 13.
		const s = squad().map((p) => ({ ...p, overall: p.playerId }));
		const states: TrainingStates = new Map([
			[24, { ...freshState(), injuredFor: 2 }],
			[23, { ...freshState(), suspendedFor: 1 }],
		]);
		const picked = new Set<number>();
		for (let seed = 1; seed <= 4000; seed++) {
			const c = aiChoice(
				{ points: 1e6, tier, squad: s, states },
				createRng(seed),
			);
			if (c?.kind !== "individual") continue;
			picked.add(c.playerId);
			const p = s.find((x) => x.playerId === c.playerId);
			expect(p).toBeDefined();
			expect(c.area).toBe(POSITION_AREA[p?.position ?? "Goalkeeper"]);
		}
		expect([...picked].sort((a, b) => a - b)).toEqual([
			13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
		]);
	});

	it("returns null when nobody can be trained", () => {
		const states: TrainingStates = new Map(
			squad().map((p) => [p.playerId, { ...freshState(), injuredFor: 1 }]),
		);
		for (let seed = 1; seed <= 200; seed++) {
			expect(
				aiChoice(
					{ points: 1e6, tier, squad: squad(), states },
					createRng(seed),
				),
			).toBeNull();
		}
	});
});

describe("stream", () => {
	it("STREAM_TRAINING is 21 (20 is development)", () => {
		expect(STREAM_TRAINING).toBe(21);
	});
});
