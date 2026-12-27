import { describe, expect, it } from "vitest";

import { SPANISH_GROUPS } from "../import/world/spain";
import {
	SPANISH_CLUBS,
	SPANISH_GROUP_CENTRES,
	seniorClubKeyOf,
	spanishClubLocation,
} from "../import/world/spain-clubs";
import { CAREER_LEAGUES, careerLeagueOf } from "./career-leagues";
import type { GeoPoint } from "./geo-groups";
import { shuffled } from "./league-cup";
import { createRng, type Rng } from "./rng";
import { CAREER_LEAGUE_SIZES, type CareerLeagueId } from "./season-transition";
import {
	SPANISH_RULES,
	type SpanishInput,
	type SpanishOutcomes,
	type SpanishTableRow,
	type SpanishTie,
	spanishFinals,
	spanishSemis,
	spanishTransition,
} from "./spanish-transition";

const LEAGUES = CAREER_LEAGUES.filter((l) => l.country === "Spain").map(
	(l) => l.leagueApiId as CareerLeagueId,
);
const tierOf = (leagueApiId: number) => careerLeagueOf(leagueApiId).tier;

// The clubs of a new career: source keys by league, club ids in this order from 1.
const topKeys = Object.keys(SPANISH_CLUBS).filter((k) => k.startsWith("of:"));
const START: Record<number, string[]> = {
	140: topKeys.slice(0, 20),
	141: topKeys.slice(20),
	...Object.fromEntries(
		SPANISH_GROUPS.map((g) => [
			g.leagueApiId,
			Array.from({ length: g.size }, (_, i) => `${g.key}:${i + 1}`),
		]),
	),
};
const KEYS = LEAGUES.flatMap((id) => START[id] ?? []);
const id = (key: string): number => {
	const i = KEYS.indexOf(key);
	if (i < 0) throw new Error(`no club ${key}`);
	return i + 1;
};
const seniors = new Map(
	KEYS.flatMap((key): [number, number][] => {
		const senior = seniorClubKeyOf(key);
		return senior === undefined ? [] : [[id(key), id(senior)]];
	}),
);
const locations = new Map(
	KEYS.map((key) => [id(key), spanishClubLocation(key) as GeoPoint]),
);

/** Clubs of a league with the senior and reserve teams in the middle, where nothing happens. */
function calmTable(league: number): number[] {
	const clubs = (START[league] ?? []).map(id);
	const tied = new Set([...seniors].flat());
	const free = clubs.filter((c) => !tied.has(c));
	const tail = SPANISH_RULES[tierOf(league)].relegated + (league > 800 ? 1 : 0);
	const end = free.length - tail;
	return [
		...free.slice(0, end),
		...clubs.filter((c) => tied.has(c)),
		...free.slice(end),
	];
}

/** Tables of a season: calm ones, then changed club by club. */
class World {
	readonly order: Record<number, number[]>;
	/** Points by club id where they are not 100 − 2 × place. */
	readonly points = new Map<number, number>();
	seed = 1;

	constructor() {
		this.order = Object.fromEntries(LEAGUES.map((l) => [l, calmTable(l)]));
	}

	leagueOf(club: number): number {
		const league = LEAGUES.find((l) => this.order[l]?.includes(club));
		if (league === undefined) throw new Error(`no league of ${club}`);
		return league;
	}

	/** Two clubs change their leagues and places. */
	swap(a: string, b: string): this {
		const [x, y] = [id(a), id(b)];
		for (const l of LEAGUES) {
			this.order[l] = (this.order[l] ?? []).map((c) =>
				c === x ? y : c === y ? x : c,
			);
		}
		return this;
	}

	/** Moves clubs to places of their own league; the others keep their order. */
	place(places: Record<string, number>): this {
		const wanted = Object.entries(places).map(([key, place]) => ({
			club: id(key),
			place,
		}));
		for (const l of LEAGUES) {
			const own = wanted
				.filter((w) => this.order[l]?.includes(w.club))
				.sort((a, b) => a.place - b.place);
			const rest = (this.order[l] ?? []).filter(
				(c) => !own.some((w) => w.club === c),
			);
			for (const w of own) rest.splice(w.place - 1, 0, w.club);
			this.order[l] = rest;
		}
		return this;
	}

	at(league: number, place: number): number {
		return this.order[league]?.[place - 1] as number;
	}

	input(): SpanishInput {
		return {
			tables: Object.fromEntries(
				LEAGUES.map((l) => [
					l,
					(this.order[l] ?? []).map(
						(clubId, i): SpanishTableRow => ({
							clubId,
							points: this.points.get(clubId) ?? 98 - 2 * i,
							goalDiff: 0,
							goalsFor: 40,
						}),
					),
				]),
			),
			seniors,
			locations,
			centres: SPANISH_GROUP_CENTRES,
			seed: this.seed,
		};
	}
}

/** Plays every tie: a club of `strong` wins (the first named one), else the first leg's away club. */
function play(input: SpanishInput, strong: number[] = []) {
	const winner = ({ home, away }: SpanishTie) =>
		strong.find((c) => c === home || c === away) ?? away;
	const semis = spanishSemis(input);
	const semiWinners = semis.filter((t) => t.kind === "semi").map(winner);
	const finals = spanishFinals(input, semiWinners);
	const outcomes: SpanishOutcomes = {
		semis: semiWinners,
		finals: finals.map(winner),
		playout: semis.filter((t) => t.kind === "playout").map(winner),
	};
	return {
		semis,
		finals,
		outcomes,
		result: spanishTransition(input, outcomes),
	};
}

type Played = ReturnType<typeof play>;
const move = ({ result }: Played, club: number) =>
	result.moves.find((m) => m.clubId === club);
const nextTier = ({ result }: Played, club: number) => {
	const league = LEAGUES.find((l) => result.leagues[l]?.includes(club));
	return league === undefined ? undefined : tierOf(league);
};
const tiesOf = (ties: SpanishTie[], tier: number, kind = "semi") =>
	ties.filter((t) => t.kind === kind && tierOf(t.hostLeagueId) === tier);
const players = (ties: SpanishTie[]) => ties.flatMap((t) => [t.home, t.away]);

describe("SPANISH_RULES", () => {
	it("have the league sizes of the career and balance every boundary", () => {
		for (const l of LEAGUES)
			expect(SPANISH_RULES[tierOf(l)].size).toBe(CAREER_LEAGUE_SIZES[l]);
		const groups = (tier: number) =>
			LEAGUES.filter((l) => tierOf(l) === tier).length;
		const down = ([1, 2, 3, 4] as const).map(
			(t) =>
				SPANISH_RULES[t].relegated * groups(t) +
				(SPANISH_RULES[t].playout ? 2 : 0),
		);
		const up = ([2, 3, 4, 5] as const).map((t) => {
			const r = SPANISH_RULES[t];
			return r.promoted * groups(t) + r.playoffPromoted + r.bestNext;
		});
		expect(down).toEqual([3, 4, 10, 27]);
		expect(up).toEqual(down);
	});
});

describe("a season without a reserve team in the way", () => {
	const world = new World();
	const played = play(world.input());

	it("pairs Segunda 3-6 and 4-5, the lower placed club at home first", () => {
		const at = (p: number) => world.at(141, p);
		expect(tiesOf(played.semis, 2)).toEqual([
			{
				kind: "semi",
				hostLeagueId: 141,
				home: at(6),
				away: at(3),
				tieBreak: "seed",
			},
			{
				kind: "semi",
				hostLeagueId: 141,
				home: at(5),
				away: at(4),
				tieBreak: "seed",
			},
		]);
		expect(tiesOf(played.finals, 2, "final")).toEqual([
			{
				kind: "final",
				hostLeagueId: 141,
				home: at(4),
				away: at(3),
				tieBreak: "seed",
			},
		]);
	});

	it("crosses the groups of tier 3 in two paths", () => {
		const a = (p: number) => world.at(435, p);
		const b = (p: number) => world.at(436, p);
		const pairs = (ties: SpanishTie[]) =>
			tiesOf(ties, 3, ties[0]?.kind).map((t) => [
				t.hostLeagueId,
				t.home,
				t.away,
				t.tieBreak,
			]);
		expect(pairs(played.semis)).toEqual([
			[435, b(5), a(2), "seed"],
			[435, a(4), b(3), "seed"],
			[436, a(5), b(2), "seed"],
			[436, b(4), a(3), "seed"],
		]);
		expect(pairs(played.finals)).toEqual([
			[435, b(3), a(2), "seed"],
			[436, a(3), b(2), "seed"],
		]);
	});

	it("draws tier 4 ties of 2nd-5th and 3rd-4th clubs, two and a final per league", () => {
		const place = (club: number) =>
			(world.order[world.leagueOf(club)]?.indexOf(club) ?? -1) + 1;
		const semis = tiesOf(played.semis, 4);
		expect(
			semis.map((t) => [t.hostLeagueId, place(t.home), place(t.away)]),
		).toEqual(
			[875, 876, 877, 878, 879].flatMap((l) => [
				[l, 5, 2],
				[l, 4, 3],
			]),
		);
		expect(semis.every((t) => t.tieBreak === "seed")).toBe(true);
		const finals = tiesOf(played.finals, 4, "final");
		expect(finals.map((t) => t.hostLeagueId)).toEqual([
			875, 876, 877, 878, 879,
		]);
		// The favourites went through: five 2nd against five 3rd places.
		for (const t of finals)
			expect([place(t.home), place(t.away)]).toEqual([3, 2]);
		for (const t of [...semis, ...finals])
			expect(world.leagueOf(t.home)).not.toBe(world.leagueOf(t.away));
	});

	it("moves the clubs in the places of the rules", () => {
		const places = (l: number, kind: string) =>
			played.result.moves
				.filter((m) => m.from === l && m.kind === kind)
				.map((m) => (world.order[l]?.indexOf(m.clubId) ?? -1) + 1);
		expect(places(140, "relegated")).toEqual([18, 19, 20]);
		expect(places(141, "promoted")).toEqual([1, 2]);
		expect(places(141, "playoff")).toEqual([3]);
		expect(places(141, "relegated")).toEqual([19, 20, 21, 22]);
		for (const l of [435, 436]) {
			expect(places(l, "promoted")).toEqual([1]);
			expect(places(l, "playoff")).toEqual([2]);
			expect(places(l, "relegated")).toEqual([16, 17, 18, 19, 20]);
		}
		for (const l of [900011, 900012, 900013, 900014, 900015])
			expect(places(l, "promoted").slice(0, 5)).toEqual([1, 2, 3, 4, 5]);
		expect(played.result.blocked).toEqual([]);
		expect(played.result.dragged).toEqual([]);
	});

	it("orders the moves by league, then by place", () => {
		const { moves } = played.result;
		const key = (m: (typeof moves)[number]) =>
			LEAGUES.indexOf(m.from) * 100 +
			(world.order[m.from]?.indexOf(m.clubId) ?? 0);
		expect(moves.map(key)).toEqual(moves.map(key).sort((a, b) => a - b));
	});
});

describe("ties between equal places", () => {
	it("go to penalties in a tier 4 final, the worse record at home first", () => {
		const world = new World();
		// All ten outsiders win: five 5th and five 4th places; then upset one more to mix them.
		const semis = tiesOf(spanishSemis(world.input()), 4);
		const winners = semis.map((t, i) => (i < 2 ? t.away : t.home));
		const others = spanishSemis(world.input())
			.filter((t) => t.kind === "semi" && tierOf(t.hostLeagueId) < 4)
			.map((t) => t.away);
		// Records of the clubs differ within one place.
		KEYS.forEach((_, i) => {
			world.points.set(i + 1, 200 - (i % 97));
		});
		const finals = tiesOf(
			spanishFinals(world.input(), [...winners, ...others]),
			4,
			"final",
		);
		const place = (club: number) =>
			(world.order[world.leagueOf(club)]?.indexOf(club) ?? -1) + 1;
		const points = (club: number) => world.points.get(club) as number;
		let level = 0;
		for (const t of finals) {
			const equal = place(t.home) === place(t.away);
			expect(t.tieBreak).toBe(equal ? "penalties" : "seed");
			if (!equal) expect(place(t.home)).toBeGreaterThan(place(t.away));
			else {
				level++;
				expect(points(t.home)).toBeLessThan(points(t.away));
			}
		}
		expect(level).toBeGreaterThan(0);
	});
});

describe("the play-out of tier 4", () => {
	it("is for the four worst of the five 13th places; its losers go down", () => {
		const world = new World();
		const last = [875, 876, 877, 878, 879].map((l) => world.at(l, 13));
		const [best] = last.slice(2);
		world.points.set(best as number, 75);
		const played = play(world.input());
		const ties = played.semis.filter((t) => t.kind === "playout");
		expect(ties.map((t) => [t.hostLeagueId, t.tieBreak])).toEqual([
			[875, "penalties"],
			[875, "penalties"],
		]);
		expect(players(ties).sort()).toEqual(last.filter((c) => c !== best).sort());
		for (const t of ties) {
			expect(move(played, t.away)).toBeUndefined();
			expect(move(played, t.home)?.kind).toBe("relegated");
		}
		expect(
			played.result.moves.filter(
				(m) => tierOf(m.from) === 4 && tierOf(m.to) === 5,
			),
		).toHaveLength(27);
	});

	it("draws the pairs and the first host from the seed", () => {
		const draws = new Set<string>();
		const world = new World();
		for (world.seed = 1; world.seed <= 300; world.seed++) {
			const ties = spanishSemis(world.input()).filter(
				(t) => t.kind === "playout",
			);
			draws.add(
				ties
					.map((t) => `${t.home}-${t.away}`)
					.sort()
					.join(),
			);
		}
		// 3 ways to pair four clubs, 4 ways to choose the hosts.
		expect(draws.size).toBe(12);
	});
});

describe("the pool", () => {
	it("sends up places 1-5 and the two best sixth places", () => {
		const world = new World();
		world.points.set(world.at(900012, 6), 89);
		world.points.set(world.at(900015, 6), 89);
		const played = play(world.input());
		const sixths = [900011, 900012, 900013, 900014, 900015].map(
			(l) => move(played, world.at(l, 6))?.kind,
		);
		expect(sixths).toEqual([
			undefined,
			"promoted",
			undefined,
			undefined,
			"promoted",
		]);
	});

	it("lets a reserve team stay beside its senior team but not go up with it there", () => {
		// Real Sociedad B in tier 4 goes down to the pool, where Real Sociedad C is champion.
		const world = new World()
			.swap("es:435:14", "es:876:1")
			.swap("es:876:4", "pool:ES-B:1")
			.place({ "es:435:14": 18, "es:876:4": 1 });
		const played = play(world.input());
		expect(nextTier(played, id("es:435:14"))).toBe(5);
		expect(nextTier(played, id("es:876:4"))).toBe(5);
		expect(played.result.dragged).toEqual([]);
		expect(played.result.blocked).toEqual([
			{
				clubId: id("es:876:4"),
				leagueApiId: 900012,
				seniorClubId: id("es:435:14"),
				lost: "promotion",
			},
		]);
		// Places 2-6 of its group go up directly instead.
		expect(
			[2, 3, 4, 5, 6].map((p) => move(played, world.at(900012, p))?.kind),
		).toEqual(Array(5).fill("promoted"));
	});

	it("lets a reserve team go up when its senior team leaves tier 4 upwards", () => {
		const world = new World()
			.swap("es:435:14", "es:876:1")
			.swap("es:876:4", "pool:ES-B:1")
			.place({ "es:435:14": 1, "es:876:4": 1 });
		const played = play(world.input());
		expect(nextTier(played, id("es:435:14"))).toBe(3);
		expect(nextTier(played, id("es:876:4"))).toBe(4);
	});
});

describe("a reserve team one tier below its senior team", () => {
	/** Osasuna plays in Segunda, Osasuna Promesas in group 1 of tier 3. */
	const osasunaInSegunda = () =>
		new World().swap("of:ca-osasuna", "of:burgos-cf");
	const SENIOR = id("of:ca-osasuna");
	const RESERVE = id("es:435:8");

	it("goes up as champion when its senior team stays two tiers higher", () => {
		const played = play(new World().place({ "es:435:8": 1 }).input());
		expect(move(played, RESERVE)?.kind).toBe("promoted");
	});

	it("does not go up as champion, nor play in the play-offs", () => {
		const world = osasunaInSegunda().place({
			"of:ca-osasuna": 10,
			"es:435:8": 1,
		});
		const played = play(world.input());
		expect(nextTier(played, RESERVE)).toBe(3);
		expect(move(played, world.at(435, 2))?.kind).toBe("promoted");
		expect(players(played.semis)).not.toContain(RESERVE);
		expect(played.result.blocked).toEqual([
			{
				clubId: RESERVE,
				leagueApiId: 435,
				seniorClubId: SENIOR,
				lost: "promotion",
			},
		]);
		// The places behind it move up: the third club counts as second.
		expect(tiesOf(played.semis, 3)[0]?.away).toBe(world.at(435, 3));
	});

	it("gives its play-off place to the next club", () => {
		const world = osasunaInSegunda().place({
			"of:ca-osasuna": 10,
			"es:435:8": 3,
		});
		const played = play(world.input());
		const clubs = players(tiesOf(played.semis, 3));
		expect(clubs.filter((c) => world.leagueOf(c) === 435).sort()).toEqual(
			[2, 4, 5, 6].map((p) => world.at(435, p)).sort(),
		);
		expect(played.result.blocked.map((b) => [b.clubId, b.lost])).toEqual([
			[RESERVE, "playoffPlace"],
		]);
	});

	it("is blocked too when its senior team comes down to the tier above", () => {
		const world = new World().place({ "of:ca-osasuna": 20, "es:435:8": 1 });
		const played = play(world.input());
		expect(nextTier(played, SENIOR)).toBe(2);
		expect(nextTier(played, RESERVE)).toBe(3);
	});

	it("goes up when its senior team is promoted directly", () => {
		const world = osasunaInSegunda().place({
			"of:ca-osasuna": 2,
			"es:435:8": 1,
		});
		const played = play(world.input());
		expect(nextTier(played, SENIOR)).toBe(1);
		expect(nextTier(played, RESERVE)).toBe(2);
	});

	it("loses a direct promotion while its senior team plays off, even if that one wins", () => {
		const world = osasunaInSegunda().place({
			"of:ca-osasuna": 3,
			"es:435:8": 1,
		});
		for (const strong of [[], [SENIOR]]) {
			const played = play(world.input(), strong);
			expect(nextTier(played, RESERVE)).toBe(3);
			expect(players(played.semis)).not.toContain(RESERVE);
			expect(move(played, world.at(435, 2))?.kind).toBe("promoted");
			expect(played.result.blocked.map((b) => b.lost)).toEqual(["promotion"]);
		}
	});

	it("plays off while its senior team does and goes up when both win", () => {
		const world = osasunaInSegunda().place({
			"of:ca-osasuna": 5,
			"es:435:8": 4,
		});
		const played = play(world.input(), [SENIOR, RESERVE]);
		expect(nextTier(played, SENIOR)).toBe(1);
		expect(move(played, RESERVE)?.kind).toBe("playoff");
		expect(played.result.blocked).toEqual([]);
	});

	it("leaves the promotion to the losing finalist when its senior team stays", () => {
		const world = osasunaInSegunda().place({
			"of:ca-osasuna": 5,
			"es:435:8": 4,
		});
		const played = play(world.input(), [RESERVE]);
		const final = played.finals.find((t) => players([t]).includes(RESERVE));
		const loser = players(final ? [final] : []).find((c) => c !== RESERVE);
		expect(nextTier(played, SENIOR)).toBe(2);
		expect(nextTier(played, RESERVE)).toBe(3);
		expect(move(played, loser as number)?.kind).toBe("playoff");
		expect(played.result.blocked).toEqual([
			{
				clubId: RESERVE,
				leagueApiId: 435,
				seniorClubId: SENIOR,
				lost: "playoffWin",
			},
		]);
	});

	it("leaves it to the best losing semi-finalist when neither finalist may go up", () => {
		// Path of group 1: 2nd and 4th of group 1 are reserve teams of clubs in the Segunda play-offs.
		const world = osasunaInSegunda()
			.swap("of:rc-celta-de-vigo", "of:albacete")
			.place({
				"of:ca-osasuna": 5,
				"of:rc-celta-de-vigo": 6,
				"es:435:8": 2,
				"es:435:19": 4,
			});
		const [fifth, third] = [world.at(436, 5), world.at(436, 3)];
		const strong = [RESERVE, id("es:435:19")];
		const played = play(world.input(), strong);
		expect(nextTier(played, RESERVE)).toBe(3);
		expect(nextTier(played, id("es:435:19"))).toBe(3);
		expect(move(played, third)?.kind).toBe("playoff");
		expect(move(played, fifth)).toBeUndefined();
		// The better record counts, not the place.
		world.points.set(fifth, 99);
		const again = play(world.input(), strong);
		expect(move(again, fifth)?.kind).toBe("playoff");
		expect(move(again, third)).toBeUndefined();
	});

	it("never reaches La Liga from Segunda", () => {
		const world = new World()
			.swap("es:436:16", "of:burgos-cf")
			.place({ "es:436:16": 1 });
		const played = play(world.input());
		expect(nextTier(played, id("es:436:16"))).toBe(2);
		expect(
			played.result.moves.filter((m) => m.to === 140).map((m) => m.clubId),
		).toEqual([2, 3, 4].map((p) => world.at(141, p)));
	});
});

describe("a senior team coming down to its reserve team", () => {
	it("sends the reserve team down in one of the relegation places of its group", () => {
		// Real Sociedad B goes down from tier 3; Real Sociedad C is champion of its group.
		const world = new World().place({ "es:435:14": 20, "es:876:4": 1 });
		const played = play(world.input());
		const [b, c] = [id("es:435:14"), id("es:876:4")];
		expect(nextTier(played, b)).toBe(4);
		expect(nextTier(played, c)).toBe(5);
		expect(move(played, c)?.kind).toBe("relegated");
		expect(played.result.dragged).toEqual([
			{ clubId: c, leagueApiId: 876, seniorClubId: b },
		]);
		// Champion is the second club; 14th stays (or plays out), 15th to 18th go down.
		expect(move(played, world.at(876, 2))?.kind).toBe("promoted");
		expect(players(played.semis)).not.toContain(c);
		expect(
			[15, 16, 17, 18].map((p) => move(played, world.at(876, p))?.kind),
		).toEqual(Array(4).fill("relegated"));
	});

	it("takes the reserve team out of the 13th places", () => {
		const world = new World().place({ "es:435:14": 20, "es:876:4": 13 });
		const played = play(world.input());
		const playout = players(played.semis.filter((t) => t.kind === "playout"));
		expect(nextTier(played, id("es:876:4"))).toBe(5);
		expect(playout).not.toContain(id("es:876:4"));
		// The club behind it is 13th without it, with the worst record of the five.
		expect(playout).toContain(world.at(876, 14));
	});

	it("goes through all three teams of Real Madrid", () => {
		const [first, castilla, c] = [
			"of:real-madrid-cf",
			"es:436:16",
			"es:879:16",
		];
		const world = new World()
			.swap("es:436:16", "of:burgos-cf")
			.swap("es:879:16", "es:436:3")
			.place({
				"of:real-madrid-cf": 19,
				"es:436:16": 3,
				"es:879:16": 1,
			});
		const played = play(world.input());
		expect(
			[first, castilla, c].map((k) => nextTier(played, id(k as string))),
		).toEqual([2, 3, 4]);
		expect(played.result.dragged.map((d) => d.clubId)).toEqual([
			id("es:436:16"),
			id("es:879:16"),
		]);
	});

	it("handles more dragged reserve teams in a group than it has relegation places", () => {
		const pairs = [
			["of:deportivo-la-coruna", "es:875:4"],
			["of:racing-santander", "es:875:12"],
			["of:real-valladolid-cf", "es:875:13"],
			["of:deportivo-alaves", "es:876:11"],
			["of:sd-eibar", "es:876:12"],
			["of:cadiz-cf", "es:878:14"],
		] as const;
		const world = new World();
		const free = [
			"es:435:1",
			"es:435:2",
			"es:435:3",
			"es:435:4",
			"es:435:5",
			"es:436:2",
		];
		pairs.forEach(([senior], i) => {
			world.swap(senior, free[i] as string);
		});
		world
			.swap("es:876:11", "es:875:1")
			.swap("es:876:12", "es:875:2")
			.swap("es:878:14", "es:875:3")
			.place(
				Object.fromEntries(
					pairs.map(([senior], i) => [senior, i < 5 ? 16 + i : 20]),
				),
			);
		const played = play(world.input());
		expect(played.result.dragged.map((d) => d.clubId).sort()).toEqual(
			pairs.map(([, reserve]) => id(reserve)).sort(),
		);
		for (const [senior, reserve] of pairs) {
			expect(nextTier(played, id(senior))).toBe(4);
			expect(nextTier(played, id(reserve))).toBe(5);
		}
		expect(
			played.result.moves.filter(
				(m) => m.kind === "relegated" && tierOf(m.from) === 4,
			),
		).toHaveLength(27);
	});
});

describe("broken input", () => {
	it("throws for a missing or short table, a club twice and wrong winners", () => {
		const input = new World().input();
		const { outcomes } = play(input);
		const without = { ...input.tables };
		delete without[877];
		expect(() => spanishSemis({ ...input, tables: without })).toThrow(/877/);
		const rows = input.tables[141] ?? [];
		expect(() =>
			spanishSemis({
				...input,
				tables: {
					...input.tables,
					141: [...rows.slice(1), rows[1] as SpanishTableRow],
				},
			}),
		).toThrow(/two table places/);
		expect(() => spanishFinals(input, outcomes.semis.slice(1))).toThrow(
			/exactly one winner/,
		);
		expect(() => spanishTransition(input, { ...outcomes, finals: [] })).toThrow(
			/exactly one winner/,
		);
		expect(() =>
			spanishTransition(input, {
				...outcomes,
				playout: [...outcomes.playout, 1],
			}),
		).toThrow(/3 winners for 2/);
	});

	it("throws for a club without a location", () => {
		const input = new World().input();
		const { outcomes } = play(input);
		const known = new Map(locations);
		known.delete(id("es:435:14"));
		expect(() =>
			spanishTransition({ ...input, locations: known }, outcomes),
		).toThrow(/has no location/);
	});
});

describe("500 seasons in a row", () => {
	/** A random final table: random records, best first. */
	const randomTable = (clubs: number[], rng: Rng): SpanishTableRow[] =>
		clubs
			.map((clubId) => ({
				clubId,
				points: 25 + Math.floor(rng() * 60),
				goalDiff: Math.floor(rng() * 60) - 30,
				goalsFor: 30 + Math.floor(rng() * 50),
			}))
			.sort(
				(a, b) =>
					b.points - a.points ||
					b.goalDiff - a.goalDiff ||
					b.goalsFor - a.goalsFor ||
					a.clubId - b.clubId,
			);
	/** The same input in another order of leagues, clubs and reserve teams. */
	const reordered = (input: SpanishInput, rng: Rng): SpanishInput => ({
		...input,
		tables: Object.fromEntries(shuffled(Object.entries(input.tables), rng)),
		seniors: new Map(shuffled([...input.seniors], rng)),
		locations: new Map(shuffled([...input.locations], rng)),
	});

	it("keep the sizes, the clubs and every reserve team below its senior team", () => {
		const rng = createRng(20241227);
		const everybody = KEYS.map((_, i) => i + 1);
		let leagues: Record<number, number[]> = new World().order;
		const seen = { promotion: 0, playoffPlace: 0, playoffWin: 0, dragged: 0 };
		for (let season = 1; season <= 500; season++) {
			const input: SpanishInput = {
				tables: Object.fromEntries(
					LEAGUES.map((l) => [l, randomTable(leagues[l] ?? [], rng)]),
				),
				seniors,
				locations,
				centres: SPANISH_GROUP_CENTRES,
				seed: season,
			};
			const winners = (ties: SpanishTie[]) =>
				ties.map((t) => (rng() < 0.5 ? t.home : t.away));
			const first = spanishSemis(input);
			const semis = first.filter((t) => t.kind === "semi");
			const outcomes: SpanishOutcomes = {
				semis: winners(semis),
				finals: [],
				playout: winners(first.filter((t) => t.kind === "playout")),
			};
			const finals = spanishFinals(input, outcomes.semis);
			outcomes.finals = winners(finals);
			const result = spanishTransition(input, outcomes);
			const label = `season ${season}`;

			if (season % 10 === 0) {
				const other = reordered(input, rng);
				expect(spanishSemis(other), label).toEqual(first);
				expect(spanishFinals(other, shuffled(outcomes.semis, rng))).toEqual(
					finals,
				);
				expect(
					spanishTransition(other, {
						semis: shuffled(outcomes.semis, rng),
						finals: shuffled(outcomes.finals, rng),
						playout: shuffled(outcomes.playout, rng),
					}),
				).toEqual(result);
			}

			const before = new Map<number, number>();
			const after = new Map<number, number>();
			for (const l of LEAGUES) {
				for (const c of leagues[l] ?? []) before.set(c, tierOf(l));
				for (const c of result.leagues[l] ?? []) after.set(c, tierOf(l));
				expect(result.leagues[l], label).toHaveLength(CAREER_LEAGUE_SIZES[l]);
			}
			expect([...after.keys()].sort((a, b) => a - b)).toEqual(everybody);
			for (const [reserve, senior] of seniors) {
				const [r, s] = [after.get(reserve) ?? 0, after.get(senior) ?? 0];
				if (r <= 4 && s >= r)
					throw new Error(`${label}: reserve ${reserve} on tier ${r}, ${s}`);
			}

			// The moves are exactly the changes of tier, as many as the rules say.
			const count = (from: number, to: number) =>
				result.moves.filter(
					(m) => tierOf(m.from) === from && tierOf(m.to) === to,
				).length;
			expect(
				[1, 2, 3, 4].map((t) => [count(t, t + 1), count(t + 1, t)]),
				label,
			).toEqual([
				[3, 3],
				[4, 4],
				[10, 10],
				[27, 27],
			]);
			expect(
				everybody.filter((c) => before.get(c) !== after.get(c)),
				label,
			).toEqual(result.moves.map((m) => m.clubId).sort((a, b) => a - b));
			for (const m of result.moves)
				expect(result.leagues[m.to]).toContain(m.clubId);

			// Only reserve teams with a chance to go up play off: the senior team is far enough above,
			// or can still get there in its own play-offs.
			const playing = new Set(players(semis));
			const direct = new Set(
				result.moves.filter((m) => m.kind === "promoted").map((m) => m.clubId),
			);
			for (const club of playing) {
				const senior = seniors.get(club);
				if (senior === undefined) continue;
				const limit = (before.get(club) ?? 0) - 1;
				const chance =
					(after.get(senior) ?? 9) < limit ||
					(before.get(senior) === limit && playing.has(senior)) ||
					direct.has(senior);
				if (!chance) throw new Error(`${label}: reserve ${club} plays off`);
			}

			// Tier 4 never pairs clubs of one group: at most four of one group play off.
			const groupOf = (club: number) =>
				LEAGUES.find((l) => leagues[l]?.includes(club));
			for (const t of [...tiesOf(semis, 4), ...tiesOf(finals, 4, "final")])
				expect(groupOf(t.home), label).not.toBe(groupOf(t.away));
			expect(new Set(players(finals)).size).toBe(16);

			for (const b of result.blocked) seen[b.lost]++;
			seen.dragged += result.dragged.length;
			leagues = result.leagues;
		}
		// The special cases really happened.
		for (const [kind, times] of Object.entries(seen))
			expect(times, kind).toBeGreaterThan(5);
	});
});
