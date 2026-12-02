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

	it("strzelcy tla nie zmieniaja losowania: wyniki, minuty, stan i seed jak przed zapisem strzelcow", () => {
		// Values recorded on the code before scorers were drawn (2026-11-19).
		const expected = [
			{ seed: 77, live: 1880066949, bg: ["1:0 72h", "1:0 60h"], y: 15 },
			{ seed: 1234, live: 2081496080, bg: ["0:0 ", "1:1 15a,24h"], y: 11 },
		];
		for (const e of expected) {
			const { squads, fixtures } = world();
			const r = prepareRound(
				squads,
				new Map(),
				fixtures,
				3,
				null,
				createRng(e.seed),
			);
			expect(r.seed).toBe(e.live);
			expect(
				r.background.map(
					(b) =>
						`${b.homeGoals}:${b.awayGoals} ${b.goals.map((g) => `${g.minute}${g.side[0]}`).join(",")}`,
				),
			).toEqual(e.bg);
			const st = [...r.states.values()];
			expect(st.reduce((a, s) => a + s.fitness, 0)).toBe(12672);
			expect(
				st.reduce(
					(a, s) => a + s.yellowCount + s.suspendedFor + s.injuredFor,
					0,
				),
			).toBe(e.y);
		}
	});

	it("strzelec gola w tle z wyjsciowej jedenastki strzelajacej strony, deterministycznie", () => {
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
					const club =
						g.side === "home" ? b.fixture.homeClubId : b.fixture.awayClubId;
					const eleven = pickBestEleven(
						squads.get(club) ?? [],
						3,
						DEFAULT_TACTIC,
					)
						.filter((p) => p !== null)
						.map((p) => p.playerId);
					expect(eleven).toContain(g.playerId);
					// Goalkeepers never score (role weight 0).
					const gk = squads
						.get(club)
						?.find((p) => p.playerId === g.playerId)?.position;
					expect(gk).not.toBe("Goalkeeper");
				}
			}
		}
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
		// Background lineups played: their state moved on (fitness cost of a match).
		const bgStarter = squads.get(5)?.[0];
		expect(round.states.get(bgStarter?.playerId ?? 0)?.fitness).toBe(
			100 - STATE_MODEL.fitnessCost,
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

		// Background: club 1 plays 5-3-2, so its best bench defender plays and the 4th midfielder does not.
		const club1 = squads.get(1) ?? [];
		const defenders = club1.filter((p) => p.position === "Defender");
		const midfielders = club1.filter((p) => p.position === "Midfielder");
		const fifthDef = defenders[4];
		const fourthMid = midfielders[3];
		if (!fifthDef || !fourthMid) throw new Error();
		expect(round.states.get(fifthDef.playerId)?.fitness).toBe(
			100 - STATE_MODEL.fitnessCost,
		);
		expect(round.states.get(fourthMid.playerId)?.fitness).toBe(100);
		// Club 2 has no entry: DEFAULT_TACTIC (4-4-2), its 4th midfielder plays.
		const club2Mid = (squads.get(2) ?? []).filter(
			(p) => p.position === "Midfielder",
		)[3];
		expect(round.states.get(club2Mid?.playerId ?? 0)?.fitness).toBe(
			100 - STATE_MODEL.fitnessCost,
		);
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

	it("90 minut jak w lidze; remis to dogrywka (i ewentualnie karne) z wlasnego strumienia", () => {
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
				// Only the form depends on the final result.
				const result =
					m.penalties || m.homeGoals === m.awayGoals
						? 0
						: Math.sign(m.homeGoals - m.awayGoals);
				for (const [clubId, sign] of [
					[m.fixture.homeClubId, result],
					[m.fixture.awayClubId, 0 - result],
				] as const) {
					for (const id of ids(squads.get(clubId))) {
						const a = league.states.get(id);
						const b = cup.states.get(id);
						expect({ ...b, form: 0 }).toEqual({ ...a, form: 0 });
					}
					const starter = squads.get(clubId)?.[0]?.playerId ?? 0;
					const form = cup.states.get(starter)?.form ?? 0;
					// Fresh states: the club's first player starts.
					expect(Math.sign(form)).toBe(sign);
				}
				if (m.extraTime) extra++;
			}
		}
		expect(extra).toBeGreaterThan(0);
		expect(shootouts).toBeGreaterThan(0);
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
	/** Full `end` minutes without a red card or an injury, else an exit in 1..end. */
	const expectMinutes = (a: Appearance, end: number) => {
		if (!leftEarly(a)) {
			expect(a.minutes).toBe(end);
			return;
		}
		expect(Number.isInteger(a.minutes)).toBe(true);
		expect(a.minutes).toBeGreaterThanOrEqual(1);
		expect(a.minutes).toBeLessThanOrEqual(end);
	};

	it("jedenastki obu stron, 90 minut bez czerwonej i kontuzji; kartki i kontuzje zgodne ze stanem", () => {
		const seen = { yellow: 0, red: 0, injured: 0 };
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
					expect(list.map((a) => a.playerId)).toEqual(
						pickBestEleven(squads.get(clubId) ?? [], 3, DEFAULT_TACTIC).map(
							(p) => p?.playerId,
						),
					);
					for (const a of list) {
						expectMinutes(a, 90);
						const state = step.states.get(a.playerId);
						// From a fresh state: the match alone explains the counters.
						expect(state?.injuredFor).toBe(a.injured);
						expect(state?.yellowCount).toBe(
							a.yellow && a.red !== "second-yellow" ? 1 : 0,
						);
						expect((state?.suspendedFor ?? 0) > 0).toBe(a.red !== "none");
						if (a.yellow) seen.yellow++;
						if (a.red !== "none") seen.red++;
						if (a.injured > 0) seen.injured++;
					}
				}
				// Nobody outside the elevens has anything from the match.
				const played = new Set(
					[...m.appearances.home, ...m.appearances.away].map((a) => a.playerId),
				);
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
	});

	it("po dogrywce 120 minut, kartki i kontuzje jak po 90; prepareRound tak samo", () => {
		let extra = 0;
		let leftInExtraTime = 0;
		const withoutMinutes = (list: Appearance[] | undefined) =>
			list?.map(({ minutes: _minutes, ...a }) => a);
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
					expect(withoutMinutes(m.appearances[side])).toEqual(
						withoutMinutes(base),
					);
					// Without extra time the exits are those of the league match.
					if (!m.extraTime) expect(m.appearances[side]).toEqual(base);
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

	/** Appearances of 300 seeds of a knockout step with a changed state model, by match length. */
	const exitsWith = (state: Partial<typeof STATE_MODEL>) => {
		const model = { ...LIVE_MODEL, state: { ...STATE_MODEL, ...state } };
		const out: { end: number; a: Appearance }[] = [];
		const { squads, fixtures } = world();
		for (let seed = 1; seed <= 300; seed++) {
			const { matches } = simulateBackgroundStep(
				squads,
				new Map(),
				knockoutsOf(fixtures),
				createRng(seed),
				model,
			);
			for (const m of matches) {
				const end = m.extraTime ? 120 : 90;
				for (const a of [...m.appearances.home, ...m.appearances.away]) {
					out.push({ end, a });
				}
			}
		}
		return out;
	};
	const mean = (list: number[]) =>
		list.reduce((s, x) => s + x, 0) / list.length;

	it("kontuzja i czerwona kartka: minuta zejscia rownomiernie po calym meczu (90 i 120)", () => {
		for (const state of [
			{ injuryRate: 1, redBase: 0, yellowBase: 0 },
			{ injuryRate: 0, redBase: 10, yellowBase: 0 },
		]) {
			const exits = exitsWith(state).filter((x) => leftEarly(x.a));
			for (const end of [90, 120]) {
				const minutes = exits
					.filter((x) => x.end === end)
					.map((x) => x.a.minutes);
				expect(Math.min(...minutes)).toBe(1);
				expect(Math.max(...minutes)).toBe(end);
				expect(Math.abs(mean(minutes) - (end + 1) / 2)).toBeLessThan(2);
			}
		}
	});

	it("druga zolta pozniej niz pierwsza; z kontuzja liczy sie wczesniejsze zejscie", () => {
		const cards = { yellowBase: 10, secondYellowShare: 1, redBase: 0 };
		const of = (injuryRate: number) =>
			exitsWith({ ...cards, injuryRate }).filter(
				(x) => x.a.red === "second-yellow" && x.end === 90,
			);
		const dismissed = of(0).map((x) => x.a.minutes);
		expect(Math.min(...dismissed)).toBeGreaterThanOrEqual(2);
		expect(Math.max(...dismissed)).toBe(90);
		expect(mean(dismissed)).toBeGreaterThan(60);
		const both = of(1).map((x) => x.a.minutes);
		expect(mean(both)).toBeLessThan(mean(of(0).map((x) => x.a.minutes)) - 10);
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

	it("skracanie minut nie zmienia losowan: wyniki, gole, kartki, stany i seed jak przy pelnych minutach", () => {
		// Values recorded on the code before the minutes were shortened (HEAD 5ec1c8d).
		const expected: string[] = [
			"742770387 | 1:1 p4:5 [25h11,70a40] [5/1/none/0,9/1/none/0,10/0/none/1,22/1/none/0,24/1/second-yellow/0] | 0:2 [70a128,85a121] [91/0/none/5,92/1/none/0,93/1/none/0,97/1/none/0,100/1/none/0,120/1/straight/0,121/1/none/0,128/1/none/0] | 12672 | 10 | 4 | 6 | 6.600000",
			"241166174 | 1:0 [90h18] [24/1/none/0,26/1/none/1,31/1/second-yellow/1,39/1/none/0] | 2:2 p4:5 [65h106,66a128,81h100,89a115] [90/1/none/0,92/1/none/0,105/0/none/1,112/1/none/0,120/1/none/0,127/0/none/4] | 12672 | 7 | 1 | 7 | 6.600000",
			"1772813822 | 1:1 p3:4 [33h10,73a24] [4/1/none/0,11/1/none/0,12/1/none/0,24/0/none/1,27/1/none/0,31/0/straight/0,33/1/none/0,39/0/none/2] | 0:0 p12:11 [] [90/0/none/1,91/1/none/0,92/1/none/0,97/1/none/0,105/1/none/0,106/0/straight/0,114/0/none/13,120/1/none/14,121/1/none/0,128/0/none/4] | 12672 | 11 | 6 | 35 | 0.000000",
		];
		const actual = [22, 76, 148].map((seed) => {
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
