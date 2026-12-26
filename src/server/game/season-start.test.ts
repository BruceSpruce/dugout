import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES } from "~/engine/career-leagues";
import {
	CAREER_LEAGUE_SIZES,
	type CareerLeagueId,
} from "~/engine/season-transition";
import { newSeasonPlans } from "./season-start";

const ENGLAND = [39, 40, 41, 42, 900001, 900002];

/** Clubs of the given leagues; ids by the place of the league in the registry. */
const leaguesOf = (ids: number[]) =>
	Object.fromEntries(
		ids.map((id) => {
			const at = CAREER_LEAGUES.findIndex((l) => l.leagueApiId === id);
			const size = CAREER_LEAGUE_SIZES[id as CareerLeagueId];
			return [id, Array.from({ length: size }, (_, i) => 100 * at + i + 1)];
		}),
	);

describe("newSeasonPlans", () => {
	it("creates the leagues in the order of the registry with their tiers and full schedules", () => {
		const plans = newSeasonPlans(
			7,
			2,
			leaguesOf(CAREER_LEAGUES.map((l) => l.leagueApiId)),
		);
		// Integer keys alone would put La Liga (140) before the English pool (900001).
		expect(plans.map((p) => [p.leagueApiId, p.tier])).toEqual(
			CAREER_LEAGUES.map((l) => [l.leagueApiId, l.tier]),
		);
		for (const p of plans) {
			const n = CAREER_LEAGUE_SIZES[p.leagueApiId as CareerLeagueId];
			expect(p.matches).toHaveLength(n * (n - 1));
		}
	});

	it("gives a career of England alone the same plans as England has next to Spain", () => {
		const alone = newSeasonPlans(7, 2, leaguesOf(ENGLAND));
		const both = newSeasonPlans(
			7,
			2,
			leaguesOf(CAREER_LEAGUES.map((l) => l.leagueApiId)),
		);
		expect(alone.map((p) => p.leagueApiId)).toEqual(ENGLAND);
		expect(both.slice(0, ENGLAND.length)).toEqual(alone);
	});
});
