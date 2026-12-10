import { describe, expect, it } from "vitest";
import { ageAt } from "~/engine/player-development";
import {
	COACH_AGE_MAX,
	COACH_AGE_MIN,
	humanCoachProfile,
} from "./coach-profile";

describe("humanCoachProfile", () => {
	const base = { nationality: "England", age: 40 };

	it("trims and joins the names with one space", () => {
		expect(
			humanCoachProfile(
				{ ...base, firstName: "  Jan ", lastName: " Kowalski  " },
				"You",
				2024,
			).name,
		).toBe("Jan Kowalski");
	});

	it("falls back to the default name when both are empty", () => {
		expect(humanCoachProfile(base, "You", 2024).name).toBe("You");
		expect(
			humanCoachProfile({ ...base, firstName: " ", lastName: "" }, "You", 2024)
				.name,
		).toBe("You");
	});

	it("accepts one name only", () => {
		expect(
			humanCoachProfile({ ...base, firstName: "Jan" }, "You", 2024).name,
		).toBe("Jan");
		expect(
			humanCoachProfile({ ...base, lastName: "Kowalski" }, "You", 2024).name,
		).toBe("Kowalski");
	});

	it("keeps the nationality and makes the coach the given age", () => {
		for (const age of [COACH_AGE_MIN, COACH_AGE_MAX]) {
			const p = humanCoachProfile({ ...base, age }, "You", 2024);
			expect(p.nationality).toBe("England");
			expect(ageAt(p.birthDate, 2024)).toBe(age);
		}
	});
});
