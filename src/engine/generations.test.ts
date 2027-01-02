import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import {
	ATTRIBUTE_IDS,
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import { CAREER_LEAGUES, isMarketCountry } from "./career-leagues";
import {
	type AcademyPlayer,
	type AcademyStanding,
	academyIntake,
	academyShift,
	birthDateOrAssumed,
	drawPotential,
	GENERATIONS,
	type GenerationsInput,
	planGenerations,
	potentialStars,
	type RetirementInput,
	retires,
	STREAM_ACADEMY,
	STREAM_POTENTIAL,
	STREAM_RETIREMENT,
} from "./generations";
import { deriveSeed } from "./live-match";
import { ageAt, developPlayer } from "./player-development";
import { createRng } from "./rng";
import { TRANSFERS } from "./transfers";

const TIERS = [1, 2, 3, 4, 5];
const YEAR = 2025;

const squadOf = (gk: number, df: number, mf: number, fw: number) =>
	(
		[
			["Goalkeeper", gk],
			["Defender", df],
			["Midfielder", mf],
			["Attacker", fw],
		] as [Position, number][]
	).flatMap(([position, n]) => Array.from({ length: n }, () => ({ position })));

const count = (squad: readonly { position: Position }[], position: Position) =>
	squad.filter((p) => p.position === position).length;

const intake = (
	tier: number,
	seed: number,
	squad: { position: Position }[] = squadOf(4, 12, 13, 9),
) => academyIntake({ tier, squad, seasonYear: YEAR, seed });

/** Intakes of many clubs of a tier. */
const many = (tier: number, clubs = 1000): AcademyPlayer[] =>
	Array.from({ length: clubs }, (_, i) =>
		intake(tier, deriveSeed(tier, i)),
	).flat();

const quantile = (xs: number[], q: number) =>
	[...xs].sort((a, b) => a - b)[Math.floor(xs.length * q)] as number;
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

it("has its own rng streams", () => {
	expect([STREAM_POTENTIAL, STREAM_RETIREMENT, STREAM_ACADEMY]).toEqual([
		23, 24, 25,
	]);
});

describe("birthDateOrAssumed", () => {
	it("lets a player of unknown birth date age from 27 in 2024", () => {
		for (const date of [null, "", "unknown"]) {
			const birth = birthDateOrAssumed(date);
			expect(birth).toBe("1997-07-01");
			expect([2024, 2025, 2037].map((y) => ageAt(birth, y))).toEqual([
				27, 28, 40,
			]);
		}
		expect(birthDateOrAssumed("2003-02-11")).toBe("2003-02-11");
	});
});

describe("drawPotential", () => {
	const draws = (age: number | null, overall = 40) =>
		Array.from({ length: 3000 }, (_, i) =>
			drawPotential(
				{ overall, age, position: "Midfielder" },
				createRng(deriveSeed(i, 1)),
			),
		);

	it("adds today's mean growth of 1.2 overall a year up to 24", () => {
		for (const age of [17, 20, 23]) {
			const potentials = draws(age);
			const years = 24 - age;
			expect(Math.abs(mean(potentials) - (40 + 1.2 * years))).toBeLessThan(
				0.03 * years,
			);
			// Yearly gain 0.5 to 3.5 per attribute, 0.6 of it in the overall.
			expect(Math.min(...potentials)).toBeGreaterThanOrEqual(
				40 + 0.3 * years - 0.1,
			);
			expect(Math.max(...potentials)).toBeLessThanOrEqual(
				40 + 2.1 * years + 0.1,
			);
		}
	});
	it("is the overall from 24 on and for an unknown age", () => {
		for (const age of [24, 33, null]) {
			expect(new Set(draws(age))).toEqual(new Set([40]));
		}
	});
	it("stays on the scale", () => {
		expect(Math.max(...draws(17, 97))).toBe(99.9);
	});
});

describe("potentialStars", () => {
	it("counts the thresholds the better of potential and overall reaches", () => {
		expect(
			[1, 29.9, 30, 44.9, 45, 60, 74.9, 75, 99.9].map((p) =>
				potentialStars(p, 1),
			),
		).toEqual([1, 1, 2, 2, 3, 4, 4, 5, 5]);
		expect(potentialStars(40, 61)).toBe(4);
	});
});

describe("retires", () => {
	const share = (input: Partial<RetirementInput>) => {
		const n = 4000;
		let out = 0;
		for (let i = 0; i < n; i++) {
			const all = { age: 35, ratedApps: 0, injuredFor: 0, ...input };
			if (retires(all, createRng(deriveSeed(i, 7)))) out++;
		}
		return out / n;
	};

	it("never below 33 (nor of unknown age), always from 40", () => {
		const worst = { ratedApps: 0, injuredFor: 30 };
		for (const age of [16, 27, 32, null]) {
			expect(retires({ age, ...worst }, () => 0)).toBe(false);
		}
		const best = { ratedApps: 46, injuredFor: 0 };
		for (const age of [40, 41, 50]) {
			expect(retires({ age, ...best }, () => 0.999999)).toBe(true);
		}
	});
	it("follows the chance by age", () => {
		const chances = [0.1, 0.18, 0.28, 0.4, 0.52, 0.65, 0.8];
		for (const [i, chance] of chances.entries()) {
			expect(Math.abs(share({ age: 33 + i }) - chance)).toBeLessThan(0.03);
		}
	});
	it("regular players leave half as often, long injured ones more often", () => {
		const at = (input: Partial<RetirementInput>, draw: number) =>
			retires({ age: 35, ratedApps: 0, injuredFor: 0, ...input }, () => draw);
		// 0.28, 0.14 from 20 rated appearances, 0.42 with 8 matches to miss, 0.21 with both.
		const chanceIs = (input: Partial<RetirementInput>, chance: number) => {
			expect(at(input, chance - 0.001)).toBe(true);
			expect(at(input, chance + 0.001)).toBe(false);
		};
		chanceIs({ ratedApps: 19, injuredFor: 7 }, 0.28);
		chanceIs({ ratedApps: 20 }, 0.14);
		chanceIs({ injuredFor: 8 }, 0.42);
		chanceIs({ ratedApps: 20, injuredFor: 8 }, 0.21);
		// 0.8 x 1.5 is capped at 1.
		expect(at({ age: 39, injuredFor: 8 }, 0.999999)).toBe(true);
	});
});

describe("academyIntake", () => {
	it("gives 2-3 players to a league club and 1-2 to a pool club", () => {
		for (const tier of TIERS) {
			const sizes = Array.from(
				{ length: 400 },
				(_, i) => intake(tier, deriveSeed(tier, i)).length,
			);
			const expected = tier === 5 ? [1, 2] : [2, 3];
			expect([...new Set(sizes)].sort()).toEqual(expected);
			expect(Math.abs(mean(sizes) - mean(expected))).toBeLessThan(0.1);
		}
	});

	it("are 16-18 on 1 July, with a start overall on target", () => {
		for (const tier of TIERS) {
			const players = many(tier);
			expect([...new Set(players.map((p) => p.age))].sort()).toEqual([
				16, 17, 18,
			]);
			for (const p of players) {
				expect(ageAt(p.birthDate, YEAR)).toBe(p.age);
				expect(p.minutes).toBe(0);
				expect(p).toMatchObject(aggregateAttributes(p.values, p.position));
				const values = ATTRIBUTE_IDS.map((id) => p.values[id]);
				expect(Math.min(...values)).toBeGreaterThanOrEqual(1);
				expect(Math.max(...values)).toBeLessThanOrEqual(99.9);
				expect(p.values.class).toBeLessThanOrEqual(p.potential);
				// Gap: 0.6-1 of 3.5 x 0.6 a year, at most 35% of the potential.
				const reachable = 2.1 * (24 - p.age);
				const limit = 0.35 * p.potential;
				const gap = p.potential - p.overall;
				expect(gap).toBeLessThanOrEqual(Math.min(reachable, limit) + 0.5);
				expect(gap).toBeGreaterThanOrEqual(
					Math.min(0.6 * reachable, limit) - 0.5,
				);
			}
		}
	});

	it("has the tuned potential of the tier", () => {
		// p10 / median / p90 of GENERATIONS.academy.potential: mean -+ 1.28 sd, not below min.
		const expected = [
			[41, 52.5, 64],
			[29.8, 40, 50.2],
			[19.4, 29, 38.6],
			[18.4, 28, 37.6],
			[7.5, 14, 26.8],
		];
		for (const tier of TIERS) {
			const potentials = many(tier, 3000).map((p) => p.potential);
			for (const [i, q] of [0.1, 0.5, 0.9].entries()) {
				const target = expected[tier - 1]?.[i] as number;
				expect(Math.abs(quantile(potentials, q) - target)).toBeLessThan(3.5);
			}
			expect(Math.max(...potentials)).toBeLessThanOrEqual(90);
			// Talents of 4 stars and more come up in every tier.
			expect(potentials.some((p) => p >= 60)).toBe(true);
		}
	});

	it("gives taller players a better heading", () => {
		const players = many(3).filter((p) => p.position === "Defender");
		const lead = (tall: boolean) =>
			mean(
				players
					.filter((p) => (tall ? p.heightCm > 190 : p.heightCm < 178))
					.map((p) => p.values.heading - p.overall),
			);
		expect(lead(true) - lead(false)).toBeGreaterThan(20);
	});

	it("reaches the potential by 24 under the yearly limit", () => {
		const off: number[] = [];
		for (const [i, p] of many(2, 200).entries()) {
			let { values, overall } = p;
			const rng = createRng(i);
			for (let age = p.age; age < GENERATIONS.matureAge; age++) {
				values = developPlayer(
					{
						values,
						position: p.position,
						age,
						ratedApps: 0,
						avgRating: null,
						coachOffset: 0,
						focusShares: {},
						potential: p.potential,
						overall,
					},
					rng,
				).values;
				overall = aggregateAttributes(values, p.position).overall;
			}
			off.push(overall - p.potential);
		}
		expect(Math.abs(mean(off))).toBeLessThan(0.3);
		const distances = off.map(Math.abs);
		expect(quantile(distances, 0.95)).toBeLessThan(1);
		// The best fall short: some of their attributes stop at 99.9.
		expect(Math.max(...distances)).toBeLessThan(4);
	});

	it("refills the positions and the size below the bounds", () => {
		for (let seed = 1; seed <= 50; seed++) {
			for (const tier of TIERS) {
				// Exactly at the minimum of goalkeepers, one of whom retired.
				const keepers = intake(tier, seed, squadOf(1, 9, 9, 6));
				expect(keepers[0]?.position).toBe("Goalkeeper");
				for (const squad of [
					squadOf(0, 5, 5, 1),
					squadOf(2, 6, 6, 3),
					squadOf(1, 5, 12, 6),
				]) {
					const full = [...squad, ...intake(tier, seed, squad)];
					expect(full.length).toBeGreaterThanOrEqual(TRANSFERS.squad.min);
					for (const [position, min] of Object.entries(
						TRANSFERS.squad.positions,
					)) {
						expect(count(full, position as Position)).toBeGreaterThanOrEqual(
							min,
						);
					}
				}
			}
		}
	});

	it("never passes the largest squad", () => {
		const sizes = (squad: { position: Position }[]) =>
			new Set(Array.from({ length: 50 }, (_, i) => intake(1, i, squad).length));
		expect(sizes(squadOf(6, 19, 20, 15))).toEqual(new Set([0]));
		expect(sizes(squadOf(6, 19, 20, 14))).toEqual(new Set([1]));
		expect(sizes(squadOf(6, 19, 20, 13))).toEqual(new Set([2]));
	});

	it("draws towards the shares of a normal squad", () => {
		// Far too many defenders: none comes.
		const players = Array.from({ length: 100 }, (_, i) =>
			intake(1, i, squadOf(3, 25, 10, 7)),
		).flat();
		expect(count(players, "Defender")).toBe(0);
		expect(count(players, "Midfielder")).toBeGreaterThan(0);
		expect(count(players, "Attacker")).toBeGreaterThan(0);
	});

	it("refuses an unknown tier", () => {
		expect(() => intake(6, 1)).toThrow("no potential");
	});
});

/** The club in the middle of a league of 19, so its place moves nothing. */
const middle = (strengthOffset: number): AcademyStanding => ({
	strengthOffset,
	position: 10,
	clubs: 19,
	spread: 1,
});

describe("academyShift", () => {
	it("falls with the place, by nothing on average", () => {
		for (const [clubs, spread] of [
			[18, 1],
			[100, 1.6],
		] as const) {
			const shifts = Array.from({ length: clubs }, (_, i) =>
				academyShift({ strengthOffset: 1, position: i + 1, clubs, spread }),
			);
			for (let i = 1; i < clubs; i++) {
				expect(shifts[i]).toBeLessThan(shifts[i - 1] as number);
			}
			expect(mean(shifts)).toBeCloseTo(0, 9);
			expect(shifts[0]).toBeCloseTo(7 * spread, 9);
		}
	});

	it("falls with the strength offset and gives no background league more than tier 1", () => {
		const offsets = CAREER_LEAGUES.flatMap((l) =>
			isMarketCountry(l.country) ? [] : [l.strengthOffset ?? 0],
		);
		expect(offsets).toHaveLength(5);
		for (const offset of offsets) {
			const shift = academyShift(middle(offset));
			expect(shift).toBeLessThanOrEqual(0);
			expect(academyShift(middle(offset + 1))).toBeLessThan(shift);
		}
	});
});

describe("the academy of a club outside the market", () => {
	const intakes = (standing?: AcademyStanding) =>
		Array.from({ length: 1500 }, (_, i) =>
			academyIntake({
				tier: 1,
				squad: squadOf(4, 12, 13, 9),
				seasonYear: YEAR,
				seed: deriveSeed(3, i),
				...(standing ? { standing } : {}),
			}),
		).flat();
	const plain = intakes();

	it("moves the potentials and nothing else the draws decide", () => {
		const weak = intakes(middle(11));
		const bare = (players: AcademyPlayer[]) =>
			players.map(({ no, age, birthDate, position, heightCm }) => ({
				no,
				age,
				birthDate,
				position,
				heightCm,
			}));
		expect(bare(weak)).toEqual(bare(plain));
		const moved =
			mean(weak.map((p) => p.potential)) - mean(plain.map((p) => p.potential));
		expect(moved).toBeGreaterThan(-8.2);
		expect(moved).toBeLessThan(-7.4);
	});

	it("is that of its tier for the middle club at the reference offset", () => {
		expect(intakes(middle(1))).toEqual(plain);
	});

	it("keeps talents and a floor in the weakest club", () => {
		const last = intakes({
			strengthOffset: 20,
			position: 100,
			clubs: 100,
			spread: 1.6,
		}).map((p) => p.potential);
		expect(Math.min(...last)).toBeGreaterThanOrEqual(7.5);
		expect(last.some((p) => p >= 60)).toBe(true);
		expect(quantile(last, 0.5)).toBeLessThan(30);
	});
});

describe("planGenerations", () => {
	/** A club of every tier; ages 17-43. */
	function world(): GenerationsInput {
		const squads = new Map<number, PlayerAttributes[]>();
		const ages = new Map<number, number | null>();
		const ratedApps = new Map<number, number>();
		const injuredFor = new Map<number, number>();
		let playerId = 1;
		for (let clubId = 1; clubId <= 20; clubId++) {
			const squad = squadOf(2, 6, 9, 8).map(({ position }) => {
				const id = playerId++;
				ages.set(id, id % 40 === 0 ? null : 17 + (id % 27));
				ratedApps.set(id, id % 30);
				if (id % 7 === 0) injuredFor.set(id, id % 12);
				const values = flatValues(40);
				return {
					playerId: id,
					name: `P${id}`,
					clubId,
					position,
					minutes: 0,
					...aggregateAttributes(values, position),
					values,
					heightCm: null,
				};
			});
			squads.set(clubId, squad);
		}
		return {
			clubs: [...squads.keys()].map((clubId) => ({
				clubId,
				tier: 1 + (clubId % 5),
			})),
			squads,
			ages,
			ratedApps,
			injuredFor,
			seasonYear: YEAR,
			seedOf: (stream, id) => deriveSeed(99, stream, 2, id),
		};
	}

	it("retires the old and refills every club within the bounds", () => {
		const input = world();
		const { retired, joined } = planGenerations(input);
		const gone = new Set(retired.map((r) => r.playerId));
		for (const r of retired) {
			expect(r.age).toBe(input.ages.get(r.playerId));
			expect(r.age).toBeGreaterThanOrEqual(33);
			expect(r.overall).toBe(40);
		}
		for (const [id, age] of input.ages) {
			if (age !== null && age >= 40) expect(gone.has(id)).toBe(true);
		}
		let refilled = 0;
		for (const { clubId, tier } of input.clubs) {
			const squad = input.squads.get(clubId) ?? [];
			const staying = squad.filter((p) => !gone.has(p.playerId));
			const own = joined.filter((p) => p.clubId === clubId);
			expect(own.map((p) => p.no)).toEqual(own.map((_, i) => i + 1));
			if (count(staying, "Goalkeeper") < 2) refilled++;
			const full = [...staying, ...own];
			expect(full.length).toBeGreaterThanOrEqual(TRANSFERS.squad.min);
			expect(count(full, "Goalkeeper")).toBeGreaterThanOrEqual(2);
			expect(count(full, "Defender")).toBeGreaterThanOrEqual(6);
			expect(own.length).toBeGreaterThanOrEqual(tier === 5 ? 1 : 2);
		}
		expect(refilled).toBeGreaterThan(0);
	});

	it("leaves every other club as it is when some have a standing", () => {
		const input = world();
		const plan = planGenerations(input);
		const anchored = planGenerations({
			...input,
			clubs: input.clubs.map((c) =>
				c.clubId <= 3 ? { ...c, standing: middle(6) } : c,
			),
		});
		const others = (joined: { clubId: number }[]) =>
			joined.filter((p) => p.clubId > 3);
		expect(anchored.retired).toEqual(plan.retired);
		expect(others(anchored.joined)).toEqual(others(plan.joined));
		expect(anchored.joined).not.toEqual(plan.joined);
	});

	it("does not depend on the order of the input and leaves it unchanged", () => {
		const { seedOf, ...input } = world();
		const before = structuredClone(input);
		const plan = planGenerations({ ...input, seedOf });
		expect(input).toEqual(before);
		const shuffled = {
			...input,
			clubs: [...input.clubs].reverse(),
			squads: new Map(
				[...input.squads]
					.reverse()
					.map(([id, s]) => [id, [...s].reverse()] as const),
			),
			ages: new Map([...input.ages].reverse()),
		};
		expect(planGenerations({ ...shuffled, seedOf })).toEqual(plan);
	});
});
