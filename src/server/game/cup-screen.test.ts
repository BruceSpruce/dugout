import { describe, expect, it } from "vitest";

import {
	CALENDAR,
	CUP_SLOTS,
	calendarOf,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
} from "~/engine/world-calendar";
import type { CupFinal, CupMatchRow } from "./cup";
import { buildCupScreen, cupTabs, nearestCup } from "./cup-screen";

const row = (
	fixtureId: number,
	round: number,
	home: number,
	away: number,
	result: CupMatchRow["result"] = null,
): CupMatchRow => ({
	cup: LEAGUE_CUP_ID,
	fixtureId,
	round,
	kickoffAt: new Date("2025-01-01T15:00:00Z"),
	homeClubId: home,
	awayClubId: away,
	homeName: `C${home}`,
	awayName: `C${away}`,
	homeLeagueApiId: null,
	awayLeagueApiId: null,
	result,
});
const played = (homeGoals: number, awayGoals: number) => ({
	homeGoals,
	awayGoals,
	extraTime: false,
});

describe("buildCupScreen", () => {
	const matches = [
		row(2, 1, 3, 4, played(0, 1)),
		row(1, 1, 1, 2, played(2, 0)),
		row(3, 2, 1, 4, played(1, 1)),
	];
	const step = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1);

	it("shows only revealed rounds, ordered, and the user's matches", () => {
		const s = buildCupScreen({
			cup: LEAGUE_CUP_ID,
			seasonNo: 1,
			clubId: 1,
			revealPosition: step,
			matches,
			goals: [],
			finals: [],
		});
		expect(s.userClubId).toBe(1);
		expect(s.rounds.map((r) => r.round)).toEqual([1]);
		expect(s.rounds[0]?.matches.map((m) => m.fixtureId)).toEqual([1, 2]);
		expect(s.ownMatches.map((m) => m.fixtureId)).toEqual([1]);
		expect(s.ownMatches[0]?.round).toBe(1);
	});

	it("reveals a round at its draw position, not one position before (cup-draw-earlier)", () => {
		const d2 = CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2);
		const at = (revealPosition: number) =>
			buildCupScreen({
				cup: LEAGUE_CUP_ID,
				seasonNo: 1,
				clubId: 1,
				revealPosition,
				matches,
				goals: [],
				finals: [],
			}).rounds.map((r) => r.round);
		expect(at(d2 - 1)).toEqual([1]);
		expect(at(d2)).toEqual([1, 2]);
	});

	it("counts scorers of revealed fixtures with the scorer's club and shared ranks", () => {
		const s = buildCupScreen({
			cup: LEAGUE_CUP_ID,
			seasonNo: 1,
			clubId: 1,
			revealPosition: step,
			matches,
			goals: [
				{
					fixtureId: 1,
					minute: 5,
					side: "home",
					playerId: 10,
					playerName: "A",
				},
				{
					fixtureId: 1,
					minute: 9,
					side: "home",
					playerId: 11,
					playerName: "B",
				},
				{
					fixtureId: 2,
					minute: 9,
					side: "away",
					playerId: 12,
					playerName: "C",
				},
				{ fixtureId: 2, minute: 19, side: "away", playerId: null },
				{
					fixtureId: 3,
					minute: 3,
					side: "home",
					playerId: 10,
					playerName: "A",
				},
			],
			finals: [],
		});
		expect(s.scorers.map((x) => [x.playerId, x.goals, x.rank])).toEqual([
			[10, 1, 1],
			[11, 1, 1],
			[12, 1, 1],
		]);
		expect(s.scorers.find((x) => x.playerId === 12)?.clubName).toBe("C4");
	});

	it("lists winners of played finals, newest first, skipping an unplayed one", () => {
		const final = (seasonNo: number, result: CupFinal["result"]): CupFinal => ({
			cup: LEAGUE_CUP_ID,
			seasonNo,
			fixtureId: seasonNo,
			home: { clubId: 1, name: "C1" },
			away: { clubId: 2, name: "C2" },
			homeLeagueApiId: null,
			awayLeagueApiId: null,
			result,
		});
		const s = buildCupScreen({
			cup: LEAGUE_CUP_ID,
			seasonNo: 3,
			clubId: 1,
			revealPosition: 1,
			matches: [],
			goals: [],
			finals: [
				final(1, {
					homeGoals: 1,
					awayGoals: 1,
					extraTime: true,
					homePens: 3,
					awayPens: 4,
				}),
				final(2, {
					homeGoals: 2,
					awayGoals: 0,
					extraTime: false,
					homePens: null,
					awayPens: null,
				}),
				final(3, null),
			],
		});
		expect(s.winners.map((w) => [w.seasonNo, w.clubId])).toEqual([
			[2, 1],
			[1, 2],
		]);
		expect(s.winners[1]?.final.penalties).toEqual({ home: 3, away: 4 });
	});

	it("shows one cup: matches and finals of the other cup are left out", () => {
		const fa = { ...row(9, 1, 1, 5, played(3, 0)), cup: FA_CUP_ID } as const;
		const s = buildCupScreen({
			cup: LEAGUE_CUP_ID,
			seasonNo: 1,
			clubId: 1,
			revealPosition: step,
			matches: [...matches, fa],
			goals: [],
			finals: [
				{
					cup: FA_CUP_ID,
					seasonNo: 1,
					fixtureId: 9,
					home: { clubId: 1, name: "C1" },
					away: { clubId: 5, name: "C5" },
					homeLeagueApiId: null,
					awayLeagueApiId: null,
					result: {
						homeGoals: 3,
						awayGoals: 0,
						extraTime: false,
						homePens: null,
						awayPens: null,
					},
				},
			],
		});
		expect(s.cup).toBe(LEAGUE_CUP_ID);
		expect(s.rounds[0]?.matches.map((m) => m.fixtureId)).toEqual([1, 2]);
		expect(s.ownMatches.map((m) => m.fixtureId)).toEqual([1]);
		expect(s.winners).toEqual([]);
	});
});

describe("cupTabs / nearestCup (fa-cup p2)", () => {
	it("the active calendar has both cups (fa-cup p3)", () => {
		expect(cupTabs()).toEqual([
			{ cup: LEAGUE_CUP_ID, available: true },
			{ cup: FA_CUP_ID, available: true },
		]);
		expect(nearestCup(1)).toBe(LEAGUE_CUP_ID);
		expect(nearestCup(CALENDAR.positionOfCupRound(FA_CUP_ID, 1))).toBe(
			FA_CUP_ID,
		);
		expect(nearestCup(CALENDAR.SEASON_END_POSITION)).toBe(FA_CUP_ID);
	});

	it("with both cups: the cup of the nearest cup position, after the last one the last cup", () => {
		const full = calendarOf(CUP_SLOTS);
		expect(cupTabs(full).every((t) => t.available)).toBe(true);
		const fa1 = full.positionOfCupRound(FA_CUP_ID, 1);
		const lc4 = full.positionOfCupRound(LEAGUE_CUP_ID, 4);
		expect(nearestCup(fa1, full)).toBe(FA_CUP_ID);
		expect(nearestCup(fa1 + 1, full)).toBe(LEAGUE_CUP_ID);
		expect(nearestCup(lc4, full)).toBe(LEAGUE_CUP_ID);
		// The FA final is the last cup position of the season.
		expect(nearestCup(full.SEASON_END_POSITION, full)).toBe(FA_CUP_ID);
	});
});
