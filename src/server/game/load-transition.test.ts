import { describe, expect, it } from "vitest";

import { careerLeagueOf } from "~/engine/career-leagues";
import { seniorClubKeyOf } from "~/import/world/spain-clubs";
import { CareerSeason, type Score } from "~/test-kit/career-season";
import { evaluationsOf } from "./coach-goals";
import {
	spanishFinalCompetitions,
	spanishSemiCompetitions,
} from "./load-transition";
import {
	seasonOverview,
	seasonTransition,
	summaryPlayoffs,
} from "./season-summary";
import {
	blamelessRelegations,
	playoffLadders,
	playoffResultsOf,
	playoffStageIn,
	playoffsDecided,
	promotionWinners,
	spanishOutcomesOf,
	transitionSeed,
	worldTransitionOf,
} from "./transition";

const GAME = 7;
const SEED = transitionSeed(GAME, 1);
const semisOf = (s: CareerSeason) =>
	spanishSemiCompetitions(GAME, 1, s.outcome());
const finalsOf = (s: CareerSeason) =>
	spanishFinalCompetitions(GAME, 1, s.outcome());
const level = (extra: Partial<Score> = {}): Score => ({
	homeGoals: 0,
	awayGoals: 0,
	extraTime: false,
	...extra,
});

/** A season of `countries` with its play-offs played to the end. */
function finished(
	countries = ["England", "Spain"],
	change?: (s: CareerSeason) => void,
) {
	const s = new CareerSeason(countries);
	change?.(s);
	if (countries.includes("England")) s.playEngland();
	if (countries.includes("Spain")) {
		s.play(semisOf(s));
		s.play(finalsOf(s));
	}
	return s;
}

describe("the leagues of the background", () => {
	it("keep their clubs; the other leagues and the play-offs are as without them", () => {
		const alone = finished();
		const wide = finished(["England", "Spain", "Italy", "Portugal"]);
		expect(semisOf(wide)).toEqual(semisOf(alone));
		const without = worldTransitionOf(alone.outcome(), SEED);
		const next = worldTransitionOf(wide.outcome(), SEED);
		const sorted = (id: number) =>
			[...(wide.tables[id] ?? [])].sort((a, b) => a - b);
		expect(next).toEqual({
			...without,
			tables: {
				...without.tables,
				135: wide.tables[135],
				94: wide.tables[94],
			},
			leagues: { ...without.leagues, 135: sorted(135), 94: sorted(94) },
		});
	});
});

describe("Spain's play-off competitions", () => {
	it("semi-finals and play-out in rounds 1 and 2, the finals in rounds 3 and 4", () => {
		const s = new CareerSeason();
		const semis = semisOf(s);
		const shape = (plans: typeof semis) =>
			plans.map((p) => [p.leagueApiId, p.squadSource, p.matches.length]);
		expect(shape(semis)).toEqual([
			[141, "game_playoff", 4],
			[435, "game_playoff", 4],
			[436, "game_playoff", 4],
			...[875, 876, 877, 878, 879].map((l) => [l, "game_playoff", 4]),
			[875, "game_playout", 4],
		]);
		for (const p of semis) {
			expect(p.stage).toBe("playoff");
			expect(p.tier).toBe(careerLeagueOf(p.leagueApiId).tier);
			const firsts = p.matches.filter((m) => m.round === 1);
			const seconds = p.matches.filter((m) => m.round === 2);
			expect(seconds.map((m) => [m.away, m.home])).toEqual(
				firsts.map((m) => [m.home, m.away]),
			);
			// A week and two weeks after the last league match.
			const days = p.matches.map((m) => m.kickoffAt.toISOString().slice(0, 10));
			expect([...new Set(days)]).toEqual(["2025-05-08", "2025-05-15"]);
		}
		s.play(semis);
		const finals = finalsOf(s);
		expect(shape(finals)).toEqual(
			[141, 435, 436, 875, 876, 877, 878, 879].map((l) => [
				l,
				"game_playoff",
				2,
			]),
		);
		expect(finals.flatMap((p) => p.matches.map((m) => m.round))).toEqual(
			finals.flatMap(() => [3, 4]),
		);
		expect(finals[0]?.matches[0]?.kickoffAt).toEqual(new Date("2025-05-22"));
	});

	it("the lower placed club of Segunda hosts the first leg and the seeding decides", () => {
		const s = new CareerSeason();
		const segunda = semisOf(s).find((p) => p.leagueApiId === 141);
		expect(segunda?.matches.slice(0, 2).map((m) => [m.home, m.away])).toEqual([
			[s.at(141, 6), s.at(141, 3)],
			[s.at(141, 5), s.at(141, 4)],
		]);
		expect(segunda?.matches.every((m) => m.sourceKey.endsWith(":seed"))).toBe(
			true,
		);
	});

	it("a repeated call gives the same keys, every key once, the play-out ones without :seed", () => {
		const s = new CareerSeason();
		const keys = () =>
			semisOf(s).flatMap((p) => p.matches.map((m) => m.sourceKey));
		expect(keys()).toEqual(keys());
		expect(new Set(keys()).size).toBe(36);
		const playout = semisOf(s).find((p) => p.squadSource === "game_playout");
		for (const m of playout?.matches ?? []) {
			expect(m.sourceKey).toMatch(/^game:7:1:875:pl:[12]:\d+$/);
		}
	});

	it("a career of England alone has none", () => {
		expect(semisOf(new CareerSeason(["England"]))).toEqual([]);
	});

	it("names a club without a source key", () => {
		const outcome = new CareerSeason().outcome();
		const victim = outcome.clubs.find((c) => c.sourceKey === "es:435:1");
		if (!victim) throw new Error("no club");
		victim.sourceKey = null;
		expect(() => spanishSemiCompetitions(GAME, 1, outcome)).toThrow(
			victim.name,
		);
	});
});

describe("the outcomes of Spain's ties", () => {
	it("a level tie after extra time goes to the home club of the second leg", () => {
		const s = new CareerSeason();
		s.play(semisOf(s), (m) =>
			m.leagueApiId === 141 ? level({ extraTime: m.round === 2 }) : undefined,
		);
		expect(
			spanishOutcomesOf(playoffResultsOf(s.playoffs)).semis.slice(0, 2),
		).toEqual([s.at(141, 3), s.at(141, 4)]);
	});

	it("the summary marks the ties decided by the higher place, not those with a shootout", () => {
		const s = new CareerSeason();
		s.play(semisOf(s), (m) =>
			m.leagueApiId === 141
				? level({ extraTime: m.round === 2 })
				: m.leagueApiId === 875
					? level(
							m.round === 2
								? { extraTime: true, penalties: { home: 4, away: 2 } }
								: {},
						)
					: undefined,
		);
		const marks = summaryPlayoffs(s.playoffs, s.outcome().clubs).map((l) => [
			l.leagueApiId,
			l.squadSource,
			l.semis.map((t) => t.byPosition),
		]);
		expect(marks.slice(0, 2)).toEqual([
			[141, "game_playoff", [true, true]],
			[435, "game_playoff", [false, false]],
		]);
		expect(marks.filter(([id]) => id === 875)).toEqual([
			[875, "game_playoff", [false, false]],
			[875, "game_playout", [false, false]],
		]);
	});

	it("the stage of a match comes from the country and kind of its competition", () => {
		expect(playoffStageIn(40, "game_playoff", 3)).toBe("final");
		expect(playoffStageIn(141, "game_playoff", 3)).toBe("final1");
		expect(playoffStageIn(875, "game_playoff", 1)).toBe("semi1");
		expect(playoffStageIn(875, "game_playout", 1)).toBe("playout1");
	});

	it("without extra time or a shootout a level tie is an error", () => {
		const s = new CareerSeason();
		s.play(semisOf(s), (m) => (m.leagueApiId === 141 ? level() : undefined));
		expect(() => spanishOutcomesOf(playoffResultsOf(s.playoffs))).toThrow(
			/shootout/,
		);
	});

	it("the play-out stays apart from the play-off of the same league", () => {
		const s = finished();
		const own = playoffLadders(s.playoffs).filter((l) => l.leagueApiId === 875);
		expect(own.map((l) => [l.squadSource, l.semis.length])).toEqual([
			["game_playoff", 2],
			["game_playout", 2],
		]);
		expect(own[0]?.finalTie?.legs).toHaveLength(2);
		expect(own[1]?.finalTie).toBeNull();
		expect(own.every((l) => l.final === null)).toBe(true);
		const { playout } = spanishOutcomesOf(playoffResultsOf(s.playoffs));
		expect(playout).toHaveLength(2);
		const winners = promotionWinners(playoffResultsOf(s.playoffs));
		// 3 English finals and Spain's 1 + 2 + 5.
		expect(winners.size).toBe(11);
		for (const club of playout) expect(winners.has(club)).toBe(false);
	});

	it("England keeps its single final in the ladder", () => {
		const [championship] = playoffLadders(finished(["England"]).playoffs);
		expect(championship?.final?.round).toBe(3);
		expect(championship?.finalTie).toBeNull();
	});
});

describe("worldTransitionOf", () => {
	it("moves 3, 4, 10 and 27 clubs each way in Spain, England as without Spain", () => {
		const both = worldTransitionOf(finished().outcome(), SEED);
		const alone = worldTransitionOf(finished(["England"]).outcome(), SEED);
		const isSpain = (m: { from: number }) =>
			careerLeagueOf(m.from).country === "Spain";
		expect(both.moves.filter((m) => !isSpain(m))).toEqual(alone.moves);
		const count = (tier: number, down: boolean) =>
			both.moves.filter(
				(m) =>
					isSpain(m) &&
					careerLeagueOf(m.from).tier === (down ? tier : tier + 1) &&
					careerLeagueOf(m.to).tier === (down ? tier + 1 : tier),
			).length;
		expect([1, 2, 3, 4].map((t) => [count(t, true), count(t, false)])).toEqual([
			[3, 3],
			[4, 4],
			[10, 10],
			[27, 27],
		]);
		expect(alone.blocked).toEqual([]);
		expect(alone.dragged).toEqual([]);
	});

	it("is undecided until the last leg of both countries", () => {
		const s = finished();
		const ids = Object.keys(s.tables).map(Number);
		const results = playoffResultsOf(s.playoffs);
		expect(playoffsDecided(results, ids)).toBe(true);
		expect(
			playoffsDecided(
				results.filter((r) => r.round < 4),
				ids,
			),
		).toBe(false);
		// A career from before Spain waits for England only.
		const england = finished(["England"]);
		expect(
			playoffsDecided(
				playoffResultsOf(england.playoffs),
				Object.keys(england.tables).map(Number),
			),
		).toBe(true);
	});
});

describe("a reserve team held back", () => {
	// The first reserve team whose senior team plays one tier above it wins its league.
	const world = new CareerSeason();
	const leagueOf = (key: string) => {
		const club = world.id(key);
		const found = Object.entries(world.tables).find(([, t]) =>
			t.includes(club),
		);
		return careerLeagueOf(Number(found?.[0]));
	};
	const RESERVE = world.outcome().clubs.flatMap(({ sourceKey }) => {
		const key = sourceKey ?? "";
		const senior = seniorClubKeyOf(key);
		if (!senior) return [];
		const { leagueApiId, tier } = leagueOf(key);
		return leagueOf(senior).tier === tier - 1
			? [{ key, senior, leagueApiId }]
			: [];
	})[0] as { key: string; senior: string; leagueApiId: number };

	it("does not go up, and its coach's move is the real one", () => {
		const s = finished(undefined, (w) => w.place(RESERVE.key, 1));
		const outcome = s.outcome();
		const clubId = s.id(RESERVE.key);
		const { moves, blocked } = worldTransitionOf(outcome, SEED);
		expect(blocked.map((b) => b.clubId)).toContain(clubId);
		const [evaluation] = evaluationsOf({
			outcome,
			moves,
			blameless: new Set(),
			rows: [
				{
					coachId: 5,
					clubId,
					leagueApiId: RESERVE.leagueApiId,
					goal: "survival",
					extraGoal: "upperHalf",
					outcome: null,
				},
			],
			points: new Map([[5, 1000]]),
		});
		expect(evaluation).toMatchObject({ finalPlace: 1, move: null });
	});

	it.each([
		{ place: 8, blameless: true },
		{ place: 18, blameless: false },
	])("sent down from place $place, its coach is blameless: $blameless", (c) => {
		const s = finished(undefined, (w) => {
			w.place(RESERVE.key, c.place);
			w.place(RESERVE.senior, 20);
		});
		const transition = worldTransitionOf(s.outcome(), SEED);
		const clubId = s.id(RESERVE.key);
		expect(transition.dragged.map((d) => d.clubId)).toContain(clubId);
		expect(blamelessRelegations(transition).has(clubId)).toBe(c.blameless);
	});

	it("the summary names it with its senior team and what it lost", () => {
		const s = finished(undefined, (w) => w.place(RESERVE.key, 1));
		const summary = seasonTransition(s.outcome(), SEED);
		const row = summary.blocked.find((b) => b.clubId === s.id(RESERVE.key));
		expect(row).toMatchObject({
			leagueApiId: RESERVE.leagueApiId,
			senior: { clubId: s.id(RESERVE.senior) },
			lost: "promotion",
		});
		const { leagues } = seasonOverview(summary, null, 39);
		const own = leagues.find((l) => l.leagueApiId === RESERVE.leagueApiId);
		expect(own?.blocked).toHaveLength(1);
		expect(own?.promoted.map((c) => c.clubId)).not.toContain(s.id(RESERVE.key));
		expect(Object.values(summary.nextLeagues).flat()).toHaveLength(402);
	});
});
