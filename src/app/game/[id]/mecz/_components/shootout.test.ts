import { describe, expect, it } from "vitest";

import { revealedEvents, shootoutReveal } from "./shootout";

const kicks = [
	{ side: "home", scored: true },
	{ side: "away", scored: false },
	{ side: "home", scored: false },
	{ side: "away", scored: true },
	{ side: "home", scored: true },
] as const;

describe("shootoutReveal", () => {
	it("scores only the revealed kicks", () => {
		expect(shootoutReveal([...kicks], 0)).toEqual({
			total: 5,
			shown: 0,
			done: false,
			score: { home: 0, away: 0 },
		});
		expect(shootoutReveal([...kicks], 3)).toEqual({
			total: 5,
			shown: 3,
			done: false,
			score: { home: 1, away: 0 },
		});
		expect(shootoutReveal([...kicks], 5)).toEqual({
			total: 5,
			shown: 5,
			done: true,
			score: { home: 2, away: 1 },
		});
	});

	it("clamps the count, and is done without a shootout", () => {
		expect(shootoutReveal([...kicks], 99).shown).toBe(5);
		expect(shootoutReveal([...kicks], -1).shown).toBe(0);
		expect(shootoutReveal([], 0)).toMatchObject({ total: 0, done: true });
	});
});

describe("revealedEvents", () => {
	// Newest first, as the match view sends them; `kick` = order of the shootout.
	const events = [
		{ kind: "shootoutEnd" as const, kick: 0 },
		{ kind: "penalty" as const, kick: 3 },
		{ kind: "penalty" as const, kick: 2 },
		{ kind: "penalty" as const, kick: 1 },
		{ kind: "extraTimeEnd" as const, kick: 0 },
		{ kind: "goal" as const, kick: 0 },
	];
	const shown = (n: number) =>
		revealedEvents(events, n).map((e) => `${e.kind}${e.kick || ""}`);

	it("adds the kicks one by one, the first one first, the end after the last", () => {
		expect(shown(0)).toEqual(["extraTimeEnd", "goal"]);
		expect(shown(1)).toEqual(["penalty1", "extraTimeEnd", "goal"]);
		expect(shown(2)).toEqual(["penalty2", "penalty1", "extraTimeEnd", "goal"]);
		expect(revealedEvents(events, 3)).toEqual(events);
	});

	it("leaves a feed without a shootout as it is", () => {
		const league = events.slice(4);
		expect(revealedEvents(league, 0)).toEqual(league);
	});
});
