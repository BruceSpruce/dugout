import { describe, expect, it } from "vitest";

import { CAREER_COUNTRIES } from "~/engine/career-leagues";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	CUP_SLOTS,
	type CupId,
	calendarOf,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";
import type { CupFinal, CupMatchRow } from "./cup";
import {
	buildCupScreen,
	type CupScreenInput,
	chosenCup,
	cupCountries,
	cupTabs,
	nearestCup,
} from "./cup-screen";
import { drawKey } from "./inbox-model";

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

	it("a draw not seen yet: the round is marked and is not among the user's matches (screen-pack-3 p3)", () => {
		const at = (revealPosition: number, pendingDraws?: ReadonlySet<string>) =>
			buildCupScreen({
				cup: LEAGUE_CUP_ID,
				seasonNo: 1,
				clubId: 1,
				revealPosition,
				pendingDraws,
				matches,
				goals: [],
				finals: [],
			});
		const d2 = CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2);
		const pending = new Set([drawKey(LEAGUE_CUP_ID, 2)]);
		const hidden = at(d2, pending);
		expect(hidden.rounds.map((r) => [r.round, r.drawPending])).toEqual([
			[1, false],
			[2, true],
		]);
		// The draw window needs the pairs.
		expect(hidden.rounds[1]?.matches).toHaveLength(1);
		expect(hidden.ownMatches.map((m) => m.round)).toEqual([1]);
		// The reveal position comes first.
		expect(at(d2 - 1, pending).rounds.map((r) => r.round)).toEqual([1]);
		for (const seen of [at(d2), at(d2, new Set([drawKey(FA_CUP_ID, 2)]))]) {
			expect(seen.rounds.every((r) => !r.drawPending)).toBe(true);
			expect(seen.ownMatches.map((m) => m.round)).toEqual([1, 2]);
		}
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

describe("buildCupScreen: a tie of two legs (copa-del-rey p2)", () => {
	it("the second leg carries the goals of the first one, a season without the cup is empty", () => {
		const copa = (over: Partial<CupMatchRow>): CupMatchRow => ({
			...row(1, 7, 1, 2, played(2, 1)),
			cup: COPA_DEL_REY_ID,
			...over,
		});
		const input = {
			cup: COPA_DEL_REY_ID,
			seasonNo: 1,
			clubId: 1,
			revealPosition: CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, 8),
			goals: [],
			finals: [],
		} satisfies Omit<CupScreenInput, "matches">;
		const s = buildCupScreen({
			...input,
			matches: [
				copa({}),
				copa({
					...row(2, 8, 2, 1),
					cup: COPA_DEL_REY_ID,
					firstLeg: { home: 1, away: 2 },
				}),
			],
		});
		expect(s.ownMatches.map((m) => [m.round, m.firstLeg])).toEqual([
			[7, undefined],
			[8, { home: 1, away: 2 }],
		]);
		expect(buildCupScreen({ ...input, matches: [] })).toMatchObject({
			rounds: [],
			ownMatches: [],
			scorers: [],
			winners: [],
		});
	});
});

const ENGLAND = "England";
const SPAIN = "Spain";
const BOTH = new Set([ENGLAND, SPAIN]);

describe("cupTabs / nearestCup (fa-cup p2)", () => {
	it("a career of England alone has the English cups (fa-cup p3)", () => {
		expect(cupTabs(ENGLAND, new Set([ENGLAND]))).toEqual([
			{ cup: COMMUNITY_SHIELD_ID, available: true },
			{ cup: LEAGUE_CUP_ID, available: true },
			{ cup: FA_CUP_ID, available: true },
		]);
		expect(nearestCup(1, ENGLAND)).toBe(LEAGUE_CUP_ID);
		expect(nearestCup(CALENDAR.positionOfCupRound(FA_CUP_ID, 1), ENGLAND)).toBe(
			FA_CUP_ID,
		);
		expect(nearestCup(CALENDAR.SEASON_END_POSITION, ENGLAND)).toBe(FA_CUP_ID);
	});

	it("with both cups: the cup of the nearest cup position, after the last one the last cup", () => {
		const full = calendarOf(CUP_SLOTS);
		expect(cupTabs(ENGLAND, BOTH, full).every((t) => t.available)).toBe(true);
		const fa1 = full.positionOfCupRound(FA_CUP_ID, 1);
		const lc4 = full.positionOfCupRound(LEAGUE_CUP_ID, 4);
		expect(nearestCup(fa1, ENGLAND, full)).toBe(FA_CUP_ID);
		expect(nearestCup(fa1 + 1, ENGLAND, full)).toBe(LEAGUE_CUP_ID);
		expect(nearestCup(lc4, ENGLAND, full)).toBe(LEAGUE_CUP_ID);
		// The FA final is the last cup position of the season.
		expect(nearestCup(full.SEASON_END_POSITION, ENGLAND, full)).toBe(FA_CUP_ID);
	});

	it("a career with Spain: a tab per cup, those of the user's country first (copa-del-rey p2)", () => {
		expect(cupTabs(ENGLAND, BOTH).map((t) => t.cup)).toEqual([
			COMMUNITY_SHIELD_ID,
			LEAGUE_CUP_ID,
			FA_CUP_ID,
			COPA_DEL_REY_ID,
			SUPERCOPA_ID,
		]);
		expect(cupTabs(SPAIN, BOTH).map((t) => t.cup)).toEqual([
			COPA_DEL_REY_ID,
			SUPERCOPA_ID,
			COMMUNITY_SHIELD_ID,
			LEAGUE_CUP_ID,
			FA_CUP_ID,
		]);
	});

	it("the background countries have no cups, so the screen names only England and Spain", () => {
		const world = new Set<string>(CAREER_COUNTRIES);
		expect(world.size).toBe(7);
		expect(cupTabs(ENGLAND, world)).toEqual(cupTabs(ENGLAND, BOTH));
		const all = new Set(cupTabs(ENGLAND, world).map((t) => t.cup));
		const groups = (country: typeof ENGLAND | typeof SPAIN) =>
			cupCountries(cupTabs(country, world), 1, country, all).map(
				(g) => g.country,
			);
		expect(groups(ENGLAND)).toEqual([ENGLAND, SPAIN]);
		expect(groups(SPAIN)).toEqual([SPAIN, ENGLAND]);
	});

	it("without a choice a user gets a cup of his country at every position", () => {
		for (let p = 0; p <= CALENDAR.SEASON_END_POSITION; p++) {
			// The Supercopa from the Copa round before each of its two (15, 22) to its own (20, 27).
			const supercopa = (p > 15 && p <= 20) || (p > 22 && p <= 27);
			expect(nearestCup(p, SPAIN), `position ${p}`).toBe(
				supercopa ? SUPERCOPA_ID : COPA_DEL_REY_ID,
			);
			expect([
				LEAGUE_CUP_ID,
				FA_CUP_ID,
				...(p === 0 ? [COMMUNITY_SHIELD_ID] : []),
			]).toContain(nearestCup(p, ENGLAND));
		}
		expect(nearestCup(0, ENGLAND)).toBe(COMMUNITY_SHIELD_ID);
	});

	it("chosenCup: the wanted cup, else the nearest one when the career does not have it", () => {
		const both = cupTabs(SPAIN, BOTH);
		const none = new Set<CupId>();
		expect(chosenCup(FA_CUP_ID, both, 1, SPAIN, none)).toBe(FA_CUP_ID);
		expect(chosenCup(undefined, both, 1, SPAIN, none)).toBe(COPA_DEL_REY_ID);
		const england = cupTabs(ENGLAND, new Set([ENGLAND]));
		expect(chosenCup(COPA_DEL_REY_ID, england, 1, ENGLAND, none)).toBe(
			LEAGUE_CUP_ID,
		);
	});

	it("chosenCup: a user in Spain without its cups in the season stays with his country (screen-pack-2)", () => {
		const both = cupTabs(SPAIN, BOTH);
		const english = new Set<CupId>([LEAGUE_CUP_ID, FA_CUP_ID]);
		expect(chosenCup(undefined, both, 30, SPAIN, english)).toBe(
			COPA_DEL_REY_ID,
		);
	});

	it("chosenCup: never a cup the season missed, while its round 1 is ahead it counts (super-cups p2)", () => {
		const both = cupTabs(SPAIN, BOTH);
		const old = new Set<CupId>([LEAGUE_CUP_ID, FA_CUP_ID, COPA_DEL_REY_ID]);
		const full = new Set<CupId>([...old, COMMUNITY_SHIELD_ID, SUPERCOPA_ID]);
		const shown = (step: number, country: string, inSeason: Set<CupId>) =>
			chosenCup(undefined, both, step, country, inSeason);
		// Position 19 still gets the Supercopa with the write entering 20.
		expect(shown(19, SPAIN, old)).toBe(SUPERCOPA_ID);
		for (let p = 20; p <= CALENDAR.SEASON_END_POSITION; p++) {
			expect(shown(p, SPAIN, old), `position ${p}`).toBe(COPA_DEL_REY_ID);
		}
		expect(shown(20, SPAIN, full)).toBe(SUPERCOPA_ID);
		expect(shown(27, SPAIN, full)).toBe(SUPERCOPA_ID);
		expect(shown(0, ENGLAND, full)).toBe(COMMUNITY_SHIELD_ID);
		// Without a choice the missed cup is out, but its tab opens on request.
		expect(chosenCup(SUPERCOPA_ID, both, 30, SPAIN, old)).toBe(SUPERCOPA_ID);
	});
});

describe("cupCountries (screen-pack-2 p3)", () => {
	const english: CupId[] = [COMMUNITY_SHIELD_ID, LEAGUE_CUP_ID, FA_CUP_ID];
	const spanish: CupId[] = [COPA_DEL_REY_ID, SUPERCOPA_ID];
	const all = new Set<CupId>([...english, ...spanish]);
	const shown = (
		step: number,
		country: "England" | "Spain",
		inSeason: ReadonlySet<CupId> = all,
	) =>
		cupCountries(cupTabs(country, BOTH), step, country, inSeason).map((g) => ({
			...g,
			cups: g.cups.map((t) => t.cup),
		}));

	it("the user's country first, each country with the cup of its nearest round", () => {
		expect(shown(0, "England")).toEqual([
			{ country: ENGLAND, cup: COMMUNITY_SHIELD_ID, cups: english },
			{ country: SPAIN, cup: COPA_DEL_REY_ID, cups: spanish },
		]);
		const semi = CALENDAR.positionOfCupRound(SUPERCOPA_ID, 1);
		expect(shown(semi, "Spain")).toEqual([
			{ country: SPAIN, cup: SUPERCOPA_ID, cups: spanish },
			{ country: ENGLAND, cup: LEAGUE_CUP_ID, cups: english },
		]);
	});

	it("a career of England alone has one group", () => {
		const tabs = cupTabs(ENGLAND, new Set([ENGLAND]));
		expect(cupCountries(tabs, 1, "England", all)).toEqual([
			{ country: ENGLAND, cup: LEAGUE_CUP_ID, cups: tabs },
		]);
	});

	it("a country without its cups in the season opens its first cup", () => {
		const spain = shown(30, "England", new Set()).find(
			(g) => g.country === SPAIN,
		);
		expect(spain?.cup).toBe(COPA_DEL_REY_ID);
	});
});
