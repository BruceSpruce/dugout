import { describe, expect, it } from "vitest";
import {
	PENALTY_MODEL,
	penaltyProbability,
	penaltyShootout,
	type Shootout,
	type Taker,
} from "./penalties";
import { createRng, type Rng } from "./rng";

/** Eleven takers, ids from `from`: attackers, midfielders, defenders and a goalkeeper. */
const eleven = (from: number): Taker[] =>
	[20, 72, 45, 66, 22, 55, 18, 50, 25, 60, 5].map((penalties, i) => ({
		playerId: from + i,
		penalties,
	}));
const HOME = eleven(100);
const AWAY = eleven(200);
const KEEPER = { penaltySaving: 60 };

/** Goal ("x") or miss ("o") per kick, in kicking order: rng below / above every probability. */
const scripted = (kicks: string): Rng => {
	let i = 0;
	return () => {
		const k = kicks[i++];
		if (k === undefined) throw new Error("too many kicks");
		return k === "x" ? 0 : 0.999;
	};
};
const play = (kicks: string): Shootout =>
	penaltyShootout(scripted(kicks), HOME, AWAY, KEEPER, KEEPER);

describe("penaltyShootout", () => {
	it("20000 serii: trafienia 72-78%, gospodarz wygrywa 45-55%, zawsze rozstrzygniecie", () => {
		const rng = createRng(1);
		const N = 20_000;
		let kicks = 0;
		let goals = 0;
		let homeWins = 0;
		let suddenDeath = 0;
		for (let i = 0; i < N; i++) {
			const s = penaltyShootout(rng, HOME, AWAY, KEEPER, KEEPER);
			expect(s.home).not.toBe(s.away);
			expect(s.home + s.away).toBe(s.kicks.filter((k) => k.scored).length);
			kicks += s.kicks.length;
			goals += s.home + s.away;
			if (s.home > s.away) homeWins++;
			if (s.kicks.length > 10) suddenDeath++;
		}
		expect(goals / kicks).toBeGreaterThan(0.72);
		expect(goals / kicks).toBeLessThan(0.78);
		expect(homeWins / N).toBeGreaterThan(0.45);
		expect(homeWins / N).toBeLessThan(0.55);
		expect(suddenDeath).toBeGreaterThan(0);
	});

	it("strzelaja na zmiane od gospodarza, najlepsi wykonawcy karnych najpierw", () => {
		const s = play("xxxxxxxxxxxo");
		expect(s.kicks.map((k) => k.side).join(",")).toBe(
			Array.from({ length: 12 }, (_, i) => (i % 2 ? "away" : "home")).join(","),
		);
		const ids = (side: "home" | "away") =>
			s.kicks.filter((k) => k.side === side).map((k) => k.playerId);
		expect(ids("home")).toEqual([101, 103, 109, 105, 107, 102]);
		expect(ids("away")).toEqual([201, 203, 209, 205, 207, 202]);
	});

	it("seria konczy sie, gdy przeciwnik nie moze juz dogonic", () => {
		// 3:0 after three kicks each: the away side has two left.
		const early = play("xoxoxo");
		expect(early).toMatchObject({ home: 3, away: 0 });
		expect(early.kicks).toHaveLength(6);
		// The same for the away side, decided after its third goal.
		const away = play("oxoxox");
		expect(away).toMatchObject({ home: 0, away: 3 });
		// Decided by the ninth kick: the tenth is not taken.
		const ninth = play("xxxxxxxox");
		expect(ninth.kicks).toHaveLength(9);
		expect(ninth).toMatchObject({ home: 5, away: 3 });
	});

	it("nagla smierc: po 5:5 az do pary z roznym wynikiem", () => {
		const s = play(`${"x".repeat(10)}ooxxxo`);
		expect(s.kicks).toHaveLength(16);
		expect(s).toMatchObject({ home: 7, away: 6 });
		// A home miss does not end it before the away reply.
		expect(play(`${"x".repeat(10)}ox`)).toMatchObject({ home: 5, away: 6 });
	});

	it("po ostatnim strzelcu znowu pierwszy", () => {
		const one: Taker[] = [{ playerId: 1, penalties: 50 }];
		const s = penaltyShootout(scripted("xoxoxo"), one, AWAY, KEEPER, KEEPER);
		expect(
			s.kicks.filter((k) => k.side === "home").map((k) => k.playerId),
		).toEqual([1, 1, 1]);
	});

	it("lepszy strzelec i slabszy bramkarz zwiekszaja szanse; pusta bramka liczy sie jak 0", () => {
		const taker = { playerId: 1, penalties: 50 };
		expect(penaltyProbability(taker, { penaltySaving: 50 })).toBeCloseTo(
			PENALTY_MODEL.base,
			12,
		);
		expect(
			penaltyProbability({ ...taker, penalties: 80 }, { penaltySaving: 50 }),
		).toBeGreaterThan(PENALTY_MODEL.base);
		expect(penaltyProbability(taker, { penaltySaving: 80 })).toBeLessThan(
			PENALTY_MODEL.base,
		);
		expect(penaltyProbability(taker, null)).toBe(
			penaltyProbability(taker, { penaltySaving: 0 }),
		);
	});

	it("skala 1-99.9: Rzuty karne i Obrona karnych z jedna cyfra po przecinku", () => {
		const p = (penalties: number, penaltySaving: number) =>
			penaltyProbability({ playerId: 1, penalties }, { penaltySaving });
		expect(p(60.5, 50)).toBeGreaterThan(p(60.4, 50));
		expect(p(50, 60.5)).toBeLessThan(p(50, 60.4));
		expect(p(50.5, 50)).toBeCloseTo(
			PENALTY_MODEL.base + (PENALTY_MODEL.attackWeight * 0.5) / 100,
			12,
		);
		expect(p(99.9, 1)).toBeLessThanOrEqual(PENALTY_MODEL.max);
		expect(p(1, 99.9)).toBeGreaterThanOrEqual(PENALTY_MODEL.min);
	});

	it("kolejnosc strzelcow po Rzutach karnych z ulamkami", () => {
		const takers: Taker[] = [
			{ playerId: 1, penalties: 70.1 },
			{ playerId: 2, penalties: 70.2 },
			{ playerId: 3, penalties: 69.9 },
		];
		const s = penaltyShootout(scripted("xoxoxo"), takers, AWAY, KEEPER, KEEPER);
		expect(
			s.kicks.filter((k) => k.side === "home").map((k) => k.playerId),
		).toEqual([2, 1, 3]);
	});

	it("snapshot zwyklej serii: createRng(7), stali strzelcy i bramkarze", () => {
		const s = penaltyShootout(
			createRng(7),
			HOME,
			AWAY,
			{ penaltySaving: 60 },
			{ penaltySaving: 55 },
		);
		const line = s.kicks
			.map((k) => `${k.side[0]}${k.playerId}${k.scored ? "x" : "o"}`)
			.join(" ");
		expect(line).toBe(
			"h101x a201x h103o a203x h109x a209x h105x a205x h107x a207x",
		);
		expect({ home: s.home, away: s.away }).toEqual({ home: 4, away: 5 });
		for (const side of ["home", "away"] as const) {
			expect(s.kicks.filter((k) => k.side === side && k.scored).length).toBe(
				s[side],
			);
		}
	});

	it.each([
		["pusta strona gospodarzy", [], AWAY, { home: 0, away: 1 }],
		["pusta strona gosci", HOME, [], { home: 1, away: 0 }],
		["obie puste", [], [], { home: 1, away: 0 }],
	] as const)("walkower: %s", (_name, home, away, score) => {
		let calls = 0;
		const rng: Rng = () => {
			calls++;
			return 0.5;
		};
		const s = penaltyShootout(rng, [...home], [...away], KEEPER, KEEPER);
		expect({ home: s.home, away: s.away }).toEqual(score);
		expect(s.kicks).toEqual([]);
		expect(calls).toBe(0);
	});
});
