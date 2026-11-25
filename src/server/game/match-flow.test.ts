import { describe, expect, it } from "vitest";

import type { PlayerAttributes, Position } from "~/engine/attributes";
import { pointsOfWrite } from "~/engine/coach-points";
import { kickoffRatings, playLive } from "~/engine/live-match";
import { MATCH_MODEL } from "~/engine/match";
import { freshState, type PlayerState } from "~/engine/player-state";
import type { AppErrorData } from "~/server/app-error";
import { aiProposal, validateAvailability } from "./lineup";
import {
	ABANDON_AFTER_MINUTES,
	advanceMatch,
	aiTakeover,
	applyChange,
	exitMatch,
	type FlowFixture,
	finishRound,
	isAbandoned,
	type LiveMatchRow,
	matchView,
	nextPosition,
	numberGoals,
	previewFinish,
	type StartInput,
	startRound,
} from "./match-flow";
import { deltaOfClub, pointsInputOf } from "./ranking";

let nextId = 1;
const player = (
	clubId: number,
	position: Position,
	overall: number,
): PlayerAttributes => {
	const playerId = nextId++;
	return {
		playerId,
		name: `P${playerId}`,
		clubId,
		position,
		minutes: 2000,
		attack: 50,
		creativity: 50,
		defense: 50,
		goalkeeping: 50,
		discipline: 50,
		overall,
	};
};

/** 25 players: 3 GK, 8 DEF, 8 MID, 6 ATT. */
const squadOf = (clubId: number, base: number) => {
	const spec: [Position, number][] = [
		["Goalkeeper", 3],
		["Defender", 8],
		["Midfielder", 8],
		["Attacker", 6],
	];
	return spec.flatMap(([pos, n]) =>
		Array.from({ length: n }, (_, i) => player(clubId, pos, base - i)),
	);
};

const OWN = 1;
/** Competition season of the user's league in the test world. */
const CS = 1;
/** The user's league has 46 rounds in the plain test world: step = round. */
const TOTAL_ROUNDS = 46;

/**
 * 20 clubs, rounds `a` and `b` with 10 fixtures each (ids 100.. and 200..); the user's club 1 plays
 * club 2 at home in round `a`.
 */
const world = (a = 1, b = 2) => {
	const squads = new Map<number, PlayerAttributes[]>();
	for (let c = 1; c <= 20; c++) squads.set(c, squadOf(c, 60 + c));
	const fixtures: FlowFixture[] = [];
	for (let i = 0; i < 10; i++) {
		fixtures.push({
			fixtureId: 100 + i,
			round: a,
			homeClubId: 2 * i + 1,
			awayClubId: 2 * i + 2,
			competitionSeasonId: CS,
		});
		fixtures.push({
			fixtureId: 200 + i,
			round: b,
			homeClubId: 2 * i + 2,
			awayClubId: 2 * i + 1,
			competitionSeasonId: CS,
		});
	}
	const clubs = [...squads.keys()].map((clubId) => ({
		clubId,
		name: `Klub ${clubId}`,
	}));
	return { squads, fixtures, clubs };
};

const baseInput = (
	w: ReturnType<typeof world>,
	over: Partial<StartInput> = {},
): StartInput => ({
	gameId: 7,
	clubId: OWN,
	seasonNo: 1,
	step: 1,
	ownCompetitionSeasonId: CS,
	competitions: [
		{
			competitionSeasonId: CS,
			totalRounds: TOTAL_ROUNDS,
			matchModel: MATCH_MODEL,
		},
	],
	fixtures: w.fixtures,
	squads: w.squads,
	states: new Map(),
	lineup: null,
	existing: null,
	seed: 42,
	...over,
});

const started = (input: StartInput): LiveMatchRow => {
	const r = startRound(input);
	if (!r.ok) throw new Error(r.error.code);
	return r.row;
};

const atMinute = (row: LiveMatchRow, minute: number): LiveMatchRow => {
	const a = advanceMatch(row, minute);
	if (!a.ok) throw new Error(a.error.code);
	return { ...row, minute: a.minute, changes: a.changes };
};

const injured = (matches: number): PlayerState => ({
	...freshState(),
	injuredFor: matches,
});

const errorOf = (r: { ok: boolean; error?: AppErrorData }) =>
	r.ok ? null : (r.error ?? null);

describe("startRound: model meczu wersji sezonu (real-squad-calibration p4)", () => {
	it("zapisuje matchModel w setup, a mecze tla graja tym modelem", () => {
		const w = world();
		const fitted = { ...MATCH_MODEL, strengthBeta: 0.09, logBaseGoals: 0.4 };
		const base = started(baseInput(w));
		const row = started(
			baseInput(w, {
				competitions: [
					{
						competitionSeasonId: CS,
						totalRounds: TOTAL_ROUNDS,
						matchModel: fitted,
					},
				],
			}),
		);
		expect(base.setup.matchModel).toEqual(MATCH_MODEL);
		expect(row.setup.matchModel).toEqual(fitted);
		const goals = (r: LiveMatchRow) =>
			r.background.matches.map((m) => [m.homeGoals, m.awayGoals]);
		expect(goals(row)).not.toEqual(goals(base));
	});
});

describe("startRound", () => {
	it("bez zapisanego skladu: AI z dostepnych zawodnikow (kontuzjowany pominiety)", () => {
		const w = world();
		const own = w.squads.get(OWN) ?? [];
		const best = aiProposal(own, "4-4-2").starters;
		const star = best[0] ?? -1;
		const row = started(
			baseInput(w, { states: new Map([[star, injured(2)]]) }),
		);
		const ids = row.setup.home.eleven.map((p) => p?.playerId);
		expect(row.setup.userSide).toBe("home");
		expect(row.setup.home.clubId).toBe(OWN);
		expect(ids).toHaveLength(11);
		expect(ids.every((id) => id !== undefined)).toBe(true);
		expect(ids).not.toContain(star);
		expect(row.setup.home.bench.map((p) => p.playerId)).not.toContain(star);
		expect(row.status).toBe("live");
		expect(row.minute).toBe(0);
		expect(row.changes).toEqual([]);
		expect(row.background.matches).toHaveLength(9);
	});

	it("zapisany sklad z kontuzjowanym zawodnikiem -> blad z nazwiskiem i liczba meczow", () => {
		const w = world();
		const lineup = aiProposal(w.squads.get(OWN) ?? [], "4-4-2");
		const star = lineup.starters[3] ?? -1;
		const r = startRound(
			baseInput(w, { lineup, states: new Map([[star, injured(2)]]) }),
		);
		expect(errorOf(r)).toEqual({
			code: "playerUnavailable",
			params: {
				where: "starters",
				name: `P${star}`,
				reason: { code: "unavailableInjury", params: { n: 2 } },
			},
		});
	});

	it("zapisany sklad z pauzujacym na lawce -> blad", () => {
		const w = world();
		const lineup = aiProposal(w.squads.get(OWN) ?? [], "4-4-2");
		const sub = lineup.bench[0] ?? -1;
		const r = startRound(
			baseInput(w, {
				lineup,
				states: new Map([[sub, { ...freshState(), suspendedFor: 1 }]]),
			}),
		);
		expect(errorOf(r)).toEqual({
			code: "playerUnavailable",
			params: {
				where: "bench",
				name: `P${sub}`,
				reason: { code: "unavailableSuspension", params: { n: 1 } },
			},
		});
	});

	it("zapisany sklad trafia do meczu w kolejnosci slotow", () => {
		const w = world();
		const lineup = {
			...aiProposal(w.squads.get(OWN) ?? [], "4-3-3"),
			style: "attacking" as const,
		};
		const row = started(baseInput(w, { lineup }));
		expect(row.setup.home.tactic).toEqual({
			formation: "4-3-3",
			style: "attacking",
		});
		expect(row.setup.home.eleven.map((p) => p?.playerId)).toEqual(
			lineup.starters,
		);
		expect(row.setup.home.bench.map((p) => p.playerId)).toEqual(lineup.bench);
	});

	it("mecz juz trwa / brak meczu w kolejce -> blad; wiersz finished mozna nadpisac", () => {
		const w = world();
		expect(errorOf(startRound(baseInput(w, { existing: "live" })))).toEqual({
			code: "matchInProgress",
		});
		expect(errorOf(startRound(baseInput(w, { step: 3 })))).toEqual({
			code: "noOwnFixture",
		});
		expect(startRound(baseInput(w, { existing: "finished" })).ok).toBe(true);
	});

	it("jest deterministyczny dla seeda i przezywa zapis do jsonb", () => {
		const w = world();
		const a = started(baseInput(w));
		const b = started(baseInput(w));
		expect(a).toEqual(b);
		const stored = JSON.parse(JSON.stringify(a)) as LiveMatchRow;
		expect(matchView(atMinute(stored, 90), w.clubs, [])).toEqual(
			matchView(atMinute(a, 90), w.clubs, []),
		);
	});
});

describe("advanceMatch / applyChange", () => {
	it("zegar tylko do przodu, maks. 90", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 30);
		expect(row.minute).toBe(30);
		const back = advanceMatch(row, 10);
		expect(back.ok && back.minute).toBe(30);
		const over = advanceMatch(row, 500);
		expect(over.ok && over.minute).toBe(90);
		expect(errorOf(advanceMatch({ ...row, status: "finished" }, 40))).toEqual({
			code: "matchNotLive",
		});
	});

	it("zmiana gracza w biezacej minucie serwera, walidowana przez silnik", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 60);
		const out = row.setup.home.eleven[10]?.playerId ?? -1;
		const live = playLive(row.setup, row.seed, row.changes, 60);
		// A player still on the bench at 60' (bench[0] of the setup may already have come on
		// for an injured one, depending on player ids).
		const inId = live.sides.home.bench[0] ?? -1;
		const onPitch = live.onPitch.home.some((s) => s.playerId === out);
		const r = applyChange(row, { kind: "sub", out, in: inId });
		if (onPitch) {
			expect(r.ok).toBe(true);
			expect(r.ok && r.changes.at(-1)).toEqual({
				minute: 60,
				by: "player",
				kind: "sub",
				out,
				in: inId,
			});
		}
		const bad = applyChange(row, { kind: "sub", out: inId, in: out });
		expect(bad.ok).toBe(false);
		const tactic = applyChange(row, {
			kind: "tactic",
			formation: "4-3-3",
			style: "defensive",
		});
		expect(tactic.ok && tactic.changes.at(-1)?.minute).toBe(60);
		expect(
			applyChange(atMinute(row, 90), {
				kind: "tactic",
				formation: "4-3-3",
				style: "defensive",
			}).ok,
		).toBe(false);
	});

	it("kontuzja zawodnika gracza: advance dopisuje jawna zmiane AI w minucie kontuzji", () => {
		const w = world();
		let found = false;
		for (let seed = 1; seed <= 300 && !found; seed++) {
			const row = started(baseInput(w, { seed }));
			const timeline = playLive(row.setup, row.seed, [], 90);
			const injury = timeline.events.find(
				(e) => e.kind === "injury" && e.side === "home" && e.minute < 85,
			);
			if (!injury) continue;
			found = true;
			const paused = atMinute(row, injury.minute);
			expect(paused.changes).toEqual([]);
			const resumed = atMinute(paused, injury.minute + 1);
			expect(resumed.changes).toContainEqual(
				expect.objectContaining({
					minute: injury.minute,
					by: "ai",
					kind: "sub",
					out: injury.playerId,
				}),
			);
		}
		expect(found).toBe(true);
	});
});

describe("exitMatch / isAbandoned / aiTakeover", () => {
	it("wyjscie w 37': minuta 90 i jedno przejecie AI w 37'", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 37);
		const r = exitMatch(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.minute).toBe(90);
		const takeovers = r.changes.filter((c) => c.kind === "takeover");
		expect(takeovers).toEqual([{ minute: 37, by: "ai", kind: "takeover" }]);
		expect(aiTakeover(r.changes)).toBe(37);
		const finish = finishRound({
			...row,
			minute: r.minute,
			changes: r.changes,
		});
		expect(finish.ok).toBe(true);
	});

	it("wyjscie w 90': bez przejecia; poza live -> blad", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 90);
		const r = exitMatch(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.minute).toBe(90);
		expect(r.changes).toEqual(row.changes);
		expect(aiTakeover(r.changes)).toBeNull();
		expect(errorOf(exitMatch({ ...row, status: "finished" }))).toEqual({
			code: "matchNotLive",
		});
	});

	it("isAbandoned na granicy 30 minut", () => {
		expect(ABANDON_AFTER_MINUTES).toBe(30);
		const updatedAt = new Date(Date.UTC(2026, 10, 15, 12, 0, 0));
		const at = (m: number, s: number) =>
			new Date(updatedAt.getTime() + (m * 60 + s) * 1000);
		expect(isAbandoned(updatedAt, at(29, 59))).toBe(false);
		expect(isAbandoned(updatedAt, at(30, 0))).toBe(true);
		expect(isAbandoned(updatedAt, at(45, 0))).toBe(true);
	});

	it("aiTakeover: minuta przejecia albo null", () => {
		expect(aiTakeover([])).toBeNull();
		expect(
			aiTakeover([
				{ minute: 10, by: "player", kind: "sub", out: 1, in: 2 },
				{ minute: 55, by: "ai", kind: "takeover" },
			]),
		).toBe(55);
	});
});

describe("matchView", () => {
	it("tabela na zywo w 45' liczy biezace wyniki kolejki i wczesniejsze wyniki gry", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 45);
		const earlier = [
			{
				fixtureId: 1,
				homeClubId: 3,
				awayClubId: 4,
				homeGoals: 5,
				awayGoals: 0,
			},
		];
		const view = matchView(row, w.clubs, earlier);
		expect(view.minute).toBe(45);
		expect(view.others).toHaveLength(9);
		for (const o of view.others) {
			const m = row.background.matches.find((b) => b.fixtureId === o.fixtureId);
			const upTo = (m?.goals ?? []).filter((g) => g.minute <= 45);
			expect(o.homeGoals + o.awayGoals).toBe(upTo.length);
			expect(o.homeGoals).toBeLessThanOrEqual(m?.homeGoals ?? 0);
		}
		const played = view.table.map((t) => [t.clubId, t.played]);
		for (const [clubId, n] of played) {
			expect(n).toBe(clubId === 3 || clubId === 4 ? 2 : 1);
		}
		const live = playLive(row.setup, row.seed, row.changes, 45);
		expect(view.score).toEqual(live.score);
		for (const t of view.table) {
			expect(t.won + t.drawn + t.lost).toBe(t.played);
			expect(t.points).toBe(t.won * 3 + t.drawn);
		}
		expect(
			view.table.reduce((s, t) => s + t.goalsFor - t.goalsAgainst, 0),
		).toBe(0);
		expect(view.zones).toEqual([]);
		const withZones = matchView(row, w.clubs, earlier, 39);
		expect(withZones.zones).toHaveLength(w.clubs.length);
		expect(withZones.zones[0]).toBe("ucl");
		expect(withZones.table).toEqual(view.table);
		const goalsInTable = view.table.reduce((s, t) => s + t.goalsFor, 0);
		const current =
			live.score.home +
			live.score.away +
			view.others.reduce((s, o) => s + o.homeGoals + o.awayGoals, 0);
		expect(goalsInTable).toBe(current + 5);
		expect(view.home.slots).toHaveLength(11);
		expect(view.home.name).toBe("Klub 1");
		expect(
			view.events.every(
				(e, i, a) => i === 0 || (a[i - 1]?.minute ?? 0) >= e.minute,
			),
		).toBe(true);
	});
});

describe("finishRound", () => {
	it("przed 90' -> blad", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 89);
		expect(errorOf(finishRound(row))).toEqual({
			code: "matchStillRunning",
		});
	});

	it("zapisuje 10 wynikow kolejki i stan wszystkich zawodnikow kadr klubow, ktore graly", () => {
		const w = world();
		const own = w.squads.get(OWN) ?? [];
		const reserve = own.at(-1)?.playerId ?? -1;
		const row = atMinute(
			started(baseInput(w, { states: new Map([[reserve, injured(3)]]) })),
			90,
		);
		const r = finishRound(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 1, round: 1 });
		expect(r.next).toEqual({ seasonNo: 1, round: 2, seasonEnded: false });
		expect(r.results).toHaveLength(10);
		expect(new Set(r.results.map((x) => x.fixtureId)).size).toBe(10);
		const live = playLive(row.setup, row.seed, row.changes, 90);
		expect(r.results[0]).toEqual({
			fixtureId: 100,
			homeGoals: live.score.home,
			awayGoals: live.score.away,
		});

		const states = new Map(r.states.map((s) => [s.playerId, s.state]));
		const allPlayers = [...w.squads.values()].flat();
		expect(r.states).toHaveLength(allPlayers.length);
		for (const p of allPlayers) expect(states.has(p.playerId)).toBe(true);

		// Injured reserve outside the lineup: the injury counts down after the round.
		expect(states.get(reserve)?.injuredFor).toBe(2);

		// Players of the user's match lose fitness by minutes played; the rival too.
		for (const p of live.outcome?.players ?? []) {
			expect(states.get(p.playerId)).toEqual(p.state);
		}
		const rivalStarter = row.setup.away.eleven[0]?.playerId ?? -1;
		expect(states.get(rivalStarter)?.fitness).toBeLessThan(100);
		// Background club starters played a batch match (fitness - 12, recovered + 9 first).
		const bgStarter = row.background.states.find((s) => s.state.fitness < 100);
		expect(bgStarter).toBeDefined();
	});

	it("gole kolejki: tyle co wynik kazdego meczu, seq od 1, mecz gracza ze zdarzen, strzelcy z kadry", () => {
		// Several seeds so that the user's match and the background have goals.
		for (const seed of [1, 2, 3, 4, 5]) {
			const w = world();
			const row = atMinute(started(baseInput(w, { seed })), 90);
			const r = finishRound(row);
			if (!r.ok) throw new Error(r.error.code);
			for (const res of r.results) {
				const goals = r.goals.filter((g) => g.fixtureId === res.fixtureId);
				expect(goals).toHaveLength(res.homeGoals + res.awayGoals);
				expect(goals.filter((g) => g.side === "home")).toHaveLength(
					res.homeGoals,
				);
				expect(goals.map((g) => g.seq)).toEqual(goals.map((_, i) => i + 1));
				const match = row.background.matches.find(
					(m) => m.fixtureId === res.fixtureId,
				);
				const homeClub = match?.homeClubId ?? row.setup.home.clubId;
				const awayClub = match?.awayClubId ?? row.setup.away.clubId;
				for (const g of goals) {
					const club = g.side === "home" ? homeClub : awayClub;
					const squad = (w.squads.get(club) ?? []).map((p) => p.playerId);
					expect(g.playerId).not.toBeNull();
					expect(squad).toContain(g.playerId);
				}
			}
			const live = playLive(row.setup, row.seed, row.changes, 90);
			expect(
				r.goals
					.filter((g) => g.fixtureId === row.fixtureId)
					.map((g) => [g.minute, g.side, g.playerId]),
			).toEqual(
				live.events
					.filter((e) => e.kind === "goal")
					.map((e) => [e.minute, e.side, e.playerId]),
			);
		}
	});

	it("wiersz sprzed zapisu strzelcow (goals bez playerId): gole z playerId null", () => {
		const w = world();
		const row = atMinute(started(baseInput(w, { seed: 3 })), 90);
		const old = {
			...row,
			background: {
				...row.background,
				matches: row.background.matches.map((m) => ({
					...m,
					goals: m.goals.map(({ minute, side }) => ({ minute, side })),
				})),
			},
		};
		const r = finishRound(old);
		if (!r.ok) throw new Error(r.error.code);
		const bg = r.goals.filter((g) => g.fixtureId !== row.fixtureId);
		expect(bg.length).toBeGreaterThan(0);
		for (const g of bg) expect(g.playerId).toBeNull();
	});

	it("bez zmian kolejka 2 startuje ze stanem po kolejce 1", () => {
		const w = world();
		const r = finishRound(atMinute(started(baseInput(w)), 90));
		if (!r.ok) throw new Error(r.error.code);
		const states = new Map(r.states.map((s) => [s.playerId, s.state]));
		const next = startRound(
			baseInput(w, {
				seasonNo: r.next.seasonNo,
				step: r.next.round,
				states,
				existing: "finished",
			}),
		);
		expect(next.ok).toBe(true);
		expect(next.ok && next.row.setup.away.clubId).toBe(OWN);
		expect(next.ok && next.row.setup.userSide).toBe("away");
	});

	it("po kroku 46: nastepna pozycja to krok 1 kolejnego sezonu", () => {
		const w = world(45, 46);
		const row = atMinute(started(baseInput(w, { seasonNo: 3, step: 46 })), 90);
		expect(row.seasonNo).toBe(3);
		expect(row.round).toBe(46);
		const r = finishRound(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 3, round: 46 });
		expect(r.next).toEqual({ seasonNo: 4, round: 1, seasonEnded: true });
		expect(r.results).toHaveLength(10);
	});
});

describe("numberGoals", () => {
	it("po minucie, w tej samej minucie gospodarze pierwsi; brak playerId = null", () => {
		expect(
			numberGoals(7, [
				{ minute: 30, side: "away", playerId: 5 },
				{ minute: 12, side: "home" },
				{ minute: 30, side: "home", playerId: 3 },
			]),
		).toEqual([
			{ fixtureId: 7, seq: 1, minute: 12, side: "home", playerId: null },
			{ fixtureId: 7, seq: 2, minute: 30, side: "home", playerId: 3 },
			{ fixtureId: 7, seq: 3, minute: 30, side: "away", playerId: 5 },
		]);
	});
});

describe("nextPosition", () => {
	it("37 -> 38 tego samego sezonu", () => {
		expect(nextPosition({ seasonNo: 1, round: 37 }, 38)).toEqual({
			seasonNo: 1,
			round: 38,
			seasonEnded: false,
		});
	});

	it("38 -> 1. kolejka kolejnego sezonu", () => {
		expect(nextPosition({ seasonNo: 1, round: 38 }, 38)).toEqual({
			seasonNo: 2,
			round: 1,
			seasonEnded: true,
		});
	});

	it("1. kolejka sezonu 2 -> 2. kolejka sezonu 2", () => {
		expect(nextPosition({ seasonNo: 2, round: 1 }, 38)).toEqual({
			seasonNo: 2,
			round: 2,
			seasonEnded: false,
		});
	});
});

describe("validateAvailability", () => {
	it("odrzuca kontuzjowanego w skladzie", () => {
		const w = world();
		const squad = w.squads.get(OWN) ?? [];
		const lineup = aiProposal(squad, "4-4-2");
		const id = lineup.starters[5] ?? -1;
		expect(validateAvailability(lineup, squad, new Map())).toEqual({
			ok: true,
		});
		const r = validateAvailability(lineup, squad, new Map([[id, injured(5)]]));
		expect(errorOf(r)).toEqual({
			code: "playerUnavailable",
			params: {
				where: "starters",
				name: `P${id}`,
				reason: { code: "unavailableInjury", params: { n: 5 } },
			},
		});
	});
});

describe("krok swiata (career-world-l2 p3)", () => {
	/** Second league, 46 rounds: clubs 21-30, rounds 1 and 2 (ids 300.. and 400..). */
	const OTHER = 2;
	const twoLeagues = () => {
		// The user's league has 38 rounds: round 1 plays in step 2, so step 1 is a pause.
		const w = world(1, 2);
		for (let c = 21; c <= 30; c++) w.squads.set(c, squadOf(c, 55 + c - 20));
		for (let i = 0; i < 5; i++) {
			w.fixtures.push({
				fixtureId: 300 + i,
				round: 1,
				homeClubId: 21 + 2 * i,
				awayClubId: 22 + 2 * i,
				competitionSeasonId: OTHER,
			});
			w.fixtures.push({
				fixtureId: 400 + i,
				round: 2,
				homeClubId: 22 + 2 * i,
				awayClubId: 21 + 2 * i,
				competitionSeasonId: OTHER,
			});
			w.fixtures.push({
				fixtureId: 500 + i,
				round: 3,
				homeClubId: 21 + 2 * i,
				awayClubId: 24 + 2 * i,
				competitionSeasonId: OTHER,
			});
		}
		const input = baseInput(w, {
			competitions: [
				{ competitionSeasonId: CS, totalRounds: 38, matchModel: MATCH_MODEL },
				{
					competitionSeasonId: OTHER,
					totalRounds: 46,
					matchModel: { ...MATCH_MODEL, logBaseGoals: 0.2 },
				},
			],
		});
		return { w, input };
	};

	it("krok z pauza ligi gracza: tlo kroku 1, potem krok 2 z meczem gracza", () => {
		const { input } = twoLeagues();
		const row = started(input);
		expect(row.round).toBe(2);
		expect(row.setup.round).toBe(1);
		expect(row.setup.totalRounds).toBe(38);
		expect(row.fixtureId).toBe(100);
		expect(row.background.fromStep).toBe(1);
		const at = (step: number, cs: number) =>
			row.background.matches
				.filter((m) => m.step === step && m.competitionSeasonId === cs)
				.map((m) => m.fixtureId);
		expect(at(1, OTHER)).toEqual([300, 301, 302, 303, 304]);
		expect(at(1, CS)).toEqual([]);
		expect(at(2, OTHER)).toEqual([400, 401, 402, 403, 404]);
		expect(at(2, CS)).toHaveLength(9);
		// Round 3 of the other league is step 3: not played yet.
		expect(row.background.matches.some((m) => m.fixtureId >= 500)).toBe(false);
		// Clubs of the other league played twice: their starters lost fitness twice.
		const states = new Map(
			row.background.states.map((s) => [s.playerId, s.state]),
		);
		const starter = input.squads.get(21)?.[0]?.playerId ?? -1;
		expect(states.get(starter)?.fitness).toBeLessThan(100);
		expect(states.size).toBe(30 * 25);
	});

	it("finishRound z meczami kilku krokow: wszystkie wyniki, przesuniecie s -> t+1", () => {
		const { input } = twoLeagues();
		const row = atMinute(started(input), 90);
		const stored = JSON.parse(JSON.stringify(row)) as LiveMatchRow;
		const r = finishRound(stored);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.results).toHaveLength(1 + 9 + 10);
		expect(new Set(r.results.map((x) => x.fixtureId)).size).toBe(20);
		expect(r.results[0]?.fixtureId).toBe(100);
		for (const res of r.results) {
			expect(r.goals.filter((g) => g.fixtureId === res.fixtureId)).toHaveLength(
				res.homeGoals + res.awayGoals,
			);
		}
		expect(r.states).toHaveLength(30 * 25);
		expect(r.from).toEqual({ seasonNo: 1, round: 1 });
		expect(r.next).toEqual({ seasonNo: 1, round: 3, seasonEnded: false });
	});

	it("finishRound: mecze dla punktow trenerow w kolejnosci wynikow, z krokiem, ocenami i modelami", () => {
		const { input } = twoLeagues();
		const row = atMinute(started(input), 90);
		const stored = JSON.parse(JSON.stringify(row)) as LiveMatchRow;
		const r = finishRound(stored);
		if (!r.ok) throw new Error(r.error.code);
		expect(
			r.matches.map(({ fixtureId, homeGoals, awayGoals }) => ({
				fixtureId,
				homeGoals,
				awayGoals,
			})),
		).toEqual(r.results);
		expect(r.matches[0]).toEqual({
			fixtureId: row.fixtureId,
			competitionSeasonId: null,
			step: 2,
			homeClubId: OWN,
			awayClubId: 2,
			homeGoals: r.results[0]?.homeGoals,
			awayGoals: r.results[0]?.awayGoals,
			ratings: kickoffRatings(row.setup),
		});
		const { goals: _goals, ...first } = stored.background.matches[0] ?? {
			goals: [],
		};
		expect(r.matches[1]).toEqual(first);
		expect(r.matches[1]).toMatchObject({
			competitionSeasonId: OTHER,
			step: 1,
		});
		expect(r.matches.every((m) => m.ratings !== undefined)).toBe(true);
		expect(r.models?.[OTHER]?.logBaseGoals).toBe(0.2);
		expect(r.ownModel).toEqual(MATCH_MODEL);
	});

	it("podglad punktow gracza (sam jego mecz) = jego delta z calego zapisu", () => {
		const { w, input } = twoLeagues();
		const row = atMinute(started(input), 90);
		const stored = JSON.parse(JSON.stringify(row)) as LiveMatchRow;
		const finish = finishRound(stored);
		if (!finish.ok) throw new Error(finish.error.code);
		const seats = [...w.squads.keys()].map((clubId) => ({
			coach_id: 1000 + clubId,
			club_id: clubId,
			points: clubId * 137,
			competition_season_id: clubId <= 20 ? CS : OTHER,
			tier: clubId <= 20 ? 1 : 2,
		}));
		const whole = pointsInputOf(7, seats, finish);
		// Background matches of the earlier step moved points before the user's step.
		const written = pointsOfWrite(whole);
		expect(written.deltas.some((d) => d.step === 1 && d.delta !== 0)).toBe(
			true,
		);
		const view = matchView(stored, w.clubs, [], 39, CS);
		const preview = deltaOfClub(
			pointsInputOf(7, seats, previewFinish(stored, view.score)),
			OWN,
		);
		expect(preview).not.toBeNull();
		expect(preview).toBe(deltaOfClub(whole, OWN));
		expect(preview).toBe(
			written.deltas.find((d) => d.coachId === 1000 + OWN)?.delta,
		);
	});

	it("finishRound: wiersz sprzed punktow (bez ocen i modeli) -> mecze tla bez ratings", () => {
		const { input } = twoLeagues();
		const row = atMinute(started(input), 90);
		const { models: _models, ...background } = row.background;
		const old: LiveMatchRow = {
			...row,
			background: {
				...background,
				matches: background.matches.map(({ ratings: _ratings, ...m }) => m),
			},
		};
		const r = finishRound(old);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.models).toBeUndefined();
		expect(r.matches[0]?.ratings).toEqual(kickoffRatings(row.setup));
		expect(r.matches.slice(1).some((m) => "ratings" in m)).toBe(false);
	});

	it("deterministyczny, a dla jednego kroku bez pauzy zgodny z dawnym przebiegiem jednej ligi", () => {
		const { input } = twoLeagues();
		expect(started(input)).toEqual(started(input));
		// Step 2 of the 46-round league alone: one step, the same as before the world step.
		const w = world();
		const a = started(baseInput(w, { step: 2 }));
		expect(a.round).toBe(2);
		expect(a.background.fromStep).toBe(2);
		expect(a.background.matches.every((m) => m.step === 2)).toBe(true);
	});

	it("matchView: Pozostale mecze i tabela tylko z ligi gracza w biezacym kroku", () => {
		const { w, input } = twoLeagues();
		const row = atMinute(started(input), 90);
		const view = matchView(row, w.clubs, [], 39, CS);
		expect(view.others).toHaveLength(9);
		expect(
			view.others.every((o) => o.fixtureId >= 100 && o.fixtureId < 300),
		).toBe(true);
		expect(view.others.some((o) => o.home.name.startsWith("#"))).toBe(false);
		expect(view.table).toHaveLength(20);
		expect(view.table.every((t) => t.played === 1)).toBe(true);
		// Without the league filter: every match of the current step (both leagues).
		expect(matchView(row, w.clubs, []).others).toHaveLength(14);
	});

	it("rollover po kroku 46: liga 38 konczy w kroku 46, potem sezon+1 krok 1", () => {
		const w = world(37, 38);
		const row = atMinute(
			started(
				baseInput(w, {
					step: 46,
					competitions: [
						{
							competitionSeasonId: CS,
							totalRounds: 38,
							matchModel: MATCH_MODEL,
						},
					],
				}),
			),
			90,
		);
		// Round 38 of 38 is step 46 (round 37 is step 45).
		expect(row.round).toBe(46);
		expect(row.setup.round).toBe(38);
		const r = finishRound(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 1, round: 46 });
		expect(r.next).toEqual({ seasonNo: 2, round: 1, seasonEnded: true });
		expect(r.results).toHaveLength(10);
		expect(nextPosition({ seasonNo: 1, round: 45 })).toEqual({
			seasonNo: 1,
			round: 46,
			seasonEnded: false,
		});
	});
});
