import { describe, expect, it } from "vitest";

import { CALENDAR, COPA_DEL_REY_ID, FA_CUP_ID } from "~/engine/world-calendar";
import { messagePlace } from "./message-place";

const window = {
	kind: "coachWindow",
	params: { window: "winter", sacked: 1, hired: 1 },
} as const;

describe("messagePlace", () => {
	it("a cup draw belongs to its own cup, also at a position two cups share", () => {
		const position = CALENDAR.positionOfCupRound(FA_CUP_ID, 1);
		expect(CALENDAR.cupsAt(position)).toHaveLength(2);
		for (const { cup, round } of [
			{ cup: FA_CUP_ID, round: 1 },
			{ cup: COPA_DEL_REY_ID, round: 2 },
		] as const) {
			const params = { cup, round, userIn: false, opponentClubId: null };
			expect(messagePlace({ kind: "cupDraw", params, position })).toEqual({
				kind: "cup",
				cup,
				round,
			});
		}
	});

	it("other messages: the league step, else only the season", () => {
		const at = (position: number) => messagePlace({ ...window, position });
		expect(at(1)).toEqual({ kind: "league", step: 1 });
		expect(at(CALENDAR.SEASON_END_POSITION)).toEqual({ kind: "seasonEnd" });
		// A cup position, and the last league step of England, a play-off in Spain.
		for (const position of [
			CALENDAR.positionOfCupRound(FA_CUP_ID, 1),
			CALENDAR.positionOfLeagueStep(46),
		]) {
			expect(at(position)).toEqual({ kind: "season" });
		}
	});
});
