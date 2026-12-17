import { describe, expect, it } from "vitest";

import { CUP_LEAGUE_API_ID } from "~/server/game/cup";
import en from "../../messages/en.json";
import pl from "../../messages/pl.json";
import { CUP_LEAGUE_KEY, leagueKeyOf } from "./labels";

describe("CUP_LEAGUE_KEY", () => {
	it("is the League Cup's api id and has a name in both languages", () => {
		expect(CUP_LEAGUE_KEY).toBe(String(CUP_LEAGUE_API_ID));
		expect(pl.career.league[CUP_LEAGUE_KEY]).toBeTruthy();
		expect(en.career.league[CUP_LEAGUE_KEY]).toBeTruthy();
	});

	it("is not a league of the career world", () => {
		expect(leagueKeyOf(CUP_LEAGUE_API_ID)).toBeNull();
	});
});
