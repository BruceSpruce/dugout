import { describe, expect, it } from "vitest";
import type { CupId } from "~/engine/world-calendar";
import {
	BALL_MS,
	ballInterval,
	type DrawMatch,
	drawBalls,
	isDrawnRound,
	isSeededRound,
	pendingPairsKey,
	potContents,
	tierOfLeague,
} from "./cup-draw";

const pair = (
	home: number,
	homeLeague: number,
	away: number,
	awayLeague: number,
): DrawMatch => ({
	homeClubId: home,
	awayClubId: away,
	home: `C${home}`,
	away: `C${away}`,
	homeLeagueApiId: homeLeague,
	awayLeagueApiId: awayLeague,
});

describe("isSeededRound", () => {
	it("seeds League Cup rounds 1-2 only and never the FA Cup", () => {
		expect(isSeededRound(48, 1)).toBe(true);
		expect(isSeededRound(48, 2)).toBe(true);
		expect(isSeededRound(48, 3)).toBe(false);
		expect(isSeededRound(45, 1)).toBe(false);
	});
});

describe("isDrawnRound", () => {
	it("every round but the second leg of the Copa semi-final", () => {
		const notDrawn = [48, 45, 143].flatMap((cup) =>
			Array.from({ length: 9 }, (_, i) => i + 1)
				.filter((round) => !isDrawnRound(cup as CupId, round))
				.map((round) => [cup, round]),
		);
		expect(notDrawn).toEqual([[143, 8]]);
	});

	it("no round of the super cups (super-cups p1)", () => {
		expect(isDrawnRound(528, 1)).toBe(false);
		expect(isDrawnRound(556, 1)).toBe(false);
		expect(isDrawnRound(556, 2)).toBe(false);
	});

	it("pendingPairsKey: a super cup never waits for a draw (super-cups p2)", () => {
		expect(pendingPairsKey(48, 1)).toBe("upcomingDrawPending");
		expect(pendingPairsKey(143, 1)).toBe("upcomingDrawPending");
		expect(pendingPairsKey(556, 1)).toBe("upcomingPairsPending");
		expect(pendingPairsKey(528, 1)).toBe("upcomingPairsPending");
	});
});

describe("tierOfLeague", () => {
	it("maps the career leagues and the pool", () => {
		expect(tierOfLeague(39)).toBe(1);
		expect(tierOfLeague(42)).toBe(4);
		expect(tierOfLeague(900002)).toBe(5);
		expect(tierOfLeague(null)).toBe(9);
	});
});

describe("drawBalls", () => {
	it("goes home then away, pair by pair", () => {
		const balls = drawBalls([pair(1, 39, 2, 40), pair(3, 41, 4, 42)], false);
		expect(balls.map((b) => b.clubId)).toEqual([1, 2, 3, 4]);
		expect(balls.every((b) => b.pot === 0)).toBe(true);
	});

	it("puts the higher league of a seeded pair into the seeded pot", () => {
		const balls = drawBalls(
			[pair(1, 42, 2, 40), pair(3, 39, 4, 41), pair(5, 41, 6, 41)],
			true,
		);
		expect(balls.map((b) => [b.clubId, b.pot])).toEqual([
			[1, 1],
			[2, 0],
			[3, 0],
			[4, 1],
			[5, 0],
			[6, 1],
		]);
	});
});

describe("potContents", () => {
	const balls = drawBalls(
		[pair(1, 42, 2, 40), pair(3, 39, 4, 41), pair(5, 41, 6, 41)],
		true,
	);

	it("holds every club of its pot before the draw, by tier", () => {
		expect(potContents(balls, 0, 0).map((b) => b.clubId)).toEqual([3, 2, 5]);
		expect(potContents(balls, 0, 1).map((b) => b.clubId)).toEqual([4, 6, 1]);
	});

	it("loses every drawn club", () => {
		expect(potContents(balls, 3, 0).map((b) => b.clubId)).toEqual([5]);
		expect(potContents(balls, 3, 1).map((b) => b.clubId)).toEqual([4, 6]);
		expect(potContents(balls, 6, 0)).toEqual([]);
	});
});

describe("ballInterval", () => {
	it("keeps a draw to the end within a few seconds", () => {
		expect(ballInterval(4)).toBe(BALL_MS);
		expect(ballInterval(100)).toBe(60);
		expect(ballInterval(160)).toBe(60);
		expect(ballInterval(0)).toBe(BALL_MS);
	});
});
