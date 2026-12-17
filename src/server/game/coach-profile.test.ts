import { describe, expect, it } from "vitest";
import { ageAt } from "~/engine/player-development";
import { NATIONALITIES } from "~/i18n/nationality";
import { coachNamePool, hasOwnNamePool } from "~/import/synthetic/coach-names";
import {
	COACH_AGE_MAX,
	COACH_AGE_MIN,
	drawCoachAge,
	drawCoachNationality,
	humanCoachProfile,
} from "./coach-profile";

describe("humanCoachProfile", () => {
	const rng = () => 0;
	const base = { nationality: "England", age: 40 };

	it("trims and joins the names with one space", () => {
		expect(
			humanCoachProfile(
				{ ...base, firstName: "  Jan ", lastName: " Kowalski  " },
				rng,
				2024,
			).name,
		).toBe("Jan Kowalski");
	});

	it("draws both names from the nationality pool when both are empty", () => {
		const pool = coachNamePool("England");
		const p = humanCoachProfile(
			{ ...base, firstName: " ", lastName: "" },
			rng,
			2024,
		);
		expect(p.name).toBe(`${pool.first[0]} ${pool.last[0]}`);
		expect(humanCoachProfile(base, rng, 2024).name).toBe(p.name);
	});

	it("fills only the empty part", () => {
		const pool = coachNamePool("England");
		expect(
			humanCoachProfile({ ...base, firstName: "Jan" }, rng, 2024).name,
		).toBe(`Jan ${pool.last[0]}`);
		expect(
			humanCoachProfile({ ...base, lastName: "Kowalski" }, rng, 2024).name,
		).toBe(`${pool.first[0]} Kowalski`);
	});

	it("keeps the nationality and makes the coach the given age", () => {
		for (const age of [COACH_AGE_MIN, COACH_AGE_MAX]) {
			const p = humanCoachProfile({ ...base, age }, rng, 2024);
			expect(p.nationality).toBe("England");
			expect(ageAt(p.birthDate, 2024)).toBe(age);
		}
	});
});

// Deterministic LCG, never Math.random.
const seeded = (seed: number) => () => {
	seed = (seed * 1664525 + 1013904223) % 4294967296;
	return seed / 4294967296;
};

describe("drawCoachAge", () => {
	it("stays in range at the extremes and over many seeded draws", () => {
		expect(drawCoachAge(() => 0)).toBe(COACH_AGE_MIN);
		expect(drawCoachAge(() => 0.9999999)).toBe(COACH_AGE_MAX);
		const rng = seeded(1);
		for (let i = 0; i < 1000; i++) {
			const a = drawCoachAge(rng);
			expect(Number.isInteger(a)).toBe(true);
			expect(a).toBeGreaterThanOrEqual(COACH_AGE_MIN);
			expect(a).toBeLessThanOrEqual(COACH_AGE_MAX);
		}
	});

	it("is bell-shaped around 50", () => {
		const rng = seeded(7);
		const ages = Array.from({ length: 5000 }, () => drawCoachAge(rng));
		const mean = ages.reduce((s, a) => s + a, 0) / ages.length;
		const middle = ages.filter((a) => a >= 40 && a <= 60).length / ages.length;
		expect(mean).toBeGreaterThan(49);
		expect(mean).toBeLessThan(51);
		expect(middle).toBeGreaterThan(0.6);
	});
});

describe("drawCoachNationality", () => {
	const eligible = NATIONALITIES.filter(hasOwnNamePool);

	it("only draws known nationalities with a pool of their own", () => {
		const rng = seeded(3);
		for (let i = 0; i < 500; i++) {
			const n = drawCoachNationality(rng);
			expect(NATIONALITIES).toContain(n);
			expect(hasOwnNamePool(n)).toBe(true);
		}
	});

	it("maps the rng bounds to the first and last eligible entries", () => {
		expect(drawCoachNationality(() => 0)).toBe(eligible[0]);
		expect(drawCoachNationality(() => 0.9999999)).toBe(eligible.at(-1));
	});

	it("falls back to England when nothing is eligible", () => {
		expect(drawCoachNationality(() => 0.5, ["Finland", "Ghana"])).toBe(
			"England",
		);
	});
});
