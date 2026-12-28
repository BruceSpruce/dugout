import { describe, expect, it } from "vitest";

import { PAID_TRAINING } from "~/engine/paid-training";
import { CALENDAR } from "~/engine/world-calendar";
import {
	isCurrentSession,
	kindFacts,
	playersOfArea,
	shownBalance,
	validPlayer,
} from "./paid-training-view";

const player = (playerId: number) => ({
	playerId,
	name: `P${playerId}`,
	nationality: null,
	position: "Midfielder" as const,
	overall: 60,
});
const view = {
	players: [player(1), player(2), player(3)],
	areas: {
		attack: [1, 3],
		creativity: [1, 2, 3],
		defense: [2],
		physical: [1, 2, 3],
		goalkeeping: [],
	},
};

describe("paid training view", () => {
	it("takes chances and gains from PAID_TRAINING", () => {
		expect(kindFacts("team")).toEqual({
			chance: PAID_TRAINING.teamChance,
			gain: PAID_TRAINING.teamGain,
		});
		expect(kindFacts("individual").chance).toBe(PAID_TRAINING.individualChance);
	});

	it("lists the trainable players of an area in squad order", () => {
		expect(playersOfArea(view, "attack").map((p) => p.playerId)).toEqual([
			1, 3,
		]);
		expect(playersOfArea(view, "goalkeeping")).toEqual([]);
	});

	it("keeps the player when the area still trains him, else resets", () => {
		expect(validPlayer(view, "attack", 3)).toBe(3);
		expect(validPlayer(view, "defense", 3)).toBeNull();
		expect(validPlayer(view, "attack", null)).toBeNull();
	});

	it("rounds the balance down so that a shown price is affordable", () => {
		expect(shownBalance(0.025)).toBe(0.025);
		expect(shownBalance(0.0249)).toBe(0.024);
		expect(shownBalance(24.9996)).toBe(24.999);
	});

	it("tells the session of this league step from an earlier one", () => {
		const session = (seasonNo: number, leagueStep: number) =>
			({ seasonNo, leagueStep }) as never;
		const step = CALENDAR.upcomingLeagueStep(1);
		const base = { seasonNo: 2, round: 1 };
		expect(isCurrentSession({ ...base, session: session(2, step) })).toBe(true);
		expect(isCurrentSession({ ...base, session: session(2, step - 1) })).toBe(
			false,
		);
		expect(isCurrentSession({ ...base, session: session(1, step) })).toBe(
			false,
		);
		expect(isCurrentSession({ ...base, session: null })).toBe(false);
	});
});
