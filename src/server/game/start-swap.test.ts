import { describe, expect, it } from "vitest";
import { ATTRIBUTE_IDS, type PlayerAttributes } from "~/engine/attributes";
import {
	buildSwapState,
	clubsOfLeagueAbove,
	replaceLineupId,
} from "./start-swap";

describe("replaceLineupId", () => {
	it("replaces the id in the same slot of starters and bench", () => {
		const out = replaceLineupId(
			{ formation: "4-4-2", starters: [1, 2, 3], bench: [4, 2, 5] },
			2,
			9,
		);
		expect(out.starters).toEqual([1, 9, 3]);
		expect(out.bench).toEqual([4, 9, 5]);
		expect(out.formation).toBe("4-4-2");
	});

	it("leaves a lineup without the id unchanged", () => {
		const out = replaceLineupId({ starters: [1], bench: [2] }, 7, 9);
		expect(out).toEqual({ starters: [1], bench: [2] });
	});
});

describe("clubsOfLeagueAbove", () => {
	const place = (tier: number, position: number) => ({
		tier,
		position,
		clubs: 2,
	});
	// A foreign country with leagues on the same tiers, listed first.
	const places = new Map([
		[91, place(3, 1)],
		[92, place(3, 2)],
		[93, place(4, 1)],
		[1, place(3, 2)],
		[2, place(3, 1)],
		[3, place(4, 1)],
	]);
	const countryOfClub = new Map([
		[91, "Elsewhere"],
		[92, "Elsewhere"],
		[93, "Elsewhere"],
		[1, "England"],
		[2, "England"],
		[3, "England"],
	]);

	it("takes only the league one tier above in the user's country", () => {
		expect(clubsOfLeagueAbove(places, countryOfClub, 3)).toEqual([
			{ clubId: 1, position: 2 },
			{ clubId: 2, position: 1 },
		]);
		expect(
			clubsOfLeagueAbove(places, countryOfClub, 93).map((c) => c.clubId),
		).toEqual([91, 92]);
	});

	it("is empty at the top of the country and for an unknown club", () => {
		expect(clubsOfLeagueAbove(places, countryOfClub, 1)).toEqual([]);
		expect(clubsOfLeagueAbove(places, countryOfClub, 7)).toEqual([]);
	});
});

describe("buildSwapState", () => {
	const mk = (playerId: number, clubId: number, overall: number) =>
		({
			playerId,
			name: `P${playerId}`,
			clubId,
			position: "Defender",
			overall,
			values: {
				...Object.fromEntries(ATTRIBUTE_IDS.map((id, i) => [id, i + 1])),
				class: 50,
			},
		}) as PlayerAttributes;
	const players = new Map([
		[1, mk(1, 10, 55.5)],
		[2, mk(2, 20, 60)],
		[3, mk(3, 21, 58)],
	]);

	it("builds the view with club names, age and overall", () => {
		const s = buildSwapState({
			swapNo: 2,
			draw: { leavingId: 1, candidateIds: [2, 3] },
			players,
			clubNames: new Map([
				[10, "Mine"],
				[20, "Up A"],
			]),
			birthDates: new Map([[2, "2000-01-01"]]),
			nationalities: new Map([
				[1, "England"],
				[2, null],
			]),
		});
		expect(s.open).toBe(true);
		if (!s.open) return;
		expect(s.swapNo).toBe(2);
		expect(s.total).toBe(1);
		expect(s.leaving.clubName).toBe("Mine");
		expect(s.leaving.age).toBeNull();
		expect(s.leaving.nationality).toBe("England");
		// Stored as unknown, and missing from the map.
		expect(s.candidates.map((c) => c.nationality)).toEqual([null, null]);
		expect(s.candidates.map((c) => c.clubName)).toEqual(["Up A", "#21"]);
		expect(s.candidates[0]?.age).toBeGreaterThan(20);
		expect(s.candidates[0]?.overall).toBe(60);
		const attrs = s.leaving.attributes;
		expect(Object.keys(attrs).sort()).toEqual([...ATTRIBUTE_IDS].sort());
		expect("class" in attrs).toBe(false);
		expect(attrs[ATTRIBUTE_IDS[0]]).toBe(1);
	});

	it("is open with no candidates when the draw has none", () => {
		const s = buildSwapState({
			swapNo: 1,
			draw: { leavingId: 1, candidateIds: [] },
			players,
			clubNames: new Map(),
			birthDates: new Map(),
			nationalities: new Map(),
		});
		expect(s.open && s.candidates).toEqual([]);
	});
});
