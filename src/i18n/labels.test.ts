import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES } from "~/engine/career-leagues";
import { CUP_RULES } from "~/engine/cups";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";
import en from "../../messages/en.json";
import pl from "../../messages/pl.json";
import {
	CUP_KEYS,
	cupFinalKey,
	cupKeyOf,
	cupKeyOfLeague,
	cupRoundKey,
	cupStageKey,
	LEAGUE_KEYS,
	leagueKeyOf,
	leagueShortKeyOf,
} from "./labels";

describe("cup keys", () => {
	it("are the cups' api ids and have a name in both languages", () => {
		expect(cupKeyOf(LEAGUE_CUP_ID)).toBe(String(LEAGUE_CUP_ID));
		expect(cupKeyOf(FA_CUP_ID)).toBe(String(FA_CUP_ID));
		expect(cupKeyOf(COPA_DEL_REY_ID)).toBe(String(COPA_DEL_REY_ID));
		expect(cupKeyOf(COMMUNITY_SHIELD_ID)).toBe("528");
		expect(cupKeyOf(SUPERCOPA_ID)).toBe("556");
		expect(CUP_KEYS.map(Number).sort()).toEqual([...CALENDAR.cups].sort());
		for (const key of CUP_KEYS) {
			expect(pl.career.league[key]).toBeTruthy();
			expect(en.career.league[key]).toBeTruthy();
		}
	});

	it("are not leagues of the career world", () => {
		expect(leagueKeyOf(LEAGUE_CUP_ID)).toBeNull();
		expect(leagueKeyOf(FA_CUP_ID)).toBeNull();
		expect(cupKeyOfLeague(39)).toBeNull();
		expect(cupKeyOfLeague("45")).toBe("45");
	});
});

describe("cupStageKey", () => {
	it("names either leg of a tie as the tie, every other round as cupRoundKey", () => {
		for (const cup of CALENDAR.cups) {
			for (let round = 1; round <= CUP_RULES[cup].rounds; round++) {
				expect(cupStageKey(cup, round)).toBe(
					CUP_RULES[cup].legOf(round) === null
						? cupRoundKey(cup, round)
						: "rounds.143.semi",
				);
			}
		}
		expect(cupStageKey(COPA_DEL_REY_ID, 7)).toBe("rounds.143.semi");
	});
});

describe("cupRoundKey", () => {
	it("names every round of every cup in both languages", () => {
		for (const cup of CALENDAR.cups) {
			for (let round = 1; round <= CUP_RULES[cup].rounds; round++) {
				const [, id, n] = cupRoundKey(cup, round).split(".");
				expect(n).toBe(String(round));
				const plRounds = pl.round.cup.rounds as Record<
					string,
					Record<string, string>
				>;
				const enRounds = en.round.cup.rounds as Record<
					string,
					Record<string, string>
				>;
				expect(plRounds[id ?? ""]?.[n ?? ""]).toBeTruthy();
				expect(enRounds[id ?? ""]?.[n ?? ""]).toBeTruthy();
			}
			expect(cupFinalKey(cup)).toBe(cupRoundKey(cup, CUP_RULES[cup].rounds));
		}
	});

	it("clamps rounds outside the cup", () => {
		expect(cupRoundKey(LEAGUE_CUP_ID, 0)).toBe("rounds.48.1");
		expect(cupRoundKey(LEAGUE_CUP_ID, 9)).toBe("rounds.48.7");
		expect(cupRoundKey(FA_CUP_ID, 9)).toBe("rounds.45.9");
	});
});

describe("league keys", () => {
	it("are the leagues of the career world", () => {
		expect([...LEAGUE_KEYS]).toEqual(
			CAREER_LEAGUES.map((l) => String(l.leagueApiId)),
		);
	});

	it("give every league its own full, short and tab name in both languages", () => {
		for (const messages of [pl, en]) {
			for (const names of [
				messages.career.league,
				messages.career.leagueShort,
				messages.round.leagueTab,
			] as Record<string, string>[]) {
				const of = CAREER_LEAGUES.map((l) => names[String(l.leagueApiId)]);
				expect(of.every(Boolean)).toBe(true);
				expect(new Set(of).size).toBe(CAREER_LEAGUES.length);
			}
		}
	});
});

describe("leagueShortKeyOf", () => {
	it("gives the pool groups a badge but not the cups", () => {
		expect(leagueShortKeyOf(900001)).toBe("900001");
		expect(leagueShortKeyOf(900002)).toBe("900002");
		expect(leagueShortKeyOf(45)).toBeNull();
		expect(pl.career.leagueShort["900001"]).toBeTruthy();
		expect(en.career.leagueShort["900002"]).toBeTruthy();
	});
});
