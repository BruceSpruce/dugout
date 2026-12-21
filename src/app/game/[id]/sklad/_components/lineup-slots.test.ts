import { describe, expect, it } from "vitest";
import { cleanSaved, placePlayer } from "./lineup-slots";

const injured = new Set([7]);
const ok = (id: number) => !injured.has(id);

describe("placePlayer", () => {
	it("swaps two available players", () => {
		const r = placePlayer(
			{ starters: [1, 2], bench: [3, null] },
			"starter",
			1,
			3,
			ok,
		);
		expect(r).toEqual({ starters: [1, 3], bench: [2, null] });
	});

	it("drops an injured starter instead of moving him to the bench", () => {
		const r = placePlayer(
			{ starters: [1, 7], bench: [3, null] },
			"starter",
			1,
			3,
			ok,
		);
		expect(r).toEqual({ starters: [1, 3], bench: [null, null] });
	});

	it("drops an injured bench player instead of moving him into the eleven", () => {
		const r = placePlayer(
			{ starters: [1, 2], bench: [7, null] },
			"bench",
			0,
			2,
			ok,
		);
		expect(r).toEqual({ starters: [1, null], bench: [2, null] });
	});

	it("refuses a starter onto an empty bench spot", () => {
		expect(
			placePlayer({ starters: [1, 2], bench: [null] }, "bench", 0, 1, ok),
		).toBeNull();
	});
});

describe("cleanSaved", () => {
	const pos: Record<number, string> = {
		1: "G",
		2: "M",
		7: "M",
		8: "D",
		9: "M",
	};
	const slot = ["G", "M"];

	it("keeps a lineup without unavailable players", () => {
		const saved = { starters: [1, 2], bench: [8, null] };
		expect(
			cleanSaved(
				saved,
				{ starters: [1, 2], bench: [] },
				ok,
				(i) => slot[i],
				(id) => pos[id],
			),
		).toEqual(saved);
	});

	it("replaces an injured starter with a proposal player of the slot position", () => {
		const r = cleanSaved(
			{ starters: [1, 7], bench: [7, null] },
			{ starters: [1, 8, 9], bench: [] },
			ok,
			(i) => slot[i],
			(id) => pos[id],
		);
		expect(r).toEqual({ starters: [1, 9], bench: [null, null] });
	});

	it("takes a bench player when the proposal has nobody free", () => {
		const r = cleanSaved(
			{ starters: [1, 7], bench: [8, 9] },
			{ starters: [1, 9], bench: [8] },
			ok,
			(i) => slot[i],
			(id) => pos[id],
		);
		expect(r).toEqual({ starters: [1, 9], bench: [8, null] });
	});
});
