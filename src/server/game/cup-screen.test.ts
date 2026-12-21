import { describe, expect, it } from "vitest";

import { CALENDAR, LEAGUE_CUP_ID } from "~/engine/world-calendar";
import type { CupFinal, CupMatchRow } from "./cup";
import { buildCupScreen } from "./cup-screen";

const row = (
	fixtureId: number,
	round: number,
	home: number,
	away: number,
	result: CupMatchRow["result"] = null,
): CupMatchRow => ({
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
			seasonNo: 1,
			clubId: 1,
			currentStep: step,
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

	it("counts scorers of revealed fixtures with the scorer's club and shared ranks", () => {
		const s = buildCupScreen({
			seasonNo: 1,
			clubId: 1,
			currentStep: step,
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
			seasonNo,
			fixtureId: seasonNo,
			home: { clubId: 1, name: "C1" },
			away: { clubId: 2, name: "C2" },
			result,
		});
		const s = buildCupScreen({
			seasonNo: 3,
			clubId: 1,
			currentStep: 1,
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
});
