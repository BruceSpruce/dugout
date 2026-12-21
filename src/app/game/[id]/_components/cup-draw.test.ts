import { describe, expect, it } from "vitest";
import { BALL_MS, cupDrawSeenKey, revealedBalls } from "./cup-draw";

describe("revealedBalls", () => {
	it("starts with no ball", () => {
		expect(revealedBalls(0, 8)).toBe(0);
		expect(revealedBalls(-5, 8)).toBe(0);
	});

	it("reveals a ball per interval, home then away", () => {
		expect(revealedBalls(BALL_MS - 1, 8)).toBe(0);
		expect(revealedBalls(BALL_MS, 8)).toBe(1);
		expect(revealedBalls(BALL_MS * 3 + 10, 8)).toBe(3);
	});

	it("shows everything after the end and never more than 2 per pair", () => {
		expect(revealedBalls(BALL_MS * 16, 8)).toBe(16);
		expect(revealedBalls(10_000_000, 8)).toBe(16);
		expect(revealedBalls(Number.POSITIVE_INFINITY, 8)).toBe(16);
		expect(revealedBalls(1000, 0)).toBe(0);
	});

	it("takes a custom interval", () => {
		expect(revealedBalls(1000, 4, 250)).toBe(4);
	});
});

describe("cupDrawSeenKey", () => {
	it("is scoped by game, season, cup and round", () => {
		expect(cupDrawSeenKey(3, 2, 48, 5)).toBe("dugout:cupDraw:3:2:48:5");
		expect(cupDrawSeenKey(3, 2, 45, 5)).toBe("dugout:cupDraw:3:2:45:5");
	});
});
