import { describe, expect, it } from "vitest";
import { OUT_OF_POSITION_FACTOR } from "~/engine/tactics";
import {
	nextYellowBan,
	offList,
	offOptions,
	offSuggestions,
	onOptions,
	slotOptions,
} from "./sub-hints";

const off = (
	playerId: number,
	fitness: number,
	rating: number | null,
	sentOff = false,
) => ({ playerId, fitness, rating, sentOff });

describe("offOptions", () => {
	it("sorts by fitness ascending, ties by playerId, and drops a sent-off player", () => {
		const list = [
			off(3, 80, 6),
			off(1, 60, 7),
			off(2, 60, 5),
			off(4, 10, 3, true),
		];
		expect(offOptions(list).map((s) => s.playerId)).toEqual([1, 2, 3]);
	});
	it("does not mutate the input", () => {
		const list = [off(2, 90, 6), off(1, 50, 6)];
		offOptions(list);
		expect(list.map((s) => s.playerId)).toEqual([2, 1]);
	});
});

describe("offSuggestions: substitutes", () => {
	it("a substitute with the lowest rating and fitness is not suggested, but stays in the full list", () => {
		const list = [
			{ ...off(1, 20, 4), cameOn: true },
			off(2, 60, 6),
			off(3, 70, 7),
		];
		expect(offSuggestions(list).map((x) => x.playerId)).toEqual([2, 3]);
		expect(offOptions(list).map((x) => x.playerId)).toEqual([1, 2, 3]);
	});
	it("an injured substitute is offered first by offList", () => {
		const list = [{ ...off(1, 20, 4), cameOn: true }, off(2, 60, 6)];
		const l = offList(list, [9]);
		expect(
			l.suggestions.map((e) =>
				e.kind === "injured" ? 9 : e.candidate.playerId,
			),
		).toEqual([9, 2]);
	});
});

describe("offSuggestions", () => {
	it("gives the lowest rating and the lowest fitness", () => {
		const s = offSuggestions([off(1, 90, 5.5), off(2, 50, 7), off(3, 70, 6)]);
		expect(s.map((x) => x.playerId)).toEqual([1, 2]);
	});
	it("gives two distinct players when one is both lowest", () => {
		const s = offSuggestions([off(1, 40, 5), off(2, 60, 7), off(3, 70, 6)]);
		expect(s.map((x) => x.playerId)).toEqual([1, 2]);
	});
	it("skips players without a rating for the rating pick", () => {
		const s = offSuggestions([
			off(1, 30, null),
			off(2, 80, 6.4),
			off(3, 90, 7),
		]);
		expect(s.map((x) => x.playerId)).toEqual([2, 1]);
	});
	it("returns one player for one candidate and none for none", () => {
		expect(offSuggestions([off(1, 50, 6)]).map((x) => x.playerId)).toEqual([1]);
		expect(offSuggestions([])).toEqual([]);
	});
	it("never suggests a sent-off player", () => {
		const s = offSuggestions([
			off(1, 10, 2, true),
			off(2, 80, 6),
			off(3, 90, 7),
		]);
		expect(s.map((x) => x.playerId)).toEqual([2, 3]);
	});
});

const cand = (
	playerId: number,
	position: "Goalkeeper" | "Defender" | "Midfielder" | "Attacker",
	overall: number,
	fitness?: number,
) => ({ playerId, position, overall, fitness });

describe("offList", () => {
	const slots = [
		off(3, 80, 6),
		off(1, 60, 7),
		off(2, 60, 5),
		off(4, 10, 3, true),
	];
	const player = (list: typeof slots) =>
		list.map((candidate) => ({ kind: "player", candidate }));
	it("puts one injured player first in suggestions and all", () => {
		const r = offList(slots, [9]);
		const head = { kind: "injured", playerId: 9 };
		expect(r.suggestions).toEqual([head, ...player(offSuggestions(slots))]);
		expect(r.all).toEqual([head, ...player(offOptions(slots))]);
	});
	it("keeps the order of two injured players", () => {
		const r = offList(slots, [8, 7]);
		expect(r.all.slice(0, 2)).toEqual([
			{ kind: "injured", playerId: 8 },
			{ kind: "injured", playerId: 7 },
		]);
		expect(r.suggestions.slice(0, 2)).toEqual(r.all.slice(0, 2));
	});
	it("equals the existing functions without injured players", () => {
		const r = offList(slots, []);
		expect(r.suggestions).toEqual(player(offSuggestions(slots)));
		expect(r.all).toEqual(player(offOptions(slots)));
	});
	it("never lists a sent-off player", () => {
		const r = offList(slots, [9]);
		const ids = (l: typeof r.all) =>
			l.flatMap((e) => (e.kind === "player" ? [e.candidate.playerId] : []));
		expect(ids(r.all)).not.toContain(4);
		expect(ids(r.suggestions)).not.toContain(4);
	});
});

describe("onOptions / slotOptions", () => {
	it("puts the role's position first, each group by strength descending", () => {
		const bench = [
			cand(1, "Attacker", 80),
			cand(2, "Defender", 60),
			cand(3, "Defender", 70),
			cand(4, "Midfielder", 75),
		];
		const o = onOptions(bench, "DEF");
		expect(o.map((x) => x.player.playerId)).toEqual([3, 2, 1, 4]);
		expect(o.map((x) => x.inPosition)).toEqual([true, true, false, false]);
	});
	it("a weaker player in position beats a stronger one out of position", () => {
		const o = slotOptions(
			[cand(1, "Attacker", 90), cand(2, "Midfielder", 50)],
			"CM",
		);
		expect(o[0]?.player.playerId).toBe(2);
	});
	it("expected % = position factor x fitness share", () => {
		const o = onOptions(
			[cand(1, "Defender", 70, 80), cand(2, "Attacker", 70, 50)],
			"DEF",
		);
		expect(o[0]?.expectedPct).toBe(80);
		expect(o[1]?.factor).toBe(OUT_OF_POSITION_FACTOR);
		expect(o[1]?.expectedPct).toBe(
			Math.round(100 * OUT_OF_POSITION_FACTOR * 0.5),
		);
	});
	it("fitness missing counts as 100", () => {
		expect(slotOptions([cand(1, "Defender", 70)], "DEF")[0]?.expectedPct).toBe(
			100,
		);
	});
	it("orders by overall including fitness (lower effective strength later)", () => {
		const o = slotOptions(
			[cand(1, "Defender", 55), cand(2, "Defender", 65)],
			"DEF",
		);
		expect(o.map((x) => x.player.playerId)).toEqual([2, 1]);
	});
	it("ties by playerId", () => {
		const o = slotOptions(
			[cand(5, "Defender", 60), cand(4, "Defender", 60)],
			"DEF",
		);
		expect(o.map((x) => x.player.playerId)).toEqual([4, 5]);
	});
});

describe("nextYellowBan", () => {
	it("returns the next threshold that still bans", () => {
		expect(nextYellowBan(0, 5)).toBe(5);
		expect(nextYellowBan(4, 10)).toBe(5);
		expect(nextYellowBan(5, 10)).toBe(10);
	});
	it("drops the 5-yellow threshold after round 19 of 38", () => {
		expect(nextYellowBan(3, 20)).toBe(10);
		expect(nextYellowBan(9, 33)).toBe(15);
		expect(nextYellowBan(15, 1)).toBeNull();
	});
	it("scales cutoffs with the season length", () => {
		expect(nextYellowBan(0, 23, 46)).toBe(5);
		expect(nextYellowBan(0, 24, 46)).toBe(10);
	});
});
