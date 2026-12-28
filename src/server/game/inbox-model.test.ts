import { describe, expect, it } from "vitest";
import {
	drawKey,
	type InboxMessage,
	isDelivered,
	maskPendingDraw,
	messageHref,
	messageKey,
	parseParams,
} from "./inbox-model";

const cup: InboxMessage = {
	kind: "cupDraw",
	params: { cup: 48, round: 3, userIn: true, opponentClubId: 12 },
};
const window: InboxMessage = {
	kind: "coachWindow",
	params: { window: "winter", sacked: 4, hired: 4 },
};
const end: InboxMessage = {
	kind: "seasonEnd",
	params: {
		clubId: 1,
		tier: 2,
		place: 3,
		outcome: "met",
		move: "playoff",
	},
};
const world: InboxMessage = {
	kind: "worldMoves",
	params: { promoted: 10, relegated: 10 },
};
const offers: InboxMessage = {
	kind: "coachOffers",
	params: { window: "summer", count: 2 },
};
const transfers: InboxMessage = {
	kind: "transfers",
	params: { window: "winter", count: 41 },
};
const generations: InboxMessage = {
	kind: "generations",
	params: {
		clubId: 5,
		joined: [11, 12],
		retired: [3],
		worldJoined: 300,
		worldRetired: 95,
	},
};

describe("messageKey", () => {
	it("is unique per kind and discriminator", () => {
		expect(messageKey(cup)).toBe("cupDraw:48:3");
		expect(
			messageKey({ kind: "cupDraw", params: { ...cup.params, cup: 45 } }),
		).toBe("cupDraw:45:3");
		expect(messageKey(window)).toBe("coachWindow:winter");
		expect(messageKey(end)).toBe("seasonEnd");
		expect(messageKey(world)).toBe("worldMoves");
		expect(messageKey(offers)).toBe("coachOffers:summer");
		// One per window whatever the count, so a replayed write adds nothing.
		expect(messageKey(transfers)).toBe("transfers:winter");
		expect(messageKey(generations)).toBe("generations");
	});
});

describe("messageHref", () => {
	it("links every kind", () => {
		expect(messageHref(7, { ...cup, seasonNo: 2 })).toBe(
			"/game/7/puchar?cup=48",
		);
		expect(
			messageHref(7, {
				kind: "cupDraw",
				params: { ...cup.params, cup: 143 },
				seasonNo: 2,
			}),
		).toBe("/game/7/puchar?cup=143");
		expect(messageHref(7, { ...window, seasonNo: 2 })).toBe(
			"/game/7/okno#s2-winter",
		);
		expect(messageHref(7, { ...end, seasonNo: 2 })).toBe("/game/7/sezon/2");
		expect(messageHref(7, { ...world, seasonNo: 2 })).toBe("/game/7/sezon/2");
		expect(messageHref(7, { ...offers, seasonNo: 2 })).toBe("/game/7");
		expect(messageHref(7, { ...transfers, seasonNo: 2 })).toBe(
			"/game/7/transfery?okno=2-winter",
		);
		expect(messageHref(7, { ...generations, seasonNo: 2 })).toBe(
			"/game/7/klub/5",
		);
		expect(
			messageHref(7, {
				kind: "generations",
				params: {
					...generations.params,
					clubId: null,
					joined: [],
					retired: [],
				},
				seasonNo: 2,
			}),
		).toBe("/game/7");
	});
});

describe("parseParams", () => {
	it("accepts valid params of all kinds", () => {
		for (const m of [cup, window, end, world, offers, transfers, generations]) {
			expect(parseParams(m.kind, m.params)).toEqual(m.params);
		}
	});

	it("accepts cupDraw with the user out and no opponent", () => {
		const p = { cup: 48, round: 7, userIn: false, opponentClubId: null };
		expect(parseParams("cupDraw", p)).toEqual(p);
		// The FA Cup has 9 rounds.
		const fa = { ...p, cup: 45, round: 9 };
		expect(parseParams("cupDraw", fa)).toEqual(fa);
	});

	it("accepts cupDraw with and without `seen` (screen-pack-3 p3)", () => {
		// Written before the draws were remembered: no key, and none is added.
		expect(parseParams("cupDraw", cup.params)).not.toHaveProperty("seen");
		const seen = { ...cup.params, seen: true };
		expect(parseParams("cupDraw", seen)).toEqual(seen);
		expect(parseParams("cupDraw", { ...cup.params, seen: 1 })).toBeNull();
		expect(messageKey({ ...cup, params: seen } as InboxMessage)).toBe(
			messageKey(cup),
		);
	});

	it("accepts seasonEnd with nulls", () => {
		const p = {
			clubId: 1,
			tier: 4,
			place: null,
			outcome: null,
			move: null,
		};
		expect(parseParams("seasonEnd", p)).toEqual(p);
	});

	it("rejects bad params", () => {
		expect(parseParams("nope", cup.params)).toBeNull();
		expect(parseParams("cupDraw", window.params)).toBeNull();
		expect(parseParams("cupDraw", { ...cup.params, round: "3" })).toBeNull();
		expect(parseParams("cupDraw", { ...cup.params, round: 8 })).toBeNull();
		expect(
			parseParams("cupDraw", { ...cup.params, cup: 45, round: 10 }),
		).toBeNull();
		expect(parseParams("cupDraw", { ...cup.params, cup: 39 })).toBeNull();
		const { cup: _cup, ...noCup } = cup.params as { cup: number };
		expect(parseParams("cupDraw", noCup)).toBeNull();
		expect(parseParams("cupDraw", { ...cup.params, round: 1.5 })).toBeNull();
		expect(parseParams("cupDraw", { ...cup.params, userIn: "yes" })).toBeNull();
		expect(
			parseParams("coachWindow", { ...window.params, window: "spring" }),
		).toBeNull();
		expect(
			parseParams("coachWindow", { ...window.params, sacked: 1.2 }),
		).toBeNull();
		expect(
			parseParams("worldMoves", { promoted: 1, relegated: 2, extra: 1 }),
		).toBeNull();
		expect(parseParams("worldMoves", { promoted: 1 })).toBeNull();
		expect(
			parseParams("seasonEnd", { ...end.params, outcome: "great" }),
		).toBeNull();
		expect(parseParams("worldMoves", null)).toBeNull();
		for (const bad of [
			{ window: "summer", count: 0 },
			{ window: "summer", count: 4 },
			{ window: "summer", count: 1.5 },
			{ window: "spring", count: 1 },
			{ window: "summer", count: 1, extra: 1 },
			{ window: "summer" },
		]) {
			expect(parseParams("coachOffers", bad)).toBeNull();
		}
		for (const bad of [
			{ window: "summer", count: 0 },
			{ window: "spring", count: 1 },
			{ window: "summer", count: 1, extra: 1 },
		]) {
			expect(parseParams("transfers", bad)).toBeNull();
		}
		for (const bad of [
			{ ...generations.params, joined: ["x"] },
			{ ...generations.params, worldJoined: -1 },
			{ ...generations.params, extra: 1 },
			// Without a club there is nobody to name.
			{ ...generations.params, clubId: null },
		]) {
			expect(parseParams("generations", bad)).toBeNull();
		}
		expect(parseParams("toString", {})).toBeNull();
	});
});

describe("maskPendingDraw (screen-pack-3 p3)", () => {
	const current = { seasonNo: 2, pendingDraws: new Set([drawKey(48, 3)]) };

	it("takes the opponent out of a copy of the params of a pending draw", () => {
		const stored = { ...cup, seasonNo: 2 };
		const masked = maskPendingDraw(stored, current);
		expect(masked).toEqual({
			drawPending: true,
			params: { ...cup.params, opponentClubId: null },
		});
		expect(cup.params).toMatchObject({ opponentClubId: 12 });
	});

	it("leaves the same round of the season before, another round and another kind alone", () => {
		for (const m of [
			{ ...cup, seasonNo: 1 },
			{
				kind: cup.kind,
				seasonNo: 2,
				params: { ...cup.params, round: 4 } as InboxMessage["params"],
			},
			{ ...transfers, seasonNo: 2 },
		]) {
			expect(maskPendingDraw(m, current)).toEqual({
				drawPending: false,
				params: m.params,
			});
		}
	});
});

describe("isDelivered (cup-draw-earlier)", () => {
	const at = (currentRound: number, revealPosition = currentRound) => ({
		seasonNo: 2,
		currentRound,
		revealPosition,
	});

	it("delivers a cup draw from its draw position, compared with the reveal position", () => {
		// League Cup round 2 at position 7, drawn at 6.
		expect(isDelivered("cupDraw", 2, 7, at(5))).toBe(false);
		expect(isDelivered("cupDraw", 2, 7, at(6))).toBe(true);
		// A 38-round user at 5 whose next match is at 6.
		expect(isDelivered("cupDraw", 2, 7, at(5, 6))).toBe(true);
		// An earlier season is always delivered, a later one never.
		expect(isDelivered("cupDraw", 1, 60, at(1))).toBe(true);
		expect(isDelivered("cupDraw", 3, 2, at(60))).toBe(false);
	});

	it("delivers other kinds from their own position, never from the reveal position", () => {
		expect(isDelivered("coachWindow", 2, 32, at(31, 32))).toBe(false);
		expect(isDelivered("coachWindow", 2, 32, at(32))).toBe(true);
		expect(isDelivered("seasonEnd", 1, 66, at(1))).toBe(true);
	});
});
