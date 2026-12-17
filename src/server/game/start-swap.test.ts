import { describe, expect, it } from "vitest";
import { ATTRIBUTE_IDS, type PlayerAttributes } from "~/engine/attributes";
import { buildSwapState, replaceLineupId } from "./start-swap";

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
		});
		expect(s.open).toBe(true);
		if (!s.open) return;
		expect(s.swapNo).toBe(2);
		expect(s.total).toBe(1);
		expect(s.leaving.clubName).toBe("Mine");
		expect(s.leaving.age).toBeNull();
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
		});
		expect(s.open && s.candidates).toEqual([]);
	});
});
