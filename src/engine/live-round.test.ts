import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { PlayerAttributes, Position } from "./attributes";
import { type Knockout, LIVE_MODEL, playLive } from "./live-match";
import {
	type Appearance,
	prepareRound,
	simulateBackgroundStep,
} from "./live-round";
import { MATCH_MODEL } from "./match";
import { freshState, type PlayerState, STATE_MODEL } from "./player-state";
import { createRng } from "./rng";
import { pickBestEleven, type SeasonFixture, simulateSeason } from "./season";
import { DEFAULT_TACTIC, FORMATIONS, type Tactic } from "./tactics";

let nextId = 1;
const player = (
	clubId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId: nextId++,
	name: `P${nextId}`,
	clubId,
	position,
	minutes: 2000,
	attack: 50,
	creativity: 50,
	defense: 50,
	goalkeeping: 50,
	discipline: 50,
	overall,
	values: flatValues(),
	heightCm: null,
});

/** 22 players: 2 GK, 7 DEF, 8 MID, 5 ATT; starters at `base`, the rest lower. */
const squadOf = (clubId: number, base: number) => {
	const spec: [Position, number, number][] = [
		["Goalkeeper", 1, 1],
		["Defender", 4, 3],
		["Midfielder", 4, 4],
		["Attacker", 2, 3],
	];
	return spec.flatMap(([pos, starters, bench]) => [
		...Array.from({ length: starters }, () => player(clubId, pos, base)),
		...Array.from({ length: bench }, (_, i) =>
			player(clubId, pos, base - 5 - i),
		),
	]);
};

/** 8 clubs, round 3 has 3 fixtures (clubs 7 and 8 do not play). */
const world = () => {
	const squads = new Map<number, PlayerAttributes[]>();
	for (let c = 1; c <= 8; c++) squads.set(c, squadOf(c, 50 + 3 * c));
	const fixtures: (SeasonFixture & { id: number })[] = [
		{ id: 31, round: 3, homeClubId: 1, awayClubId: 2 },
		{ id: 32, round: 3, homeClubId: 3, awayClubId: 4 },
		{ id: 33, round: 3, homeClubId: 5, awayClubId: 6 },
	];
	return { squads, fixtures };
};

const ids = (squad: PlayerAttributes[] | undefined) =>
	(squad ?? []).map((p) => p.playerId);

describe("prepareRound", () => {
	it("mecze tla jak w batchu: te same wyniki co simulateSeason na tym samym rng", () => {
		const { squads, fixtures } = world();
		const round = prepareRound(
			squads,
			new Map(),
			fixtures,
			3,
			null,
			createRng(77),
		);
		const background = fixtures.filter((f) => f.homeClubId !== 3);
		const batch = simulateSeason(background, squads, createRng(77));
		expect(
			round.background.map((b) => [b.fixture.id, b.homeGoals, b.awayGoals]),
		).toEqual(
			batch.map((r, i) => [background[i]?.id, r.homeGoals, r.awayGoals]),
		);
		for (const b of round.background) {
			expect(b.goals).toHaveLength(b.homeGoals + b.awayGoals);
			expect(b.goals.filter((g) => g.side === "home")).toHaveLength(
				b.homeGoals,
			);
			expect(b.goals.every((g) => g.minute >= 1 && g.minute <= 90)).toBe(true);
		}
		expect(round.fixture.id).toBe(32);
		expect(Number.isInteger(round.seed)).toBe(true);
	});

	it("mecze tla jak w batchu takze z przesunieciami ocen trenerow (ta sama mapa)", () => {
		const offsets = new Map([
			[1, 1],
			[2, -1],
			[3, 0.5],
			[4, -0.25],
			[5, -0.6],
			[6, 0.8],
		]);
		let differs = 0;
		for (const seed of [77, 1234, 5, 9]) {
			const { squads, fixtures } = world();
			const round = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
				undefined,
				{ ratingOffsets: offsets },
			);
			const background = fixtures.filter((f) => f.homeClubId !== 3);
			const batch = simulateSeason(background, squads, createRng(seed), {
				ratingOffsets: offsets,
			});
			expect(
				round.background.map((b) => [b.fixture.id, b.homeGoals, b.awayGoals]),
			).toEqual(
				batch.map((r, i) => [background[i]?.id, r.homeGoals, r.awayGoals]),
			);
			const plain = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
			);
			round.background.forEach((b, i) => {
				const p = plain.background[i];
				const off = (id: number) => offsets.get(id) ?? 0;
				expect(b.ratings.home.attack).toBeCloseTo(
					(p?.ratings.home.attack ?? 0) + off(b.fixture.homeClubId),
					12,
				);
				expect(b.ratings.away.defense).toBeCloseTo(
					(p?.ratings.away.defense ?? 0) + off(b.fixture.awayClubId),
					12,
				);
			});
			// Both sides of the user's match carry their offset in the setup.
			expect(round.setup.home.ratingOffset).toBe(0.5);
			expect(round.setup.away.ratingOffset).toBe(-0.25);
			expect(plain.setup.home.ratingOffset).toBeUndefined();
			if (
				round.background.some(
					(b, i) =>
						b.homeGoals !== plain.background[i]?.homeGoals ||
						b.awayGoals !== plain.background[i]?.awayGoals,
				)
			) {
				differs++;
			}
		}
		// Sanity: the offsets matter at all (otherwise the equivalence above proves nothing).
		expect(differs).toBeGreaterThan(0);
	});

	it("losowanie kolejki: jedno rng() na mecz tla, potem seed meczu gracza; wartosci zapisane", () => {
		// Values recorded on the event engine (match-simulation p3, 2026-12-03); y re-recorded after
		// the fatigue-dependent injury hazard (lineup-subs-hints, 2026-12-06).
		const expected = [
			{ seed: 77, live: 1494663071, bg: ["1:0 11h", "1:0 12h"], y: 18 },
			{ seed: 1234, live: 1938868537, bg: ["0:1 50a", "0:1 67a"], y: 26 },
		];
		for (const e of expected) {
			// Player event streams are keyed by player id: the pinned world has fixed ids.
			nextId = 100_000;
			const { squads, fixtures } = world();
			const r = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(e.seed),
			);
			// Two background matches take one draw each; the third draw is the live seed.
			const draws = createRng(e.seed);
			draws();
			draws();
			expect(r.seed).toBe(Math.floor(draws() * 2 ** 31));
			expect(r.seed).toBe(e.live);
			expect(
				r.background.map(
					(b) =>
						`${b.homeGoals}:${b.awayGoals} ${b.goals.map((g) => `${g.minute}${g.side[0]}`).join(",")}`,
				),
			).toEqual(e.bg);
			const st = [...r.states.values()];
			expect(
				st.reduce(
					(a, s) => a + s.yellowCount + s.suspendedFor + s.injuredFor,
					0,
				),
			).toBe(e.y);
		}
	});

	it("strzelec i asystent gola w tle z zawodnikow strony na boisku, deterministycznie", () => {
		let goals = 0;
		for (const seed of [1, 2, 3, 77, 1234]) {
			const { squads, fixtures } = world();
			const r = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
			);
			const again = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
			);
			expect(again.background.map((b) => b.goals)).toEqual(
				r.background.map((b) => b.goals),
			);
			for (const b of r.background) {
				for (const g of b.goals) {
					goals++;
					// Scorer and assistant come from the players the scoring side had on the pitch.
					const played = b.appearances[g.side].map((a) => a.playerId);
					expect(played).toContain(g.playerId);
					if (g.assistPlayerId !== null) {
						expect(played).toContain(g.assistPlayerId);
						expect(g.assistPlayerId).not.toBe(g.playerId);
					}
					if (g.penalty) expect(g.assistPlayerId).toBeNull();
					const club =
						g.side === "home" ? b.fixture.homeClubId : b.fixture.awayClubId;
					const position = squads
						.get(club)
						?.find((p) => p.playerId === g.playerId)?.position;
					// Goalkeepers never score from open play (shot role weight 0).
					if (!g.penalty) expect(position).not.toBe("Goalkeeper");
				}
				// The players' goals and assists add up to the score.
				for (const side of ["home", "away"] as const) {
					const sum = (key: "goals" | "assists") =>
						b.appearances[side].reduce((n, a) => n + a.stats[key], 0);
					expect(sum("goals")).toBe(
						side === "home" ? b.homeGoals : b.awayGoals,
					);
					expect(sum("assists")).toBe(
						b.goals.filter((g) => g.side === side && g.assistPlayerId !== null)
							.length,
					);
				}
			}
		}
		expect(goals).toBeGreaterThan(0);
	});

	it("stan po kolejce: cale kadry grajacych klubow, takze spoza skladu", () => {
		const { squads, fixtures } = world();
		const reserveBg = squads.get(1)?.at(-1);
		const reserveOwn = squads.get(3)?.at(-1);
		const reserveRival = squads.get(4)?.at(-1);
		const idle = squads.get(7)?.[0];
		if (!reserveBg || !reserveOwn || !reserveRival || !idle) throw new Error();
		const injured: PlayerState = {
			...freshState(),
			injuredFor: 3,
			fitness: 70,
		};
		const states = new Map<number, PlayerState>([
			[reserveBg.playerId, injured],
			[reserveOwn.playerId, injured],
			[reserveRival.playerId, injured],
			[idle.playerId, injured],
		]);
		const round = prepareRound(squads, states, fixtures, 3, null, createRng(5));
		for (const p of [reserveBg, reserveOwn, reserveRival]) {
			expect(round.states.get(p.playerId)).toMatchObject({
				injuredFor: 2,
				fitness: 70 + STATE_MODEL.fitnessRecovery,
			});
		}
		// A club that does not play keeps its state untouched.
		expect(round.states.get(idle.playerId)).toEqual(injured);
		const playing = [1, 2, 3, 4, 5, 6].flatMap((c) => ids(squads.get(c)));
		for (const id of playing) expect(round.states.has(id)).toBe(true);
		// Background lineups played: their state moved on (fitness cost of their minutes).
		const bgStarter = squads.get(5)?.[0];
		const minutes = round.background
			.flatMap((b) => [...b.appearances.home, ...b.appearances.away])
			.find((a) => a.playerId === bgStarter?.playerId)?.minutes;
		expect(minutes).toBeGreaterThan(0);
		expect(round.states.get(bgStarter?.playerId ?? 0)?.fitness).toBeCloseTo(
			100 - (STATE_MODEL.fitnessCost * (minutes ?? 0)) / 90,
			10,
		);
		// The input map is not mutated.
		expect(states.get(reserveOwn.playerId)).toEqual(injured);
	});

	it("setup meczu gracza: sklad gracza z dostepnych, rywal AI w 4-4-2 z lawka 9", () => {
		const { squads, fixtures } = world();
		const own = squads.get(4) ?? [];
		const eleven = own.slice(0, 11).map((p) => p.playerId);
		const bench = own.slice(11, 15).map((p) => p.playerId);
		const tired = own[0];
		if (!tired) throw new Error();
		const states = new Map([
			[tired.playerId, { ...freshState(), fitness: 50 }],
		]);
		const round = prepareRound(
			squads,
			states,
			fixtures,
			4,
			{ tactic: { formation: "4-4-2", style: "attacking" }, eleven, bench },
			createRng(9),
		);
		const { setup } = round;
		expect(setup.round).toBe(3);
		expect(setup.userSide).toBe("away");
		expect(setup.away.eleven.map((p) => p?.playerId)).toEqual(eleven);
		expect(setup.away.bench.map((p) => p.playerId)).toEqual(bench);
		expect(setup.away.tactic.style).toBe("attacking");
		// Overall is the effective (fitness-adjusted) value, state after beforeRound.
		expect(setup.away.eleven[0]?.overall).toBeLessThan(tired.overall);
		expect(setup.states[tired.playerId]?.fitness).toBe(
			50 + STATE_MODEL.fitnessRecovery,
		);
		expect(setup.home.clubId).toBe(3);
		expect(setup.home.tactic).toEqual(DEFAULT_TACTIC);
		expect(setup.home.eleven).toHaveLength(FORMATIONS["4-4-2"].length);
		expect(setup.home.bench).toHaveLength(LIVE_MODEL.benchSize);
		const r = playLive(setup, round.seed, [], 90);
		expect(r.finished).toBe(true);
	});

	it("rywal AI pomija niedostepnych, a niedostepny w skladzie gracza to blad", () => {
		const { squads, fixtures } = world();
		const rivalBest = squads.get(4)?.[0];
		const ownBest = squads.get(3)?.[0];
		if (!rivalBest || !ownBest) throw new Error();
		const states = new Map<number, PlayerState>([
			[rivalBest.playerId, { ...freshState(), suspendedFor: 1 }],
			[ownBest.playerId, { ...freshState(), injuredFor: 2 }],
		]);
		const round = prepareRound(squads, states, fixtures, 3, null, createRng(1));
		const rival = [...round.setup.away.eleven, ...round.setup.away.bench];
		expect(rival.some((p) => p?.playerId === rivalBest.playerId)).toBe(false);
		const own = ids(squads.get(3));
		expect(() =>
			prepareRound(
				squads,
				states,
				fixtures,
				3,
				{ tactic: DEFAULT_TACTIC, eleven: own.slice(0, 11), bench: [] },
				createRng(1),
			),
		).toThrow(/not available/);
		expect(() =>
			prepareRound(squads, states, fixtures, 7, null, createRng(1)),
		).toThrow(/no fixture/);
	});

	it("taktyki trenerow: rywal AI i kluby w tle z mapy, klub gracza swoja", () => {
		const { squads, fixtures } = world();
		const own = squads.get(4) ?? [];
		const ownTactic: Tactic = { formation: "4-4-2", style: "attacking" };
		const tactics = new Map<number, Tactic>([
			[1, { formation: "5-3-2", style: "balanced" }],
			[3, { formation: "4-3-3", style: "balanced" }],
			[4, { formation: "3-4-3", style: "balanced" }],
		]);
		const round = prepareRound(
			squads,
			new Map(),
			fixtures,
			4,
			{
				tactic: ownTactic,
				eleven: own.slice(0, 11).map((p) => p.playerId),
				bench: [],
			},
			createRng(9),
			undefined,
			{ tactics, totalRounds: 34 },
		);
		expect(round.setup.home.tactic).toEqual(tactics.get(3));
		expect(round.setup.home.eleven).toHaveLength(FORMATIONS["4-3-3"].length);
		expect(round.setup.away.tactic).toEqual(ownTactic);
		expect(round.setup.totalRounds).toBe(34);

		// Background: club 1 plays 5-3-2, so its best bench defender starts and the 4th midfielder
		// does not. The appearances list the eleven first (every starter plays), then substitutes.
		const club1 = squads.get(1) ?? [];
		const defenders = club1.filter((p) => p.position === "Defender");
		const midfielders = club1.filter((p) => p.position === "Midfielder");
		const fifthDef = defenders[4];
		const fourthMid = midfielders[3];
		if (!fifthDef || !fourthMid) throw new Error();
		const match12 = round.background.find((b) => b.fixture.homeClubId === 1);
		const starters = (list: { playerId: number }[] | undefined) =>
			(list ?? []).slice(0, 11).map((a) => a.playerId);
		expect(starters(match12?.appearances.home)).toContain(fifthDef.playerId);
		expect(starters(match12?.appearances.home)).not.toContain(
			fourthMid.playerId,
		);
		expect(round.states.get(fifthDef.playerId)?.fitness).toBeLessThan(100);
		// Club 2 has no entry: DEFAULT_TACTIC (4-4-2), its 4th midfielder starts.
		const club2Mid = (squads.get(2) ?? []).filter(
			(p) => p.position === "Midfielder",
		)[3];
		expect(starters(match12?.appearances.away)).toContain(club2Mid?.playerId);
		// Without a map the AI rival plays DEFAULT_TACTIC and the setup has no totalRounds.
		const plain = prepareRound(
			squads,
			new Map(),
			fixtures,
			3,
			null,
			createRng(9),
		);
		expect(plain.setup.away.tactic).toEqual(DEFAULT_TACTIC);
		expect(plain.setup.totalRounds).toBeUndefined();
	});
});

describe("swiat: model, kolejka i totalRounds per mecz (career-world-l2 p3)", () => {
	it("regresja jednej ligi: fixture z modelem i totalRounds ligi = wywolanie z opcjami", () => {
		for (const seed of [77, 1234]) {
			const { squads, fixtures } = world();
			const plain = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
				undefined,
				{ totalRounds: 38 },
			);
			const carried = prepareRound(
				squads,
				new Map(),
				fixtures.map((f) => ({ ...f, model: MATCH_MODEL, totalRounds: 38 })),
				3,
				null,
				createRng(seed),
			);
			expect(carried.seed).toBe(plain.seed);
			expect(
				carried.background.map((b) => [b.homeGoals, b.awayGoals, b.goals]),
			).toEqual(
				plain.background.map((b) => [b.homeGoals, b.awayGoals, b.goals]),
			);
			expect([...carried.states]).toEqual([...plain.states]);
			expect(carried.setup.totalRounds).toBe(38);
		}
	});

	it("model per liga: mecz gra modelem swojej ligi, wczesniejsze mecze bez zmian", () => {
		const goalsOf = (r: ReturnType<typeof prepareRound>, id: number) => {
			const b = r.background.find(
				(m) => (m.fixture as { id?: number }).id === id,
			);
			return (b?.homeGoals ?? 0) + (b?.awayGoals ?? 0);
		};
		let base = 0;
		let rich = 0;
		for (let seed = 1; seed <= 40; seed++) {
			const { squads, fixtures } = world();
			const a = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
			);
			const goalLeague = { ...MATCH_MODEL, logBaseGoals: 1.5 };
			const b = prepareRound(
				squads,
				new Map(),
				fixtures.map((f) => (f.id === 33 ? { ...f, model: goalLeague } : f)),
				3,
				null,
				createRng(seed),
			);
			// Fixture 31 plays before 33 on the same rng: same result.
			expect(goalsOf(b, 31)).toBe(goalsOf(a, 31));
			base += goalsOf(a, 33);
			rich += goalsOf(b, 33);
		}
		expect(rich).toBeGreaterThan(2 * base);
	});

	it("simulateBackgroundStep = tlo prepareRound bez meczu gracza (wyniki, gole, stany)", () => {
		for (const seed of [1, 9, 77]) {
			const { squads, fixtures } = world();
			const injured: PlayerState = { ...freshState(), injuredFor: 2 };
			const ownPlayer = squads.get(3)?.[0]?.playerId ?? -1;
			const states = new Map([[ownPlayer, injured]]);
			const round = prepareRound(
				squads,
				states,
				fixtures,
				3,
				null,
				createRng(seed),
			);
			const step = simulateBackgroundStep(
				squads,
				states,
				fixtures.filter((f) => f.id !== 32),
				createRng(seed),
			);
			expect(
				step.matches.map((m) => [
					m.fixture.id,
					m.homeGoals,
					m.awayGoals,
					m.goals,
				]),
			).toEqual(
				round.background.map((m) => [
					m.fixture.id,
					m.homeGoals,
					m.awayGoals,
					m.goals,
				]),
			);
			for (const c of [1, 2, 5, 6]) {
				for (const id of ids(squads.get(c))) {
					expect(step.states.get(id)).toEqual(round.states.get(id));
				}
			}
			// Clubs without a match keep their state; the input map is not mutated.
			expect(step.states.get(ownPlayer)).toEqual(injured);
			expect(step.states.has(squads.get(4)?.[0]?.playerId ?? -1)).toBe(false);
			expect(states.size).toBe(1);
		}
	});

	it("simulateBackgroundStep = tlo prepareRound takze z przesunieciami ocen (ta sama mapa)", () => {
		const options = {
			ratingOffsets: new Map([
				[1, -1],
				[2, 1],
				[5, 0.7],
				[6, -0.3],
				[3, 0.4],
			]),
		};
		for (const seed of [1, 9, 77]) {
			const { squads, fixtures } = world();
			const round = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(seed),
				undefined,
				options,
			);
			const step = simulateBackgroundStep(
				squads,
				new Map(),
				fixtures.filter((f) => f.id !== 32),
				createRng(seed),
				undefined,
				options,
			);
			expect(
				step.matches.map((m) => [
					m.fixture.id,
					m.homeGoals,
					m.awayGoals,
					m.goals,
					m.ratings,
				]),
			).toEqual(
				round.background.map((m) => [
					m.fixture.id,
					m.homeGoals,
					m.awayGoals,
					m.goals,
					m.ratings,
				]),
			);
			for (const c of [1, 2, 5, 6]) {
				for (const id of ids(squads.get(c))) {
					expect(step.states.get(id)).toEqual(round.states.get(id));
				}
			}
		}
	});

	it("prog zoltych kartek z wlasnej kolejki i totalRounds meczu (liga 38 w swiecie 46)", () => {
		let found = 0;
		const { squads, fixtures } = world();
		const states = new Map<number, PlayerState>();
		for (const p of [...squads.values()].flat()) {
			states.set(p.playerId, { ...freshState(), yellowCount: 4 });
		}
		const club = [...ids(squads.get(1)), ...ids(squads.get(2))];
		for (let seed = 1; seed <= 30; seed++) {
			// The user's match is in round 3; the background fixture 31 in its own round.
			const variant = (round: number, totalRounds: number) => {
				const fx = fixtures.map((f) =>
					f.id === 31 ? { ...f, round, totalRounds } : f,
				);
				return {
					r: prepareRound(squads, states, fx, 3, null, createRng(seed)),
					club,
				};
			};
			const late = variant(20, 38); // 5th yellow after round 19 of 38: no ban
			const scaled = variant(20, 46); // cutoff round(19 * 46 / 38) = 23: ban
			const early = variant(19, 38); // by round 19 of 38: ban
			for (const id of late.club) {
				const a = late.r.states.get(id);
				if (a?.yellowCount !== 5) continue;
				found++;
				expect(scaled.r.states.get(id)?.suspendedFor).toBe(a.suspendedFor + 1);
				expect(early.r.states.get(id)?.suspendedFor).toBe(a.suspendedFor + 1);
			}
		}
		expect(found).toBeGreaterThan(0);
	});
});

describe("mecz pucharowy w tle (season-transition p1)", () => {
	type Fixture = ReturnType<typeof world>["fixtures"][number] & {
		knockout?: Knockout;
		fixtureId?: number;
	};
	const withKnockout = (fixtures: Fixture[], knockout: Knockout = {}) =>
		fixtures.map((f) => ({ ...f, fixtureId: f.id, knockout }));
	// One world per comparison: player ids differ between world() calls.
	const pair = (knockout: Knockout, seed: number) => {
		const { squads, fixtures } = world();
		const run = (fx: Fixture[]) =>
			simulateBackgroundStep(squads, new Map(), fx, createRng(seed));
		return {
			squads,
			league: run(fixtures),
			cup: run(withKnockout(fixtures, knockout)),
		};
	};

	it("90 minut jak w lidze; remis to dogrywka (i ewentualnie karne) meczem na zywo", () => {
		let extra = 0;
		let shootouts = 0;
		for (let seed = 1; seed <= 300; seed++) {
			const { squads, league, cup } = pair({}, seed);
			for (const [i, m] of cup.matches.entries()) {
				const base = league.matches[i];
				if (!base) throw new Error();
				expect(base.extraTime).toBe(false);
				expect(m.goals.filter((g) => g.minute <= 90)).toEqual(base.goals);
				expect(m.extraTime).toBe(base.homeGoals === base.awayGoals);
				const late = m.goals.filter((g) => g.minute > 90);
				expect(late.every((g) => g.minute <= 120)).toBe(true);
				expect(m.goals.filter((g) => g.side === "home")).toHaveLength(
					m.homeGoals,
				);
				expect(m.goals.filter((g) => g.side === "away")).toHaveLength(
					m.awayGoals,
				);
				expect(m.penalties !== undefined).toBe(
					m.extraTime && m.homeGoals === m.awayGoals,
				);
				if (m.penalties) {
					shootouts++;
					expect(m.penalties.home).not.toBe(m.penalties.away);
				}
				const result =
					m.penalties || m.homeGoals === m.awayGoals
						? 0
						: Math.sign(m.homeGoals - m.awayGoals);
				for (const [clubId, sign] of [
					[m.fixture.homeClubId, result],
					[m.fixture.awayClubId, 0 - result],
				] as const) {
					// Without extra time the cup match is the league match, states included.
					if (!m.extraTime) {
						for (const id of ids(squads.get(clubId))) {
							expect(cup.states.get(id)).toEqual(league.states.get(id));
						}
					}
					const starter = squads.get(clubId)?.[0]?.playerId ?? 0;
					const form = cup.states.get(starter)?.form ?? 0;
					// Fresh states: the club's first player starts.
					expect(Math.sign(form)).toBe(sign);
				}
				if (m.extraTime) {
					extra++;
					// Extra time costs fitness like the user's match: 120 minutes x fitnessCost / 90.
					for (const a of [...m.appearances.home, ...m.appearances.away]) {
						expect(cup.states.get(a.playerId)?.fitness).toBeCloseTo(
							100 - (STATE_MODEL.fitnessCost * a.minutes) / 90,
							10,
						);
					}
					expect(
						[...m.appearances.home, ...m.appearances.away].some(
							(a) => a.minutes > 90,
						),
					).toBe(true);
				}
			}
		}
		expect(extra).toBeGreaterThan(0);
		expect(shootouts).toBeGreaterThan(0);
	});

	it("bez dogrywki (league-cup p1): remis po 90' to karne w 90, stan jak w lidze poza zoltymi", () => {
		let shootouts = 0;
		let booked = 0;
		for (let seed = 1; seed <= 200; seed++) {
			const { squads, league, cup } = pair(
				{ extraTime: false, countYellows: false },
				seed,
			);
			for (const [i, m] of cup.matches.entries()) {
				const base = league.matches[i];
				if (!base) throw new Error();
				expect(m.extraTime).toBe(false);
				expect(m.goals).toEqual(base.goals);
				expect([m.homeGoals, m.awayGoals]).toEqual([
					base.homeGoals,
					base.awayGoals,
				]);
				expect(m.penalties !== undefined).toBe(m.homeGoals === m.awayGoals);
				if (m.penalties) {
					shootouts++;
					expect(m.penalties.home).not.toBe(m.penalties.away);
				}
				for (const a of [...m.appearances.home, ...m.appearances.away]) {
					expect(a.minutes).toBeLessThanOrEqual(90);
					if (a.yellow) booked++;
				}
				for (const clubId of [m.fixture.homeClubId, m.fixture.awayClubId]) {
					for (const id of ids(squads.get(clubId))) {
						const c = cup.states.get(id);
						const l = league.states.get(id);
						expect(c?.yellowCount ?? 0).toBe(0);
						expect(c?.injuredFor).toBe(l?.injuredFor);
						expect(c?.fitness).toBe(l?.fitness);
						// Fresh states: a yellow never reaches a ban, so bans are the reds alone.
						expect(c?.suspendedFor).toBe(l?.suspendedFor);
					}
				}
			}
		}
		expect(shootouts).toBeGreaterThan(0);
		expect(booked).toBeGreaterThan(0);
	});

	it("deterministycznie dla tego samego rng i fixtureId", () => {
		const { squads, fixtures } = world();
		for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
			const run = () =>
				simulateBackgroundStep(
					squads,
					new Map(),
					withKnockout(fixtures),
					createRng(seed),
				);
			expect(run().matches).toEqual(run().matches);
		}
	});

	it("rewanz: o dogrywce decyduje suma z pierwszym meczem", () => {
		const firstLeg = { home: 0, away: 1 };
		let extra = 0;
		for (let seed = 1; seed <= 100; seed++) {
			const { league, cup } = pair({ firstLeg }, seed);
			for (const [i, m] of cup.matches.entries()) {
				const base = league.matches[i];
				if (!base) throw new Error();
				expect(m.extraTime).toBe(base.homeGoals - base.awayGoals === 1);
				if (m.extraTime) extra++;
			}
		}
		expect(extra).toBeGreaterThan(0);
	});

	it("tieBreak home w tle: rowny dwumecz bez karnych, wszystkie mecze z tymi samymi golami", () => {
		const firstLeg = { home: 0, away: 1 };
		let decided = 0;
		for (let seed = 1; seed <= 200; seed++) {
			// One world: the same players in both runs.
			const { squads, fixtures } = world();
			const run = (knockout: Knockout) =>
				simulateBackgroundStep(
					squads,
					new Map(),
					withKnockout(fixtures, knockout),
					createRng(seed),
				);
			const pens = run({ firstLeg });
			const home = run({ firstLeg, tieBreak: "home" });
			for (const [i, m] of home.matches.entries()) {
				const base = pens.matches[i];
				if (!base) throw new Error();
				expect(m).not.toHaveProperty("penalties");
				expect(m.extraTime).toBe(base.extraTime);
				expect(m.goals).toEqual(base.goals);
				expect(m.appearances).toEqual(base.appearances);
				if (base.penalties) {
					decided++;
					expect(m.extraTime).toBe(true);
					expect(m.homeGoals - m.awayGoals).toBe(1);
				}
			}
		}
		expect(decided).toBeGreaterThan(0);
	});

	it("karne po rewanzu z wygrana w tym meczu: forma w tle jak po remisie", () => {
		let found = 0;
		for (let seed = 1; seed <= 600; seed++) {
			const { squads, cup } = pair({ firstLeg: { home: 0, away: 1 } }, seed);
			for (const m of cup.matches) {
				if (!m.penalties || m.homeGoals === m.awayGoals) continue;
				found++;
				for (const clubId of [m.fixture.homeClubId, m.fixture.awayClubId]) {
					const starter = squads.get(clubId)?.[0]?.playerId ?? 0;
					expect(cup.states.get(starter)?.form).toBe(0);
				}
			}
		}
		expect(found).toBeGreaterThan(0);
	});

	it("neutralne boisko w tle jak model bez przewagi gospodarza", () => {
		const { squads, fixtures } = world();
		const flat = { ...MATCH_MODEL, homeAdvantage: 0 };
		for (let seed = 1; seed <= 40; seed++) {
			const run = (fx: (Fixture & { model?: typeof flat })[]) =>
				simulateBackgroundStep(squads, new Map(), fx, createRng(seed)).matches;
			const score = (m: ReturnType<typeof run>) =>
				m.map((x) => [x.homeGoals, x.awayGoals, x.penalties, x.goals]);
			expect(score(run(withKnockout(fixtures, { neutral: true })))).toEqual(
				score(run(withKnockout(fixtures).map((f) => ({ ...f, model: flat })))),
			);
		}
	});

	it("prepareRound: mecz gracza dostaje knockout w setupie, tlo bez zmiany rng", () => {
		const { squads, fixtures } = world();
		const run = (fx: Fixture[]) =>
			prepareRound(squads, new Map(), fx, 3, null, createRng(77));
		const league = run(fixtures);
		const cup = run(withKnockout(fixtures));
		expect(cup.setup.knockout).toEqual({});
		expect(league.setup).not.toHaveProperty("knockout");
		expect(cup.seed).toBe(league.seed);
	});
});

describe("wystepy w meczach tla (board-objective p2)", () => {
	const knockoutsOf = (fixtures: ReturnType<typeof world>["fixtures"]) =>
		fixtures.map((f) => ({ ...f, fixtureId: f.id, knockout: {} }));

	const leftEarly = (a: Appearance) => a.red !== "none" || a.injured > 0;
	/** Every appearance lasts 1..end minutes. */
	const expectMinutes = (a: Appearance, end: number) => {
		expect(Number.isInteger(a.minutes)).toBe(true);
		expect(a.minutes).toBeGreaterThanOrEqual(1);
		expect(a.minutes).toBeLessThanOrEqual(end);
	};
	const total = (list: Appearance[]) => list.reduce((n, a) => n + a.minutes, 0);

	it("jedenastka i zmiennicy obu stron; minuty strony do 11 x 90, kartki i kontuzje zgodne ze stanem", () => {
		const seen = { yellow: 0, red: 0, injured: 0, subs: 0, full: 0 };
		for (let seed = 1; seed <= 200; seed++) {
			const { squads, fixtures } = world();
			const step = simulateBackgroundStep(
				squads,
				new Map(),
				fixtures,
				createRng(seed),
			);
			for (const m of step.matches) {
				for (const side of ["home", "away"] as const) {
					const clubId =
						side === "home" ? m.fixture.homeClubId : m.fixture.awayClubId;
					const list = m.appearances[side];
					// The eleven first (every starter plays), then the substitutes who came on.
					expect(list.slice(0, 11).map((a) => a.playerId)).toEqual(
						pickBestEleven(squads.get(clubId) ?? [], 3, DEFAULT_TACTIC).map(
							(p) => p?.playerId,
						),
					);
					expect(list.length).toBeLessThanOrEqual(11 + LIVE_MODEL.maxSubs);
					seen.subs += list.length - 11;
					// 11 x 90 minutes, less only after a red card or an injury not replaced.
					expect(total(list)).toBeLessThanOrEqual(11 * 90);
					if (!list.some(leftEarly)) {
						expect(total(list)).toBe(11 * 90);
						seen.full++;
					}
					for (const a of list) {
						expectMinutes(a, 90);
						const state = step.states.get(a.playerId);
						// From a fresh state: the match alone explains the counters.
						expect(state?.injuredFor).toBe(a.injured);
						expect(state?.yellowCount).toBe(
							a.yellow && a.red !== "second-yellow" ? 1 : 0,
						);
						expect((state?.suspendedFor ?? 0) > 0).toBe(a.red !== "none");
						expect(state?.fitness).toBeCloseTo(
							100 - (STATE_MODEL.fitnessCost * a.minutes) / 90,
							10,
						);
						expect(m.playerRatings).toHaveProperty(String(a.playerId));
						if (a.yellow) seen.yellow++;
						if (a.red !== "none") seen.red++;
						if (a.injured > 0) seen.injured++;
					}
				}
				// Nobody outside the appearances has anything from the match.
				const played = new Set(
					[...m.appearances.home, ...m.appearances.away].map((a) => a.playerId),
				);
				expect(Object.keys(m.playerRatings)).toHaveLength(played.size);
				for (const clubId of [m.fixture.homeClubId, m.fixture.awayClubId]) {
					for (const id of ids(squads.get(clubId))) {
						if (!played.has(id)) {
							expect(step.states.get(id)).toEqual(freshState());
						}
					}
				}
			}
		}
		expect(seen.yellow).toBeGreaterThan(0);
		expect(seen.red).toBeGreaterThan(0);
		expect(seen.injured).toBeGreaterThan(0);
		expect(seen.subs).toBeGreaterThan(0);
		expect(seen.full).toBeGreaterThan(0);
	});

	it("po meczu z zmiana za kontuzje zmiennik gra reszte meczu (issue #8)", () => {
		let found = 0;
		for (let seed = 1; seed <= 100; seed++) {
			const { squads, fixtures } = world();
			const step = simulateBackgroundStep(
				squads,
				new Map(),
				fixtures,
				createRng(seed),
			);
			for (const m of step.matches) {
				for (const side of ["home", "away"] as const) {
					const list = m.appearances[side];
					const injured = list.slice(0, 11).filter((a) => a.injured > 0);
					if (injured.length !== 1 || list.filter(leftEarly).length !== 1) {
						continue;
					}
					// One injured starter, no red card: a substitute fills his slot, 11 x 90 in total.
					if (list.length > 11) {
						found++;
						expect(total(list)).toBe(11 * 90);
					}
				}
			}
		}
		expect(found).toBeGreaterThan(0);
	});

	it("po dogrywce do 120 minut; bez dogrywki wystepy jak w lidze; prepareRound tak samo", () => {
		let extra = 0;
		let leftInExtraTime = 0;
		for (let seed = 1; seed <= 60; seed++) {
			const { squads, fixtures } = world();
			const run = (fx: typeof fixtures) =>
				simulateBackgroundStep(squads, new Map(), fx, createRng(seed)).matches;
			const league = run(fixtures);
			const cup = run(knockoutsOf(fixtures));
			for (const [i, m] of cup.entries()) {
				const end = m.extraTime ? 120 : 90;
				for (const side of ["home", "away"] as const) {
					const base = league[i]?.appearances[side];
					// Without extra time the appearances are those of the league match.
					if (!m.extraTime) expect(m.appearances[side]).toEqual(base);
					expect(total(m.appearances[side])).toBeLessThanOrEqual(11 * end);
					for (const a of m.appearances[side]) {
						expectMinutes(a, end);
						if (leftEarly(a) && a.minutes > 90) leftInExtraTime++;
					}
				}
				if (m.extraTime) extra++;
			}
			const round = prepareRound(
				squads,
				new Map(),
				knockoutsOf(fixtures),
				3,
				null,
				createRng(seed),
			);
			for (const m of round.background) {
				for (const a of [...m.appearances.home, ...m.appearances.away]) {
					expectMinutes(a, m.extraTime ? 120 : 90);
				}
			}
		}
		expect(extra).toBeGreaterThan(0);
		expect(leftInExtraTime).toBeGreaterThan(0);
	});

	/**
	 * Starters' appearances of 300 seeds of a step with a changed state model and no fatigue
	 * substitutions (a starter taken off early never shows his event), by match length.
	 */
	const exitsWith = (state: Partial<typeof STATE_MODEL>, knockout: boolean) => {
		const model = {
			...LIVE_MODEL,
			aiFatigueSubs: 0,
			state: { ...STATE_MODEL, ...state },
		};
		const out: { end: number; a: Appearance }[] = [];
		const { squads, fixtures } = world();
		for (let seed = 1; seed <= 300; seed++) {
			const { matches } = simulateBackgroundStep(
				squads,
				new Map(),
				knockout ? knockoutsOf(fixtures) : fixtures,
				createRng(seed),
				model,
			);
			for (const m of matches) {
				const end = m.extraTime ? 120 : 90;
				for (const a of [
					...m.appearances.home.slice(0, 11),
					...m.appearances.away.slice(0, 11),
				]) {
					out.push({ end, a });
				}
			}
		}
		return out;
	};
	const mean = (list: number[]) =>
		list.reduce((s, x) => s + x, 0) / list.length;

	it("kontuzja i czerwona kartka: minuta zejscia jak w meczu gracza (90 rownomiernie, takze w dogrywce)", () => {
		for (const [state, moderate] of [
			[
				{ injuryRate: 1, redBase: 0, yellowBase: 0 },
				{ injuryRate: 0.5, redBase: 0, yellowBase: 0 },
			],
			[
				{ injuryRate: 0, redBase: 10, yellowBase: 0 },
				{ injuryRate: 0, redBase: 0.3, yellowBase: 0 },
			],
		] as const) {
			// A starter leaves at the minute of his event, drawn uniformly over the 90 minutes.
			const in90 = exitsWith(state, false)
				.filter((x) => leftEarly(x.a))
				.map((x) => x.a.minutes);
			expect(Math.min(...in90)).toBe(1);
			expect(Math.max(...in90)).toBe(90);
			expect(Math.abs(mean(in90) - 45.5)).toBeLessThan(2);
			// Extra time draws events of its own: some starters still on the pitch leave in it.
			// Moderate rates there: a shootout needs a player left on the pitch.
			const in120 = exitsWith(moderate, true)
				.filter((x) => leftEarly(x.a) && x.end === 120)
				.map((x) => x.a.minutes);
			expect(Math.min(...in120)).toBe(1);
			expect(in120.every((m) => m <= 120)).toBe(true);
			expect(in120.some((m) => m > 90)).toBe(true);
		}
	});

	it("druga zolta pozniej niz pierwsza; z kontuzja liczy sie wczesniejsze zejscie", () => {
		const cards = { yellowBase: 10, secondYellowShare: 1, redBase: 0 };
		const of = (injuryRate: number) =>
			exitsWith({ ...cards, injuryRate }, false).filter(
				(x) => x.a.red === "second-yellow",
			);
		const dismissed = of(0).map((x) => x.a.minutes);
		expect(Math.min(...dismissed)).toBeGreaterThanOrEqual(2);
		expect(Math.max(...dismissed)).toBe(90);
		expect(mean(dismissed)).toBeGreaterThan(60);
		const both = of(1).map((x) => x.a.minutes);
		expect(mean(both)).toBeLessThan(mean(dismissed) - 10);
	});

	it("minuty zejsc deterministyczne dla tego samego rng", () => {
		const { squads, fixtures } = world();
		let early = 0;
		for (let seed = 1; seed <= 60; seed++) {
			const run = () =>
				simulateBackgroundStep(
					squads,
					new Map(),
					knockoutsOf(fixtures),
					createRng(seed),
				).matches.map((m) => m.appearances);
			const first = run();
			expect(run()).toEqual(first);
			early += first
				.flatMap((s) => [...s.home, ...s.away])
				.filter(leftEarly).length;
		}
		expect(early).toBeGreaterThan(0);
	});

	it("kolejka pucharowa w tle zapisana: wyniki, gole, kartki, stany i seed", () => {
		// Values recorded on the event engine (match-simulation p3, 2026-12-03), re-recorded after the
		// linear fitness and the fatigue-dependent injury hazard (lineup-subs-hints, 2026-12-06).
		const expected: string[] = [
			"483570220 | 1:0 [70h12] [2/1/none/0,17/1/none/0,22/1/none/0,24/0/none/3,25/0/none/1,31/0/none/24,40/1/none/0] | 1:0 [105h107] [88/1/none/0,90/0/none/3,91/1/none/0,92/1/none/0,105/1/none/0,89/1/none/0,107/1/none/0,119/1/none/0,116/1/none/0] | 12584 | 12 | 0 | 31 | 17.100000",
			"1741154427 | 1:3 [13a40,49a39,53h11,85a33] [10/1/none/0,17/1/none/0,25/1/none/0,40/0/none/1] | 1:0 [61h93] [90/1/none/0,106/1/none/0,110/1/none/0,112/0/none/24,114/1/none/0,128/1/none/0] | 12672 | 8 | 0 | 25 | 16.500000",
			"1308206673 | 1:2 [33a39,34h9,37a39] [10/1/none/0,12/0/none/6,24/0/none/4,25/0/none/1,31/0/none/1,33/1/none/6] | 1:0 [51h106] [105/1/none/0,113/1/none/0,114/1/none/0] | 12672 | 5 | 0 | 18 | 17.100000",
		];
		const actual = [22, 76, 148].map((seed) => {
			// Player event streams are keyed by player id: the pinned world has fixed ids.
			nextId = 100_000;
			const { squads, fixtures } = world();
			const first = squads.get(1)?.[0]?.playerId ?? 0;
			const round = prepareRound(
				squads,
				new Map(),
				knockoutsOf(fixtures),
				3,
				null,
				createRng(seed),
			);
			const matches = round.background.map((m) => {
				const goals = m.goals.map(
					(g) => `${g.minute}${g.side[0]}${(g.playerId ?? first) - first}`,
				);
				const events = [...m.appearances.home, ...m.appearances.away].flatMap(
					(a) =>
						a.yellow || leftEarly(a)
							? [`${a.playerId - first}/${+a.yellow}/${a.red}/${a.injured}`]
							: [],
				);
				const pens = m.penalties
					? ` p${m.penalties.home}:${m.penalties.away}`
					: "";
				return `${m.homeGoals}:${m.awayGoals}${pens} [${goals}] [${events}]`;
			});
			const states = [...round.states.values()];
			const sum = (of: (s: PlayerState) => number) =>
				states.reduce((n, s) => n + of(s), 0);
			return [
				round.seed,
				...matches,
				sum((s) => s.fitness),
				sum((s) => s.yellowCount),
				sum((s) => s.suspendedFor),
				sum((s) => s.injuredFor),
				sum((s) => Math.abs(s.form)).toFixed(6),
			].join(" | ");
		});
		expect(actual).toEqual(expected);
	});
});
