import { describe, expect, it } from "vitest";
import { flatValues } from "~/engine/__fixtures__/attribute-values";

import type { PlayerAttributes, Position } from "~/engine/attributes";
import type { LiveChange } from "~/engine/live-match";
import { FORMATIONS } from "~/engine/tactics";
import { lastUserFormation, reslotLineup } from "./last-formation";

const player = (
	playerId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId: 1,
	position,
	minutes: 900,
	attack: overall,
	creativity: overall,
	defense: overall,
	goalkeeping: overall,
	discipline: overall,
	overall,
	values: flatValues(overall),
	heightCm: null,
});

// 2 GK, 7 DEF, 7 MID, 5 ATT = 21 players, ids 1..21.
const squad: PlayerAttributes[] = [
	...[1, 2].map((i) => player(i, "Goalkeeper", 70 - i)),
	...[3, 4, 5, 6, 7, 8, 9].map((i) => player(i, "Defender", 80 - i)),
	...[10, 11, 12, 13, 14, 15, 16].map((i) => player(i, "Midfielder", 90 - i)),
	...[17, 18, 19, 20, 21].map((i) => player(i, "Attacker", 100 - i)),
];

const saved = {
	formation: "4-4-2",
	style: "defensive",
	starters: [1, 3, 4, 5, 6, 10, 11, 12, 13, 17, 18],
	bench: [2, 7, 8, 9, 14, 15, 16, 19, 20],
};

describe("lastUserFormation", () => {
	it("formacja ostatniej zmiany taktyki gracza", () => {
		const changes: LiveChange[] = [
			{ minute: 10, by: "player", kind: "sub", out: 17, in: 19 },
			{
				minute: 20,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "balanced",
			},
			{ minute: 30, by: "ai", kind: "sub", out: 18, in: 20 },
			{
				minute: 50,
				by: "player",
				kind: "tactic",
				formation: "5-3-2",
				style: "defensive",
			},
			{ minute: 60, by: "ai", kind: "takeover" },
			{ minute: 70, by: "ai", kind: "sub", out: 3, in: 7 },
		];
		expect(lastUserFormation(changes)).toBe("5-3-2");
	});

	it("bez zmiany taktyki: null (zmiany i przejecie AI nie licza sie)", () => {
		expect(lastUserFormation([])).toBeNull();
		expect(
			lastUserFormation([
				{ minute: 10, by: "ai", kind: "sub", out: 17, in: 19 },
				{ minute: 60, by: "ai", kind: "takeover" },
			]),
		).toBeNull();
	});
});

describe("reslotLineup", () => {
	it("ta sama jedenastka w kolejnosci slotow nowej formacji, lawka i styl bez zmian", () => {
		const next = reslotLineup(saved, squad, "4-3-3");
		expect(next.formation).toBe("4-3-3");
		expect(next.style).toBe("defensive");
		expect(next.bench).toEqual(saved.bench);
		expect([...next.starters].sort((a, b) => a - b)).toEqual(
			[...saved.starters].sort((a, b) => a - b),
		);
		// GK, 4 DEF, 3 CM, 3 ST: the weakest midfielder fills the third striker slot.
		expect(next.starters).toEqual([1, 3, 4, 5, 6, 10, 11, 12, 17, 18, 13]);
		expect(next.starters).toHaveLength(FORMATIONS["4-3-3"].length);
	});

	it("zawodnik spoza kadry wypada", () => {
		const next = reslotLineup(
			{ ...saved, starters: [...saved.starters.slice(0, 10), 999] },
			squad,
			"4-5-1",
		);
		expect(next.starters).toHaveLength(10);
		expect(next.starters).not.toContain(999);
	});
});
