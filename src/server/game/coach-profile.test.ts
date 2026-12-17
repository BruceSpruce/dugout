import { describe, expect, it } from "vitest";
import { ageAt } from "~/engine/player-development";
import { coachNamePool } from "~/import/synthetic/coach-names";
import {
	COACH_AGE_MAX,
	COACH_AGE_MIN,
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
