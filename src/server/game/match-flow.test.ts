import { describe, expect, it } from "vitest";
import { flatValues } from "~/engine/__fixtures__/attribute-values";
import type { PlayerAttributes, Position } from "~/engine/attributes";
import { pointsOfWrite } from "~/engine/coach-points";
import { cupMatchKind, LEAGUE_CUP_ROUNDS } from "~/engine/league-cup";
import { endMinuteOf, kickoffRatings, playLive } from "~/engine/live-match";
import { simulateBackgroundStep } from "~/engine/live-round";
import { MATCH_MODEL } from "~/engine/match";
import { freshState, type PlayerState } from "~/engine/player-state";
import { createRng, hashString } from "~/engine/rng";
import { transitionWorld } from "~/engine/season-transition";
import {
	FORMATIONS,
	type FormationId,
	OUT_OF_POSITION_FACTOR,
	teamRatings,
} from "~/engine/tactics";
import {
	CALENDAR,
	COPA_DEL_REY_ID,
	LEAGUE_CUP_ID,
	WORLD_STEPS,
} from "~/engine/world-calendar";
import type { AppErrorData } from "~/server/app-error";
import { aiProposal, validateAvailability } from "./lineup";
import {
	ABANDON_AFTER_MINUTES,
	advanceMatch,
	aiTakeover,
	applyChange,
	endOfMatch,
	exitMatch,
	type FlowFixture,
	finishRound,
	formationStrengthOf,
	idleStep,
	isAbandoned,
	type LiveMatchRow,
	leagueFixturesByStep,
	matchView,
	nextPosition,
	numberGoals,
	playOtherCountries,
	playStage,
	possessionShares,
	previewFinish,
	type RoundAppearance,
	type RoundFinish,
	type SlotIds,
	STORED_STAT_KEYS,
	type StartInput,
	type StoredAppearance,
	startRound,
	statColumns,
} from "./match-flow";
import { deltaOfClub, pointsInputOf } from "./ranking";
import {
	finalMatchOf,
	type LeagueFixture,
	type MatchResult,
	type PlayoffMatch,
	type PlayoffResult,
	semiFinalMatches,
	transitionInputOf,
} from "./transition";

/**
 * One side of a background match (event engine): the eleven and the substitutes who came on, each
 * 1..`end` minutes, together at most 11 x `end`, exactly that without a red card or an injury.
 */
const expectBackgroundMinutes = (list: RoundAppearance[], end = 90) => {
	expect(list.length).toBeGreaterThanOrEqual(11);
	expect(list.length).toBeLessThanOrEqual(11 + 5);
	for (const a of list) {
		expect(a.minutes).toBeGreaterThanOrEqual(1);
		expect(a.minutes).toBeLessThanOrEqual(end);
	}
	const total = list.reduce((n, a) => n + a.minutes, 0);
	expect(total).toBeLessThanOrEqual(11 * end);
	if (list.every((a) => a.red === "none" && a.injured === 0)) {
		expect(total).toBe(11 * end);
	}
};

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
		values: flatValues(),
		heightCm: null,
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
/** Positions of the season (CALENDAR with the cup rounds): last league step, play-offs, end. */
const LAST = CALENDAR.positionOfLeagueStep(WORLD_STEPS);
const { semi1: S1, semi2: S2, final: FIN } = CALENDAR.PLAYOFF_POSITIONS;
const END = CALENDAR.SEASON_END_POSITION;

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
			country: "England",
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
						country: "England",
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

describe("matchView: narodowość", () => {
	it("bierze narodowosc z mapy po id (boisko i lawka), bez wpisu null", () => {
		const row = started(baseInput(world()));
		const plain = matchView(row, world().clubs, []);
		const starter = plain.home.slots[0]?.player?.playerId ?? -1;
		const sub = plain.home.bench[0]?.playerId ?? -1;
		const view = matchView(
			row,
			world().clubs,
			[],
			null,
			null,
			new Map(),
			false,
			new Map([
				[starter, "Poland"],
				[sub, "Spain"],
			]),
		);
		expect(view.home.slots[0]?.player?.nationality).toBe("Poland");
		expect(view.home.bench[0]?.nationality).toBe("Spain");
		expect(view.away.bench[0]?.nationality).toBeNull();
		expect(plain.home.bench[0]?.nationality).toBeNull();
	});
});

describe("matchView: formationPreview", () => {
	const formations = Object.keys(FORMATIONS) as FormationId[];
	const idsOf = (slots: { player: { playerId: number } | null }[]) =>
		slots.map((s) => s.player?.playerId ?? null);

	// The preview equals the slots the engine sets after the change at the same minute.
	const expectPreviewMatchesEngine = (row: LiveMatchRow) => {
		const w = world();
		const view = matchView(row, w.clubs, []);
		const mine = view.userSide ? view[view.userSide] : null;
		expect(mine).not.toBeNull();
		if (!mine || !view.formationPreview) throw new Error("no user side");
		expect(view.formationPreview[mine.tactic.formation]).toEqual(
			idsOf(mine.slots),
		);
		for (const f of formations) {
			if (f === mine.tactic.formation) continue;
			const r = applyChange(row, {
				kind: "tactic",
				formation: f,
				style: mine.tactic.style,
			});
			expect(r.ok).toBe(true);
			if (!r.ok) continue;
			const after = matchView({ ...row, changes: r.changes }, w.clubs, []);
			const side = after.userSide ? after[after.userSide] : null;
			expect(side?.tactic.formation).toBe(f);
			expect(view.formationPreview[f]).toEqual(idsOf(side?.slots ?? []));
		}
	};

	it("w trwajacym meczu = uklad, jaki ustawia silnik po zmianie formacji", () => {
		const w = world();
		for (const minute of [0, 30, 60]) {
			expectPreviewMatchesEngine(atMinute(started(baseInput(w)), minute));
		}
	});

	it("po zmianie formacji i podmianie, takze z pusta pozycja po czerwonej kartce", () => {
		const w = world();
		let sawGap = false;
		for (let seed = 1; seed <= 300 && !sawGap; seed++) {
			const row = started(baseInput(w, { seed }));
			const red = playLive(row.setup, row.seed, [], 90).events.find(
				(e) =>
					(e.kind === "red" || e.kind === "second-yellow") &&
					e.side === row.setup.userSide &&
					e.minute < 80,
			);
			if (!red) continue;
			sawGap = true;
			const at = atMinute(row, red.minute + 5);
			expectPreviewMatchesEngine(at);
			const view = matchView(at, w.clubs, []);
			const mine = view.userSide ? view[view.userSide] : null;
			expect(mine?.slots.some((s) => s.player === null)).toBe(true);
			// Another formation change first, then the preview of the rest.
			const other = formations.find((f) => f !== mine?.tactic.formation);
			const r = other
				? applyChange(at, {
						kind: "tactic",
						formation: other,
						style: "balanced",
					})
				: null;
			if (r?.ok) expectPreviewMatchesEngine({ ...at, changes: r.changes });
		}
		expect(sawGap).toBe(true);
	});

	it("bez strony gracza: null", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 30);
		const view = matchView(
			{ ...row, setup: { ...row.setup, userSide: null } },
			w.clubs,
			[],
		);
		expect(view.formationPreview).toBeNull();
		expect(view.formationStrength).toBeNull();
	});
});

describe("matchView: play-off stage", () => {
	const stageAt = (round: number, league: number, playout = false) => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 10);
		const view = matchView(
			{ ...row, round },
			w.clubs,
			[],
			league,
			null,
			new Map(),
			playout,
		);
		return [view.playoff, view.playoffStage];
	};

	it("by the country of the user's league; the play-out by its own name", () => {
		expect(stageAt(62, 40)).toEqual([false, null]);
		expect([63, 64, 65].map((p) => stageAt(p, 40)[1])).toEqual([
			"semi1",
			"semi2",
			"final",
		]);
		expect([62, 63, 64, 65].map((p) => stageAt(p, 141)[1])).toEqual([
			"semi1",
			"semi2",
			"final1",
			"final2",
		]);
		expect(stageAt(63, 875, true)).toEqual([true, "playout2"]);
	});
});

describe("matchView: formationStrength", () => {
	const formations = Object.keys(FORMATIONS) as FormationId[];

	it("biezaca formacja = teamRatings biezacych slotow z wartosciami na zywo", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 60);
		const side = row.setup.userSide;
		if (side === null) throw new Error("no user side");
		const live = playLive(row.setup, row.seed, row.changes, row.minute);
		const mine = live.sides[side];
		const team = row.setup[side];
		const players = new Map(
			[...team.eleven, ...team.bench].flatMap((p) =>
				p ? [[p.playerId, p] as const] : [],
			),
		);
		const values = new Map(
			mine.slots.flatMap((x) =>
				x.playerId === null ? [] : [[x.playerId, x.value] as const],
			),
		);
		const slotsOf = Object.fromEntries(
			formations.map((f) => [
				f,
				mine.slots.map((x) => ({ role: x.role, playerId: x.playerId })),
			]),
		) as Record<FormationId, SlotIds>;
		const strength = formationStrengthOf(
			slotsOf,
			players,
			values,
			mine.tactic.style,
		);
		const expected = teamRatings(
			mine.slots.map((x) => {
				const p = x.playerId === null ? undefined : players.get(x.playerId);
				return {
					role: x.role,
					player: p && x.playerId !== null ? { ...p, overall: x.value } : null,
				};
			}),
			mine.tactic,
		);
		expect(strength[mine.tactic.formation]).toEqual(expected);
		// Fatigue: live values are below the kick-off overall by minute 60.
		const kickoff = teamRatings(
			mine.slots.map((x) => ({
				role: x.role,
				player: x.playerId === null ? null : (players.get(x.playerId) ?? null),
			})),
			mine.tactic,
		);
		expect(expected.attack).toBeLessThan(kickoff.attack);

		const view = matchView(row, w.clubs, []);
		const shown = view.formationStrength?.[mine.tactic.formation];
		expect(shown?.attack).toBeCloseTo(expected.attack, 1);
		expect(shown?.defense).toBeCloseTo(expected.defense, 1);
		for (const f of formations) {
			expect(view.formationStrength?.[f]).toBeDefined();
		}
	});
});

describe("matchView: oceny, statystyki i zdarzenia", () => {
	it("kondycja = zywa kondycja (liveFitness), pozycja osobno; kartki z zdarzen", () => {
		// Ids of the test players come from a module counter: leave it as found (pinned tests depend on it).
		const savedId = nextId;
		try {
			const w = world();
			const row = atMinute(started(baseInput(w)), 90);
			const view = matchView(row, w.clubs, []);
			const live = playLive(row.setup, row.seed, row.changes, 90);
			for (const side of ["home", "away"] as const) {
				for (const s of view[side].slots) {
					if (!s.player) continue;
					const kickoff = row.setup.states[s.player.playerId]?.fitness ?? 100;
					expect(s.player.fitness).toBeLessThanOrEqual(kickoff);
					expect(s.condition).toBe(Math.round(s.player.fitness));
					expect([1, OUT_OF_POSITION_FACTOR]).toContain(s.positionFactor);
				}
				for (const e of live.events) {
					if (e.side !== side || e.playerId === null) continue;
					if (
						e.kind !== "yellow" &&
						e.kind !== "second-yellow" &&
						e.kind !== "red"
					)
						continue;
					const p = [
						...view[side].slots.flatMap((s) => (s.player ? [s.player] : [])),
						...view[side].left,
					].find((x) => x.playerId === e.playerId);
					expect(p?.cards.yellow || p?.cards.red).toBeTruthy();
				}
			}
		} finally {
			nextId = savedId;
		}
	});

	it("ocena null przed 10', potem z silnika", () => {
		const w = world();
		const row = started(baseInput(w));
		const early = matchView(atMinute(row, 9), w.clubs, []);
		for (const side of [early.home, early.away]) {
			for (const s of side.slots) {
				if (s.player) {
					expect(s.rating).toBeNull();
					expect(s.stats).not.toBeNull();
				}
			}
		}
		const at = atMinute(row, 30);
		const view = matchView(at, w.clubs, []);
		const live = playLive(at.setup, at.seed, at.changes, 30);
		for (const s of view.home.slots) {
			if (!s.player) continue;
			expect(s.rating).toBe(live.ratings[s.player.playerId] ?? null);
			expect(s.rating).not.toBeNull();
		}
	});

	it("zmieniony gracz zachowuje ocene i statystyki; strona = suma graczy", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 30);
		const live = playLive(row.setup, row.seed, row.changes, 30);
		const out = live.onPitch.home.find((s) => s.playerId !== null)?.playerId;
		const inId = live.sides.home.bench[0];
		if (out === undefined || out === null || inId === undefined) {
			throw new Error("no sub possible");
		}
		const changed = applyChange(row, { kind: "sub", out, in: inId });
		if (!changed.ok) throw new Error(changed.error.code);
		// Before the change (same minute): his statistics up to 30'.
		const at30 = matchView(row, w.clubs, []);
		const end = atMinute({ ...row, changes: changed.changes }, 90);
		const view = matchView(end, w.clubs, []);
		const gone = view.home.left.find((p) => p.playerId === out);
		const before = at30.home.slots.find((s) => s.player?.playerId === out);
		expect(gone).toBeDefined();
		// The change works from minute 31: his part ends at 30 (the result is not in a running match).
		const ended = playLive(end.setup, end.seed, end.changes, 90);
		expect(gone?.rating).toBe(ended.ratings[out]);
		expect(gone?.stats).toEqual(before?.stats);
		expect(gone?.rating).not.toBeNull();
		// While the match runs his rating no longer moves after he left.
		const leftAt = (minute: number) =>
			matchView(
				atMinute({ ...row, changes: changed.changes }, minute),
				w.clubs,
				[],
			).home.left.find((p) => p.playerId === out);
		expect(leftAt(60)).toEqual(leftAt(89));
		expect(leftAt(60)?.rating).not.toBeNull();
		expect(view.home.slots.some((s) => s.player?.playerId === inId)).toBe(true);

		for (const s of ["home", "away"] as const) {
			const side = view[s];
			const all = [
				...side.slots.flatMap((x) => (x.stats ? [x.stats] : [])),
				...side.left.map((p) => p.stats),
			];
			const sum = (key: "goals" | "shots" | "passes" | "passesOk" | "saves") =>
				all.reduce((n, x) => n + x[key], 0);
			expect(sum("goals")).toBe(view.score[s]);
			expect(sum("shots")).toBe(side.stats.shots);
			expect(sum("passes")).toBe(side.stats.passes);
			expect(sum("passesOk")).toBe(side.stats.passesOk);
			expect(sum("saves")).toBe(side.stats.saves);
			expect(side.stats).toMatchObject({
				shots: ended.stats[s].shots,
				shotsOn: ended.stats[s].shotsOn,
				keyPasses: ended.stats[s].keyPasses,
				tackles: ended.stats[s].tackles,
				fouls: ended.stats[s].fouls,
				yellow: ended.stats[s].yellow,
				red: ended.stats[s].red,
				saves: ended.stats[s].saves,
			});
			expect(side.stats.shotsOn).toBeLessThanOrEqual(side.stats.shots);
			expect(side.stats.passAccuracy).toBe(
				Math.round((100 * side.stats.passesOk) / side.stats.passes),
			);
		}
		// The sums of the saves above say something only with a save in the match.
		expect(view.home.stats.saves + view.away.stats.saves).toBeGreaterThan(0);
		expect(view.home.stats.possession + view.away.stats.possession).toBe(100);
		const passes = view.home.stats.passes + view.away.stats.passes;
		expect(view.home.stats.possession).toBe(
			Math.round((100 * view.home.stats.passes) / passes),
		);
	});

	it("impuls zmiennika w calych procentach, gasnie; wyjsciowi bez impulsu", () => {
		// Ids of the test players come from a module counter and key the random draws: pin them,
		// and leave the counter as found (pinned tests depend on it).
		const savedId = nextId;
		nextId = 1;
		try {
			const w = world();
			const row = atMinute(started(baseInput(w)), 30);
			const live = playLive(row.setup, row.seed, row.changes, 30);
			const out = live.onPitch.home.find((s) => s.playerId !== null)?.playerId;
			const inId = live.sides.home.bench[0];
			if (out === undefined || out === null || inId === undefined) {
				throw new Error("no sub possible");
			}
			const changed = applyChange(row, { kind: "sub", out, in: inId });
			if (!changed.ok) throw new Error(changed.error.code);
			const after = { ...row, changes: changed.changes };
			const slotsAt = (minute: number) =>
				matchView(atMinute(after, minute), w.clubs, []).home.slots;
			const boostOfIn = (minute: number) =>
				slotsAt(minute).find((s) => s.player?.playerId === inId)?.impulse;

			const entry = boostOfIn(30);
			expect(Number.isInteger(entry)).toBe(true);
			expect(entry).toBeGreaterThanOrEqual(5);
			expect(entry).toBeLessThanOrEqual(15);
			const starters = slotsAt(30).filter((s) => s.player?.playerId !== inId);
			expect(starters.map((s) => s.impulse)).toEqual(starters.map(() => null));
			expect(boostOfIn(46)).toBeNull();

			// A late substitute: the boost is still running at 90', but the finished match hides it.
			const late = atMinute(started(baseInput(w)), 88);
			const lateOut = playLive(
				late.setup,
				late.seed,
				late.changes,
				88,
			).onPitch.home.find((s) => s.playerId !== null)?.playerId;
			if (lateOut === undefined || lateOut === null) throw new Error("no out");
			const lateSub = applyChange(late, {
				kind: "sub",
				out: lateOut,
				in: inId,
			});
			if (!lateSub.ok) throw new Error(lateSub.error.code);
			const end = playLive(late.setup, late.seed, lateSub.changes, 90);
			expect(end.finished).toBe(true);
			expect(
				end.onPitch.home.find((s) => s.playerId === inId)?.impulse,
			).toBeGreaterThan(0);
			expect(
				matchView(
					atMinute({ ...late, changes: lateSub.changes }, 90),
					w.clubs,
					[],
				).home.slots.every((s) => s.impulse === null),
			).toBe(true);
		} finally {
			nextId = savedId;
		}
	});

	it("zdarzenia strzalow, bledow i goli z asysta i karnym, z nazwiskami", () => {
		const w = world();
		const seen = { shot: 0, error: 0, assist: 0, penalty: 0 };
		for (let seed = 1; seed <= 12; seed++) {
			const row = atMinute(started(baseInput(w, { seed })), 90);
			const view = matchView(row, w.clubs, []);
			const live = playLive(row.setup, row.seed, row.changes, 90);
			// Every engine event is in the feed (newest first).
			expect(view.events.map((e) => [e.minute, e.kind])).toEqual(
				[...live.events].reverse().map((e) => [e.minute, e.kind]),
			);
			const name = (id: number) =>
				[...row.setup.home.eleven, ...row.setup.home.bench]
					.concat(row.setup.away.eleven, row.setup.away.bench)
					.find((p) => p?.playerId === id)?.name;
			for (const e of view.events) {
				if (e.kind === "shot") {
					seen.shot++;
					expect(["saved", "off", "blocked"]).toContain(e.outcome);
					expect(e.playerName).toBe(name(e.playerId ?? -1));
					if (e.penalty) seen.penalty++;
				}
				if (e.kind === "error") {
					seen.error++;
					expect(e.playerName).toBe(name(e.playerId ?? -1));
				}
				if (e.kind === "goal") {
					if (e.penalty) {
						seen.penalty++;
						expect(e.assistPlayerId).toBeUndefined();
					}
					if (e.assistPlayerId !== undefined) {
						seen.assist++;
						expect(e.assistPlayerId).not.toBe(e.playerId);
						expect(e.assistName).toBe(name(e.assistPlayerId));
					}
				}
			}
			const goals = view.events.filter((e) => e.kind === "goal").length;
			expect(goals).toBe(view.score.home + view.score.away);
		}
		expect(seen.shot).toBeGreaterThan(0);
		expect(seen.assist).toBeGreaterThan(0);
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
		expect(r.next).toEqual({ seasonNo: 1, round: 2 });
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

	it("po kroku 46 (pozycja 53): nastepna pozycja to polfinaly (54) tego samego sezonu", () => {
		const w = world(45, 46);
		const row = atMinute(
			started(baseInput(w, { seasonNo: 3, step: LAST })),
			90,
		);
		expect(row.seasonNo).toBe(3);
		expect(row.round).toBe(LAST);
		const r = finishRound(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 3, round: LAST });
		expect(r.next).toEqual({ seasonNo: 3, round: S1 });
		expect(r.results).toHaveLength(10);
	});
});

describe("wystepy (board-objective p2)", () => {
	const minutesOf = (list: { minutes: number }[]) =>
		list.reduce((s, a) => s + a.minutes, 0);

	it("tlo: jedenastka i zmiennicy klubu w meczu, minuty do 11 x 90, kartki i kontuzje zgodne ze stanem", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 90);
		const stored = JSON.parse(JSON.stringify(row)) as LiveMatchRow;
		const r = finishRound(stored);
		if (!r.ok) throw new Error(r.error.code);
		const states = new Map(r.states.map((s) => [s.playerId, s.state]));
		for (const m of row.background.matches) {
			const rows = r.appearances.filter((a) => a.fixtureId === m.fixtureId);
			for (const clubId of [m.homeClubId, m.awayClubId]) {
				const side = rows.filter((a) => a.clubId === clubId);
				// The eleven and the substitutes who came on (issue #8).
				expectBackgroundMinutes(side);
				const squad = (w.squads.get(clubId) ?? []).map((p) => p.playerId);
				for (const a of side) {
					expect(squad).toContain(a.playerId);
					expect(a.step).toBe(m.step);
				}
			}
		}
		// Fresh states and one match each: the ledger explains the counters, the user's match too.
		for (const a of r.appearances) {
			expect(states.get(a.playerId)?.injuredFor).toBe(a.injured);
			expect(states.get(a.playerId)?.yellowCount).toBe(
				a.yellow && a.red !== "second-yellow" ? 1 : 0,
			);
		}
		expect(r.appearances.some((a) => a.yellow)).toBe(true);
		expect(r.appearances.some((a) => a.injured > 0)).toBe(true);
		const keys = r.appearances.map((a) => `${a.fixtureId}:${a.playerId}`);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("mecz gracza ze zmiana: minuty z meczu, 990 na strone bez czerwonych i luk", () => {
		const w = world();
		for (let seed = 1; seed <= 100; seed++) {
			let row = atMinute(started(baseInput(w, { seed })), 60);
			const live = playLive(row.setup, row.seed, row.changes, 60);
			const out = live.sides.home.slots[10]?.playerId ?? -1;
			const inId = live.sides.home.bench[0] ?? -1;
			const sub = applyChange(row, { kind: "sub", out, in: inId });
			if (!sub.ok) continue;
			row = atMinute({ ...row, changes: sub.changes }, 90);
			const full = playLive(row.setup, row.seed, row.changes, 90);
			// A red card or an injury in the last minutes can leave a slot empty.
			if (
				full.events.some((e) =>
					["red", "second-yellow", "injury"].includes(e.kind),
				)
			) {
				continue;
			}
			const r = finishRound(row);
			if (!r.ok) throw new Error(r.error.code);
			const own = r.appearances.filter((a) => a.fixtureId === row.fixtureId);
			expect(own).toEqual(
				full.outcome?.players.map(({ state: _state, stats, rating, ...p }) => ({
					...p,
					...statColumns(stats),
					rating: rating === null ? null : Math.round(rating * 10),
					fixtureId: row.fixtureId,
					step: row.round,
				})),
			);
			for (const clubId of [OWN, 2]) {
				expect(minutesOf(own.filter((a) => a.clubId === clubId))).toBe(11 * 90);
			}
			expect(own.find((a) => a.playerId === out)?.minutes).toBe(60);
			expect(own.find((a) => a.playerId === inId)?.minutes).toBe(30);
			return;
		}
		throw new Error("no seed with a clean match and a sub");
	});

	it("kilka krokow w jednym wierszu: wystepy kazdego meczu z jego krokiem", () => {
		const w = world(1, 2);
		// A 38-round league starts in step 2; step 1 holds round 1 of the 46-round one.
		for (let c = 21; c <= 24; c++) w.squads.set(c, squadOf(c, 70));
		for (const [fixtureId, round, home, away] of [
			[300, 1, 21, 22],
			[301, 1, 23, 24],
			[400, 2, 22, 21],
			[401, 2, 24, 23],
		] as const) {
			w.fixtures.push({
				fixtureId,
				round,
				homeClubId: home,
				awayClubId: away,
				competitionSeasonId: 2,
			});
		}
		const row = atMinute(
			started(
				baseInput(w, {
					competitions: [
						{
							competitionSeasonId: CS,
							country: "England",
							totalRounds: 38,
							matchModel: MATCH_MODEL,
						},
						{
							competitionSeasonId: 2,
							country: "England",
							totalRounds: 46,
							matchModel: MATCH_MODEL,
						},
					],
				}),
			),
			90,
		);
		const r = finishRound(JSON.parse(JSON.stringify(row)) as LiveMatchRow);
		if (!r.ok) throw new Error(r.error.code);
		const steps = (fixtureId: number) => [
			...new Set(
				r.appearances
					.filter((a) => a.fixtureId === fixtureId)
					.map((a) => a.step),
			),
		];
		expect([300, 301, 400, 401].map(steps)).toEqual([[1], [1], [2], [2]]);
		// Club 21 played twice: its eleven and substitutes in each match.
		const club = r.appearances.filter((a) => a.clubId === 21);
		for (const fixtureId of [300, 400]) {
			expectBackgroundMinutes(club.filter((a) => a.fixtureId === fixtureId));
		}
		expect(new Set(r.appearances.map((a) => a.fixtureId))).toEqual(
			new Set(r.results.map((x) => x.fixtureId)),
		);
	});
});

describe("numberGoals", () => {
	it("po minucie, w tej samej minucie gospodarze pierwsi; brak playerId = null", () => {
		const plain = { assistPlayerId: null, penalty: false };
		expect(
			numberGoals(7, [
				{ minute: 30, side: "away", playerId: 5 },
				{ minute: 12, side: "home" },
				{ minute: 30, side: "home", playerId: 3 },
			]),
		).toEqual([
			{
				fixtureId: 7,
				seq: 1,
				minute: 12,
				side: "home",
				playerId: null,
				...plain,
			},
			{ fixtureId: 7, seq: 2, minute: 30, side: "home", playerId: 3, ...plain },
			{ fixtureId: 7, seq: 3, minute: 30, side: "away", playerId: 5, ...plain },
		]);
	});

	it("asysta i karny przechodza do wiersza; brak pol (stary zapis) = bez asysty, nie karny", () => {
		expect(
			numberGoals(7, [
				{ minute: 80, side: "away", playerId: 5, penalty: true },
				{ minute: 20, side: "home", playerId: 3, assistPlayerId: 4 },
				{ minute: 50, side: "home", playerId: 3, assistPlayerId: null },
			]),
		).toEqual([
			{
				fixtureId: 7,
				seq: 1,
				minute: 20,
				side: "home",
				playerId: 3,
				assistPlayerId: 4,
				penalty: false,
			},
			{
				fixtureId: 7,
				seq: 2,
				minute: 50,
				side: "home",
				playerId: 3,
				assistPlayerId: null,
				penalty: false,
			},
			{
				fixtureId: 7,
				seq: 3,
				minute: 80,
				side: "away",
				playerId: 5,
				assistPlayerId: null,
				penalty: true,
			},
		]);
	});
});

describe("statystyki i oceny w wystepach (match-simulation p4)", () => {
	const goalsOf = (list: RoundAppearance[]) =>
		list.reduce((n, a) => n + (a.goals ?? 0), 0);

	it("tlo: krotka przez JSON wiersza do kolumn, gole graczy = wynik; mecz gracza: statystyki, oceny, asysty i karne", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 90);
		const stored = JSON.parse(JSON.stringify(row)) as LiveMatchRow;
		const r = finishRound(stored);
		if (!r.ok) throw new Error(r.error.code);
		for (const m of stored.background.matches) {
			const sides = stored.background.appearances[m.fixtureId];
			if (!sides) throw new Error(`no appearances of ${m.fixtureId}`);
			const rows = r.appearances.filter((a) => a.fixtureId === m.fixtureId);
			for (const [side, clubId, goals] of [
				["home", m.homeClubId, m.homeGoals],
				["away", m.awayClubId, m.awayGoals],
			] as const) {
				const tuples = sides[side];
				const list = rows.filter((a) => a.clubId === clubId);
				expect(list.map((a) => a.playerId)).toEqual(tuples.map((t) => t[0]));
				for (const [i, t] of tuples.entries()) {
					const a = list[i];
					expect(t).toHaveLength(7);
					expect(t[6]).toHaveLength(STORED_STAT_KEYS.length);
					expect(a?.rating).toBe(t[5]);
					for (const [k, key] of STORED_STAT_KEYS.entries()) {
						expect(a?.[key]).toBe(t[6]?.[k]);
					}
				}
				expect(goalsOf(list)).toBe(goals);
			}
			for (const a of rows) {
				if (a.rating === null) continue;
				expect(Number.isInteger(a.rating)).toBe(true);
				expect(a.rating).toBeGreaterThanOrEqual(30);
				expect(a.rating).toBeLessThanOrEqual(100);
			}
		}
		const live = playLive(row.setup, row.seed, row.changes, 90);
		const own = r.appearances.filter((a) => a.fixtureId === row.fixtureId);
		expect(own.every((a) => STORED_STAT_KEYS.every((k) => a[k] !== null))).toBe(
			true,
		);
		expect(goalsOf(own)).toBe(live.score.home + live.score.away);
		const goals = r.goals.filter((g) => g.fixtureId === row.fixtureId);
		expect(
			goals.map((g) => [
				g.minute,
				g.side,
				g.playerId,
				g.assistPlayerId,
				g.penalty,
			]),
		).toEqual(
			live.events
				.filter((e) => e.kind === "goal")
				.map((e) => [
					e.minute,
					e.side,
					e.playerId,
					e.assistPlayerId ?? null,
					e.penalty === true,
				])
				.sort(
					(a, b) =>
						Number(a[0]) - Number(b[0]) ||
						(a[1] === b[1] ? 0 : a[1] === "home" ? -1 : 1),
				),
		);
		// The background goals keep their assistant and penalty flag through the row.
		for (const m of stored.background.matches) {
			const written = r.goals.filter((g) => g.fixtureId === m.fixtureId);
			expect(written).toEqual(numberGoals(m.fixtureId, m.goals));
			expect(
				m.goals.every((g) => "assistPlayerId" in g && "penalty" in g),
			).toBe(true);
		}
	});

	it("stare krotki (5 pol) i stare gole bez asysty czytane jako null / nie karny", () => {
		const w = world();
		const row = atMinute(started(baseInput(w)), 90);
		const stored = JSON.parse(JSON.stringify(row)) as LiveMatchRow;
		const [first] = stored.background.matches;
		if (!first) throw new Error("no background match");
		const sides = stored.background.appearances[first.fixtureId];
		if (!sides) throw new Error("no appearances");
		const legacy = (list: StoredAppearance[]) =>
			list.map((t) => t.slice(0, 5) as StoredAppearance);
		const old: LiveMatchRow = {
			...stored,
			background: {
				...stored.background,
				matches: stored.background.matches.map((m) =>
					m === first
						? {
								...m,
								goals: m.goals.map(({ minute, side, playerId }) => ({
									minute,
									side,
									playerId,
								})),
							}
						: m,
				),
				appearances: {
					...stored.background.appearances,
					[first.fixtureId]: {
						home: legacy(sides.home),
						away: legacy(sides.away),
					},
				},
			},
		};
		const now = finishRound(stored);
		const then = finishRound(old);
		if (!now.ok || !then.ok) throw new Error("finish failed");
		const of = (x: typeof now, fixtureId: number) =>
			x.appearances.filter((a) => a.fixtureId === fixtureId);
		const nulls = Object.fromEntries(STORED_STAT_KEYS.map((k) => [k, null]));
		expect(of(then, first.fixtureId)).toEqual(
			of(now, first.fixtureId).map((a) => ({ ...a, ...nulls, rating: null })),
		);
		expect(
			then.goals
				.filter((g) => g.fixtureId === first.fixtureId)
				.every((g) => g.assistPlayerId === null && !g.penalty),
		).toBe(true);
		// Every other match reads as before.
		expect(
			then.appearances.filter((a) => a.fixtureId !== first.fixtureId),
		).toEqual(now.appearances.filter((a) => a.fixtureId !== first.fixtureId));
	});
});

describe("nextPosition", () => {
	it("kroki ligowe, puchar i barazy w tym samym sezonie: 1->2->3, 60->61->62->63->64->65->66", () => {
		expect(nextPosition({ seasonNo: 2, round: 1 })).toEqual({
			seasonNo: 2,
			round: 2,
		});
		for (const round of [2, 3, LAST - 1, LAST, S1, S2, FIN]) {
			expect(nextPosition({ seasonNo: 1, round })).toEqual({
				seasonNo: 1,
				round: round + 1,
			});
		}
	});

	it("66 = sezon zakonczony: pozycja nie idzie dalej", () => {
		expect(END).toBe(66);
		expect(nextPosition({ seasonNo: 1, round: END })).toEqual({
			seasonNo: 1,
			round: END,
		});
	});
});

describe("playoffRoundOf", () => {
	it("63->1, 64->2, 65->3, poza barazami null", () => {
		expect(
			[63, 64, 65].map((p) => CALENDAR.playoffRoundOf(p, "England")),
		).toEqual([1, 2, 3]);
		expect(
			[1, 3, LAST, END, 0, S1 + 0.5].map((p) =>
				CALENDAR.playoffRoundOf(p, "England"),
			),
		).toEqual([null, null, null, null, null, null]);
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
				{
					competitionSeasonId: CS,
					country: "England",
					totalRounds: 38,
					matchModel: MATCH_MODEL,
				},
				{
					competitionSeasonId: OTHER,
					country: "England",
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
		expect(r.next).toEqual({ seasonNo: 1, round: 3 });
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
			league_api_id: clubId <= 20 ? 39 : 40,
			tier: clubId <= 20 ? 1 : 2,
		}));
		const whole = pointsInputOf(7, stored.seasonNo, seats, finish);
		// Background matches of the earlier step moved points before the user's step.
		const written = pointsOfWrite(whole);
		expect(written.deltas.some((d) => d.step === 1 && d.delta !== 0)).toBe(
			true,
		);
		const view = matchView(stored, w.clubs, [], 39, CS);
		const preview = deltaOfClub(
			pointsInputOf(
				7,
				stored.seasonNo,
				seats,
				previewFinish(stored, view.score),
			),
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

	it("efekt trenera (coach-strength-effect p3): przesuniecia z wejscia w setupie i w ocenach zapisanych przy meczach", () => {
		const { input } = twoLeagues();
		// Non-zero for every club: the user +0.5, his rival -0.75, the rest by club id.
		const offsets = new Map(
			[...input.squads.keys()].map((c) => [
				c,
				c === OWN ? 0.5 : c === 2 ? -0.75 : (c % 5) / 10 - 0.2 || 0.05,
			]),
		);
		const plain = started(input);
		const row = started({ ...input, ratingOffsets: offsets });
		expect(row.setup.home.ratingOffset).toBe(0.5);
		expect(row.setup.away.ratingOffset).toBe(-0.75);
		expect(plain.setup.home.ratingOffset).toBeUndefined();
		const plainKickoff = kickoffRatings(plain.setup);
		const kickoff = kickoffRatings(row.setup);
		expect(kickoff.home.attack).toBeCloseTo(plainKickoff.home.attack + 0.5);
		expect(kickoff.away.defense).toBeCloseTo(plainKickoff.away.defense - 0.75);
		// Step 1 is played from the same states: its stored ratings move by exactly the offset.
		const step1 = row.background.matches.filter((m) => m.step === 1);
		expect(step1.length).toBeGreaterThan(0);
		for (const m of step1) {
			const before = plain.background.matches.find(
				(x) => x.fixtureId === m.fixtureId,
			);
			const home = offsets.get(m.homeClubId) ?? 0;
			const away = offsets.get(m.awayClubId) ?? 0;
			expect(m.ratings?.home.attack).toBeCloseTo(
				(before?.ratings?.home.attack ?? Number.NaN) + home,
			);
			expect(m.ratings?.home.defense).toBeCloseTo(
				(before?.ratings?.home.defense ?? Number.NaN) + home,
			);
			expect(m.ratings?.away.attack).toBeCloseTo(
				(before?.ratings?.away.attack ?? Number.NaN) + away,
			);
			expect(m.ratings?.away.defense).toBeCloseTo(
				(before?.ratings?.away.defense ?? Number.NaN) + away,
			);
		}
		// The coach points read the user's ratings after the shift, from the stored setup.
		const stored = JSON.parse(
			JSON.stringify(atMinute(row, 90)),
		) as LiveMatchRow;
		const r = finishRound(stored);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.matches[0]?.ratings).toEqual(kickoffRatings(stored.setup));
		expect(r.matches[0]?.ratings).toEqual(kickoff);
		// A row stored before the coach points (no ratings, no models): the user's from the setup.
		const { models: _models, ...background } = stored.background;
		const oldRow: LiveMatchRow = {
			...stored,
			background: {
				...background,
				matches: background.matches.map(({ ratings: _x, ...m }) => m),
			},
		};
		const fromOld = finishRound(oldRow);
		if (!fromOld.ok) throw new Error(fromOld.error.code);
		expect(fromOld.matches[0]?.ratings).toEqual(kickoff);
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

	it("po kroku 46: liga 38 konczy w kroku 46 (pozycja 53), potem barazy w tym samym sezonie", () => {
		const w = world(37, 38);
		const row = atMinute(
			started(
				baseInput(w, {
					step: LAST,
					competitions: [
						{
							competitionSeasonId: CS,
							country: "England",
							totalRounds: 38,
							matchModel: MATCH_MODEL,
						},
					],
				}),
			),
			90,
		);
		// Round 38 of 38 is step 46 (round 37 is step 45).
		expect(row.round).toBe(LAST);
		expect(row.setup.round).toBe(38);
		const r = finishRound(row);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 1, round: LAST });
		expect(r.next).toEqual({ seasonNo: 1, round: S1 });
		expect(r.results).toHaveLength(10);
	});
});

describe("barazy: startRound / playStage (season-transition p5)", () => {
	/** Play-off competition of the user's league (tier of clubs 1-4) and of another one (21-24). */
	const PO = 11;
	const PO_OTHER = 12;
	const ties: [number, number, number][] = [
		// fixture id, home, away (first legs)
		[1000, 1, 2],
		[1001, 3, 4],
		[1100, 21, 22],
		[1101, 23, 24],
	];
	const playoffWorld = () => {
		const w = world(45, 46);
		for (let c = 21; c <= 24; c++) w.squads.set(c, squadOf(c, 70));
		const fixtures: FlowFixture[] = [...w.fixtures];
		for (const [fixtureId, home, away] of ties) {
			const competitionSeasonId = home < 20 ? PO : PO_OTHER;
			fixtures.push(
				{
					fixtureId,
					round: 1,
					homeClubId: home,
					awayClubId: away,
					competitionSeasonId,
				},
				{
					fixtureId: fixtureId + 10,
					round: 2,
					homeClubId: away,
					awayClubId: home,
					competitionSeasonId,
				},
			);
		}
		fixtures.push({
			fixtureId: 1200,
			round: 3,
			homeClubId: 1,
			awayClubId: 3,
			competitionSeasonId: PO,
		});
		return { ...w, fixtures };
	};
	/** First legs 2:0 for the home club of every tie. */
	const firstLegs = ties.map(([fixtureId]) => ({
		fixtureId,
		homeGoals: 2,
		awayGoals: 0,
	}));
	const input = (step: number, over: Partial<StartInput> = {}) =>
		baseInput(playoffWorld(), {
			step,
			playoffs: [PO, PO_OTHER].map((competitionSeasonId) => ({
				competitionSeasonId,
				country: "England",
				totalRounds: 3,
				matchModel: MATCH_MODEL,
			})),
			playoffResults: firstLegs,
			...over,
		});

	it("semi1 (54): tylko mecze 1. kolejki barazy, mecz gracza bez dogrywki", () => {
		const row = started(input(S1));
		expect(row.round).toBe(S1);
		expect(row.background.fromStep).toBe(S1);
		expect(row.fixtureId).toBe(1000);
		expect(row.setup.round).toBe(1);
		expect(row.setup.totalRounds).toBe(3);
		expect(row.setup.knockout).toBeUndefined();
		expect(row.setup.matchModel).toEqual(MATCH_MODEL);
		expect(row.background.matches.map((m) => [m.fixtureId, m.step])).toEqual([
			[1001, S1],
			[1100, S1],
			[1101, S1],
		]);
		// Only the clubs of the step: 8 clubs of 25 players.
		expect(row.background.states).toHaveLength(8 * 25);
		expect(endOfMatch(row)).toBe(90);
		expect(atMinute(row, 120).minute).toBe(90);
		// The other tie of the user's play-off; the league table does not count play-off matches.
		const view = matchView(atMinute(row, 90), playoffWorld().clubs, [], 40, PO);
		expect(view.others.map((o) => o.fixtureId)).toEqual([1001]);
		expect(view.table.every((t) => t.played === 0)).toBe(true);
	});

	it("inne mecze: dogrywka i karne tla dopiero gdy zegar dojdzie do 120", () => {
		for (let seed = 1; seed <= 300; seed++) {
			const row = started(input(S2, { seed }));
			if (atMinute(row, 120).minute !== 120) continue;
			const other = row.background.matches[0];
			if (!other) throw new Error("fixture");
			const patched: LiveMatchRow = {
				...row,
				background: {
					...row.background,
					matches: [
						{ ...other, extraTime: true, penalties: { home: 4, away: 2 } },
						...row.background.matches.slice(1),
					],
				},
			};
			const clubs = playoffWorld().clubs;
			const early = matchView(atMinute(patched, 90), clubs, [], 40, PO);
			expect(early.playoff).toBe(true);
			expect(early.others.every((o) => o.extraTime === undefined)).toBe(true);
			expect(early.others.every((o) => o.penalties === undefined)).toBe(true);
			const end = matchView(atMinute(patched, 120), clubs, [], 40, PO);
			const marked = end.others.find((o) => o.fixtureId === other.fixtureId);
			expect(marked?.extraTime).toBe(true);
			expect(marked?.penalties).toEqual({ home: 4, away: 2 });
			return;
		}
		throw new Error("no seed with extra time");
	});

	it("inne mecze: po koncu meczu gracza w 90' pelny wynik meczu z dogrywka", () => {
		for (let seed = 1; seed <= 300; seed++) {
			const row = started(input(S2, { seed }));
			const done = atMinute(row, 120);
			if (done.minute !== 90) continue;
			const other = row.background.matches[0];
			if (!other) throw new Error("fixture");
			const patched: LiveMatchRow = {
				...row,
				background: {
					...row.background,
					matches: [
						{
							...other,
							extraTime: true,
							penalties: { home: 4, away: 2 },
							goals: [{ minute: 105, side: "home", playerId: null }],
						},
						...row.background.matches.slice(1),
					],
				},
			};
			const clubs = playoffWorld().clubs;
			const shownAt = (minute: number) =>
				matchView(atMinute(patched, minute), clubs, [], 40, PO).others.find(
					(o) => o.fixtureId === other.fixtureId,
				);
			expect(shownAt(89)).toMatchObject({ homeGoals: 0 });
			expect(shownAt(89)?.extraTime).toBeUndefined();
			expect(shownAt(90)).toMatchObject({
				homeGoals: 1,
				extraTime: true,
				penalties: { home: 4, away: 2 },
			});
			return;
		}
		throw new Error("no seed ending at 90");
	});

	it("rewanz: pierwszy mecz z wyniku, koniec 90 albo 120, finishRound dopiero na koncu", () => {
		const ends = new Set<number>();
		for (let seed = 1; seed <= 200 && ends.size < 2; seed++) {
			const row = started(input(S2, { seed }));
			expect(row.fixtureId).toBe(1010);
			// Home of the second leg is club 2, which lost the first one 2:0.
			expect(row.setup.knockout).toEqual({ firstLeg: { home: 0, away: 2 } });
			const at90 = playLive(row.setup, row.seed, [], 90);
			const end = endMinuteOf(row.setup, at90.score);
			ends.add(end);
			const done = atMinute(row, 120);
			expect(done.minute).toBe(endOfMatch(done));
			if (done.minute === 120) {
				expect(errorOf(finishRound({ ...done, minute: 90 }))).toEqual({
					code: "matchStillRunning",
				});
			}
			const r = finishRound(done);
			if (!r.ok) throw new Error(r.error.code);
			expect(r.next).toEqual({ seasonNo: 1, round: FIN });
			expect(r.results[0]?.extraTime ?? false).toBe(done.minute === 120);
		}
		expect([...ends].sort((a, b) => a - b)).toEqual([90, 120]);
	});

	it("final: neutralny model dla meczu i punktow, dogrywka i karne zapisane do 120'", () => {
		let pens = false;
		for (let seed = 1; seed <= 300 && !pens; seed++) {
			const row = started(input(FIN, { seed }));
			expect(row.setup.knockout).toEqual({ neutral: true });
			expect(row.setup.matchModel?.homeAdvantage).toBe(0);
			expect(row.background.models?.[PO]?.homeAdvantage).toBe(0);
			const done = atMinute(row, 120);
			const r = finishRound(done);
			if (!r.ok) throw new Error(r.error.code);
			expect(r.next).toEqual({ seasonNo: 1, round: END });
			expect(r.ownModel?.homeAdvantage).toBe(0);
			const own = r.results[0];
			if (own?.homePens === undefined) continue;
			pens = true;
			expect(own.extraTime).toBe(true);
			expect(own.homeGoals).toBe(own.awayGoals);
			expect(own.homePens).not.toBe(own.awayPens);
			expect(r.matches[0]?.penalties).toEqual({
				home: own.homePens,
				away: own.awayPens,
			});
			expect(r.goals.filter((g) => g.fixtureId === row.fixtureId)).toHaveLength(
				own.homeGoals + own.awayGoals,
			);
		}
		expect(pens).toBe(true);
	});

	it("wyjscie w meczu barazowym: koniec meczu 90 albo 120 i jedno przejecie AI", () => {
		for (let seed = 1; seed <= 40; seed++) {
			const row = atMinute(started(input(FIN, { seed })), 37);
			const r = exitMatch(row);
			if (!r.ok) throw new Error(r.error.code);
			const done = { ...row, minute: r.minute, changes: r.changes };
			expect(r.minute).toBe(endOfMatch(done));
			expect(r.changes.filter((c) => c.kind === "takeover")).toHaveLength(1);
			expect(finishRound(done).ok).toBe(true);
		}
	});

	it("matchView of a second leg: aggregate of the shown minute, end known from 90", () => {
		const ends = new Set<number>();
		for (let seed = 1; seed <= 200 && ends.size < 2; seed++) {
			const row = started(input(S2, { seed }));
			const clubs = playoffWorld().clubs;
			const early = matchView(atMinute(row, 89), clubs, []);
			// Before minute 90 nothing tells whether extra time follows.
			expect(early.endMinute).toBe(90);
			expect(early.finished).toBe(false);
			expect(early.penalties).toBeUndefined();
			expect(early.neutral).toBe(false);
			expect(early.aggregate).toEqual({
				home: early.score.home,
				away: early.score.away + 2,
			});
			const at90 = matchView(atMinute(row, 90), clubs, []);
			expect(at90.endMinute).toBe(endOfMatch(atMinute(row, 90)));
			expect(at90.finished).toBe(at90.endMinute === 90);
			expect(at90.events.every((e) => e.minute <= 90)).toBe(true);
			ends.add(at90.endMinute);
		}
		expect([...ends].sort((a, b) => a - b)).toEqual([90, 120]);
	});

	it("matchView of a final: shootout kicks only at 120', neutral pitch, no aggregate", () => {
		let pens = false;
		for (let seed = 1; seed <= 300 && !pens; seed++) {
			const row = started(input(FIN, { seed }));
			const clubs = playoffWorld().clubs;
			const done = atMinute(row, 120);
			const view = matchView(done, clubs, []);
			if (!view.penalties) continue;
			pens = true;
			const before = matchView(atMinute(row, 119), clubs, []);
			expect(before.endMinute).toBe(120);
			expect(before.penalties).toBeUndefined();
			expect(before.events.some((e) => e.kind === "penalty")).toBe(false);
			expect(view.neutral).toBe(true);
			expect(view.aggregate).toBeUndefined();
			expect(view.endMinute).toBe(120);
			expect(view.finished).toBe(true);
			const { home, away, kicks } = view.penalties;
			const scored = (side: "home" | "away") =>
				kicks.filter((k) => k.side === side && k.scored).length;
			expect([scored("home"), scored("away")]).toEqual([home, away]);
			expect(kicks.every((k) => k.playerName !== null)).toBe(true);
			// The feed carries the same kicks (newest first) with their outcome.
			const feed = view.events.filter((e) => e.kind === "penalty").reverse();
			expect(feed.map((e) => [e.side, e.scored])).toEqual(
				kicks.map((k) => [k.side, k.scored]),
			);
			expect(feed.at(-1)?.penalties).toEqual({ home, away });
			// Opened again later: the same shootout.
			expect(matchView(done, clubs, []).penalties).toEqual(view.penalties);
		}
		expect(pens).toBe(true);
	});

	it("koniec sezonu (57) i gracz bez meczu w etapie: startRound noOwnFixture", () => {
		expect(errorOf(startRound(input(END)))).toEqual({ code: "noOwnFixture" });
		expect(errorOf(startRound(input(S1, { clubId: 9 })))).toEqual({
			code: "noOwnFixture",
		});
	});

	it("playStage: wszystkie mecze etapu w tle, zapis jednym krokiem", () => {
		const data = input(S2, { clubId: 9 });
		const r = playStage(data);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 1, round: S2 });
		expect(r.next).toEqual({ seasonNo: 1, round: FIN });
		expect(r.results.map((x) => x.fixtureId)).toEqual([1010, 1011, 1110, 1111]);
		expect(r.matches.every((m) => m.step === S2)).toBe(true);
		expect(r.states).toHaveLength(8 * 25);
		expect(r.played).toEqual([]);
		expect(r.ownModel).toBeUndefined();
		for (const x of r.matches) {
			const rows = r.appearances.filter((a) => a.fixtureId === x.fixtureId);
			expect(rows.every((a) => a.step === S2)).toBe(true);
			for (const clubId of [x.homeClubId, x.awayClubId]) {
				const side = rows.filter((a) => a.clubId === clubId);
				const extra = r.results.find(
					(y) => y.fixtureId === x.fixtureId,
				)?.extraTime;
				expectBackgroundMinutes(side, extra ? 120 : 90);
			}
		}
		for (const x of r.results) {
			expect(r.goals.filter((g) => g.fixtureId === x.fixtureId)).toHaveLength(
				x.homeGoals + x.awayGoals,
			);
		}
		expect(playStage(data)).toEqual(r);
		const final = playStage(input(FIN, { clubId: 9 }));
		expect(final.ok && final.models?.[PO]?.homeAdvantage).toBe(0);
	});

	it("efekt trenera (coach-strength-effect p3): barazy z przesunieciami w meczu gracza i w tle playStage", () => {
		const offsets = new Map([
			[1, 0.5],
			[2, -0.5],
			[3, 0.3],
			[4, -0.3],
			[21, 0.25],
			[22, -0.25],
			[23, 0.1],
			[24, -0.1],
		]);
		const row = started(input(S1, { ratingOffsets: offsets }));
		expect(row.setup.home.ratingOffset).toBe(0.5);
		expect(row.setup.away.ratingOffset).toBe(-0.5);
		const plainRow = started(input(S1));
		for (const m of row.background.matches) {
			const before = plainRow.background.matches.find(
				(x) => x.fixtureId === m.fixtureId,
			);
			expect(m.ratings?.home.attack).toBeCloseTo(
				(before?.ratings?.home.attack ?? Number.NaN) +
					(offsets.get(m.homeClubId) ?? 0),
			);
		}
		const shiftedStage = playStage(
			input(S2, { clubId: 9, ratingOffsets: offsets }),
		);
		const plainStage = playStage(input(S2, { clubId: 9 }));
		if (!shiftedStage.ok || !plainStage.ok) throw new Error("playStage");
		expect(shiftedStage.matches).toHaveLength(4);
		for (const m of shiftedStage.matches) {
			const before = plainStage.matches.find(
				(x) => x.fixtureId === m.fixtureId,
			);
			expect(m.ratings?.away.defense).toBeCloseTo(
				(before?.ratings?.away.defense ?? Number.NaN) +
					(offsets.get(m.awayClubId) ?? 0),
			);
		}
	});

	it("playStage: inna pozycja niz widziana przez gracza -> roundMoved", () => {
		const data = input(S2, { clubId: 9 });
		expect(playStage(data, { seasonNo: 1, round: S2 }).ok).toBe(true);
		for (const expected of [
			{ seasonNo: 1, round: S1 },
			{ seasonNo: 2, round: S2 },
		]) {
			expect(errorOf(playStage(data, expected))).toEqual({
				code: "roundMoved",
			});
		}
	});

	it("playStage: poza barazami i z meczem gracza -> blad", () => {
		expect(errorOf(playStage(input(LAST, { clubId: 9 })))).toEqual({
			code: "notStagePosition",
		});
		expect(errorOf(playStage(input(END, { clubId: 9 })))).toEqual({
			code: "notStagePosition",
		});
		expect(errorOf(playStage(input(S1)))).toEqual({
			code: "stageHasOwnMatch",
		});
	});
});

describe("puchar ligi: startRound / playStage / matchView (league-cup p3)", () => {
	const CUP = 48;
	const round2 = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2);
	const finalPos = CALENDAR.positionOfCupRound(
		LEAGUE_CUP_ID,
		LEAGUE_CUP_ROUNDS,
	);
	/** The test world plus cup round 2 (10 pairs, user's club 1 at home to 2) and a final (1 v 3). */
	const cupWorld = () => {
		const w = world(1, 2);
		const fixtures: FlowFixture[] = [...w.fixtures];
		for (let i = 0; i < 10; i++) {
			fixtures.push({
				fixtureId: 3000 + i,
				round: 2,
				homeClubId: 2 * i + 1,
				awayClubId: 2 * i + 2,
				competitionSeasonId: CUP,
			});
		}
		fixtures.push({
			fixtureId: 3100,
			round: LEAGUE_CUP_ROUNDS,
			homeClubId: 1,
			awayClubId: 3,
			competitionSeasonId: CUP,
		});
		return { ...w, fixtures };
	};
	const input = (step: number, over: Partial<StartInput> = {}) =>
		baseInput(cupWorld(), {
			step,
			cup: [
				{
					competitionSeasonId: CUP,
					cup: LEAGUE_CUP_ID,
					country: "England",
					totalRounds: LEAGUE_CUP_ROUNDS,
					matchModel: MATCH_MODEL,
				},
			],
			...over,
		});

	it("pozycja rundy: mecz gracza na zywo bez dogrywki, w tle tylko mecze tej rundy", () => {
		const row = started(input(round2));
		expect(row.round).toBe(round2);
		expect(row.background.fromStep).toBe(round2);
		expect(row.fixtureId).toBe(3000);
		expect(row.setup.round).toBe(2);
		expect(row.setup.knockout).toEqual(cupMatchKind(2));
		expect(row.setup.knockout).toEqual({
			extraTime: false,
			countYellows: false,
		});
		expect(row.background.matches.map((m) => m.fixtureId)).toEqual(
			Array.from({ length: 9 }, (_, i) => 3001 + i),
		);
		expect(row.background.matches.every((m) => m.step === round2)).toBe(true);
		expect(
			row.background.matches.every((m) => m.competitionSeasonId === CUP),
		).toBe(true);
		expect(row.background.models?.[CUP]).toEqual(MATCH_MODEL);
		expect(endOfMatch(row)).toBe(90);
		expect(atMinute(row, 120).minute).toBe(90);
	});

	it("remis po 90': karne od razu, koniec meczu w 90', finishRound zapisuje karne bez dogrywki", () => {
		const seen = { pens: false, plain: false };
		for (let seed = 1; seed <= 300 && !(seen.pens && seen.plain); seed++) {
			const row = started(input(round2, { seed }));
			const done = atMinute(row, 120);
			expect(done.minute).toBe(90);
			const r = finishRound(done);
			if (!r.ok) throw new Error(r.error.code);
			expect(r.from).toEqual({ seasonNo: 1, round: round2 });
			expect(r.next).toEqual({ seasonNo: 1, round: round2 + 1 });
			expect(r.results.every((x) => x.extraTime === undefined)).toBe(true);
			for (const x of r.results) {
				const level = x.homeGoals === x.awayGoals;
				expect(x.homePens !== undefined, `fixture ${x.fixtureId}`).toBe(level);
				if (level) expect(x.homePens).not.toBe(x.awayPens);
			}
			const own = r.results[0];
			if (!own) throw new Error("no result");
			if (own.homePens === undefined) {
				seen.plain = true;
				continue;
			}
			seen.pens = true;
			expect(r.matches[0]?.penalties).toEqual({
				home: own.homePens,
				away: own.awayPens,
			});
			const clubs = cupWorld().clubs;
			const before = matchView(atMinute(row, 89), clubs, [], 39, CUP);
			expect(before.penalties).toBeUndefined();
			const view = matchView(done, clubs, [], 39, CUP);
			expect(view.finished).toBe(true);
			expect(view.endMinute).toBe(90);
			expect(view.penalties).toMatchObject({
				home: own.homePens,
				away: own.awayPens,
			});
		}
		expect(seen).toEqual({ pens: true, plain: true });
	});

	it("matchView: runda pucharu, bez tabeli i stref, inne mecze rundy z karnymi od 90'", () => {
		const row = started(input(round2));
		const other = row.background.matches[0];
		if (!other) throw new Error("fixture");
		const patched: LiveMatchRow = {
			...row,
			background: {
				...row.background,
				matches: [
					{
						...other,
						homeGoals: 1,
						awayGoals: 1,
						penalties: { home: 5, away: 4 },
						goals: [
							{ minute: 10, side: "home", playerId: null },
							{ minute: 80, side: "away", playerId: null },
						],
					},
					...row.background.matches.slice(1),
				],
			},
		};
		const clubs = cupWorld().clubs;
		const results = [
			{
				fixtureId: 100,
				homeClubId: 1,
				awayClubId: 2,
				homeGoals: 1,
				awayGoals: 0,
			},
		];
		const early = matchView(atMinute(patched, 89), clubs, results, 39, CUP);
		expect(early.cup).toEqual({
			cup: LEAGUE_CUP_ID,
			round: 2,
			homeLeagueApiId: null,
			awayLeagueApiId: null,
		});
		const withLeagues = matchView(
			atMinute(patched, 89),
			clubs,
			results,
			39,
			CUP,
			new Map([
				[1, 39],
				[2, 40],
			]),
		);
		expect(withLeagues.cup).toEqual({
			cup: LEAGUE_CUP_ID,
			round: 2,
			homeLeagueApiId: 39,
			awayLeagueApiId: 40,
		});
		expect(early.playoff).toBe(false);
		expect(early.table).toEqual([]);
		expect(early.zones).toEqual([]);
		expect(early.others).toHaveLength(9);
		const shown = (v: typeof early) =>
			v.others.find((o) => o.fixtureId === other.fixtureId);
		expect(shown(early)?.penalties).toBeUndefined();
		const end = matchView(atMinute(patched, 90), clubs, results, 39, CUP);
		expect(shown(end)).toMatchObject({
			homeGoals: 1,
			awayGoals: 1,
			penalties: { home: 5, away: 4 },
		});
		expect(shown(end)?.extraTime).toBeUndefined();
		// A league position: no cup, a table.
		const league = matchView(
			atMinute(started(baseInput(world())), 90),
			clubs,
			[],
			39,
			CS,
		);
		expect(league.cup).toBeNull();
		expect(league.table).toHaveLength(20);
	});

	it("final pucharu: neutralny teren, dogrywka i karne do 120'", () => {
		const ends = new Set<number>();
		for (let seed = 1; seed <= 300 && ends.size < 2; seed++) {
			const row = started(input(finalPos, { seed }));
			expect(row.fixtureId).toBe(3100);
			expect(row.setup.knockout).toEqual({
				neutral: true,
				countYellows: false,
			});
			expect(row.setup.matchModel?.homeAdvantage).toBe(0);
			expect(row.background.matches).toEqual([]);
			const done = atMinute(row, 120);
			ends.add(done.minute);
			const r = finishRound(done);
			if (!r.ok) throw new Error(r.error.code);
			expect(r.results[0]?.extraTime ?? false).toBe(done.minute === 120);
			expect(r.next).toEqual({ seasonNo: 1, round: finalPos + 1 });
		}
		expect([...ends].sort((a, b) => a - b)).toEqual([90, 120]);
	});

	it("wyjscie w meczu pucharowym w 37': koniec w 90', jedno przejecie AI", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const row = atMinute(started(input(round2, { seed })), 37);
			const r = exitMatch(row);
			if (!r.ok) throw new Error(r.error.code);
			expect(r.minute).toBe(90);
			expect(r.changes.filter((c) => c.kind === "takeover")).toHaveLength(1);
			const done = { ...row, minute: r.minute, changes: r.changes };
			expect(finishRound(done).ok).toBe(true);
		}
	});

	it("gracz bez meczu w rundzie: noOwnFixture, playStage gra wszystkie mecze rundy", () => {
		const out = input(round2, { clubId: 99 });
		expect(errorOf(startRound(out))).toEqual({ code: "noOwnFixture" });
		const r = playStage(out);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.from).toEqual({ seasonNo: 1, round: round2 });
		expect(r.next).toEqual({ seasonNo: 1, round: round2 + 1 });
		expect(r.results.map((x) => x.fixtureId)).toEqual(
			Array.from({ length: 10 }, (_, i) => 3000 + i),
		);
		expect(r.matches.every((m) => m.step === round2)).toBe(true);
		expect(r.results.every((x) => x.extraTime === undefined)).toBe(true);
		for (const x of r.results) {
			expect(x.homePens !== undefined).toBe(x.homeGoals === x.awayGoals);
		}
		expect(playStage(out)).toEqual(r);
		expect(errorOf(playStage(input(round2)))).toEqual({
			code: "stageHasOwnMatch",
		});
		// Round 1 has no matches here: the user is not in it, the stage has nothing to play.
		expect(
			errorOf(startRound(input(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1)))),
		).toEqual({
			code: "noOwnFixture",
		});
		expect(errorOf(playStage(input(1, { clubId: 99 })))).toEqual({
			code: "notStagePosition",
		});
	});

	it("pozycja ligi: mecze pucharu nie wchodza do tla ani do kalendarza ligi", () => {
		const row = started(input(1));
		expect(row.fixtureId).toBe(100);
		expect(
			row.background.matches.every((m) => m.competitionSeasonId === CS),
		).toBe(true);
		expect(row.background.models?.[CUP]).toBeUndefined();
	});
});

describe("transitionInputOf (season-transition p5)", () => {
	const SIZES: [number, number][] = [
		[39, 20],
		[40, 24],
		[41, 24],
		[42, 24],
		[900001, 24],
		[900002, 24],
	];
	/** Club `league index * 100 + place`: the lower id wins every match of its league. */
	const season = () => {
		const fixtures: LeagueFixture[] = [];
		const results: MatchResult[] = [];
		const clubs: { clubId: number; name: string }[] = [];
		const tables: Record<number, number[]> = {};
		let fixtureId = 1;
		SIZES.forEach(([leagueApiId, size], l) => {
			const ids = Array.from({ length: size }, (_, i) => (l + 1) * 100 + i);
			tables[leagueApiId] = ids;
			for (const clubId of ids) clubs.push({ clubId, name: `K${clubId}` });
			for (const home of ids) {
				for (const away of ids) {
					if (home === away) continue;
					fixtures.push({
						fixtureId,
						leagueApiId,
						homeClubId: home,
						awayClubId: away,
					});
					results.push({
						fixtureId,
						homeGoals: home < away ? 1 : 0,
						awayGoals: home < away ? 0 : 1,
					});
					fixtureId++;
				}
			}
		});
		return { fixtures, results, clubs, tables };
	};
	const final = (
		leagueApiId: number,
		homeClubId: number,
		awayClubId: number,
		homeGoals: number,
		awayGoals: number,
		penalties?: { home: number; away: number },
	): PlayoffResult => ({
		leagueApiId,
		squadSource: "game_playoff",
		round: 3,
		homeClubId,
		awayClubId,
		homeGoals,
		awayGoals,
		...(penalties ? { penalties } : {}),
	});

	it("tabele koncowe i zwyciezcy finalow (gole albo karne)", () => {
		const s = season();
		const playoffs: PlayoffResult[] = [
			// A semi-final is not a winner of the league's play-off.
			{ ...final(40, 205, 202, 3, 0), round: 1 },
			final(40, 202, 203, 0, 1),
			final(41, 303, 304, 2, 2, { home: 5, away: 4 }),
			final(42, 404, 405, 1, 1, { home: 2, away: 4 }),
		];
		const result = transitionInputOf(
			s.results,
			s.fixtures,
			playoffs,
			s.clubs,
			7,
		);
		expect(result).toEqual({
			tables: s.tables,
			playoffWinners: { 40: 203, 41: 303, 42: 405 },
			seed: 7,
		});
		const t = transitionWorld(result);
		expect(t.leagues[39]).toEqual(expect.arrayContaining([200, 201, 203]));
		expect(t.moves).toHaveLength(2 * (3 + 3 + 4 + 2));
	});

	it("remisowy final bez karnych -> blad", () => {
		const s = season();
		expect(() =>
			transitionInputOf(
				s.results,
				s.fixtures,
				[final(40, 202, 203, 1, 1)],
				s.clubs,
				1,
			),
		).toThrow();
	});

	it("pary polfinalow i final ze zwyciezcow dwumeczow", () => {
		const table = Array.from({ length: 24 }, (_, i) => i + 1);
		const semis = semiFinalMatches(40, table);
		expect(semis).toEqual([
			{ round: 1, home: 6, away: 3 },
			{ round: 1, home: 5, away: 4 },
			{ round: 2, home: 3, away: 6 },
			{ round: 2, home: 4, away: 5 },
		]);
		const goals: [number, number][] = [
			[1, 0],
			[0, 0],
			[3, 0],
			[1, 1],
		];
		const played: PlayoffMatch[] = semis.map((m, i) => ({
			fixtureId: 50 + i,
			leagueApiId: 40,
			squadSource: "game_playoff",
			round: m.round,
			homeClubId: m.home,
			awayClubId: m.away,
			result: {
				homeGoals: goals[i]?.[0] ?? 0,
				awayGoals: goals[i]?.[1] ?? 0,
				extraTime: i === 3,
			},
		}));
		// Tie 1: club 3 wins 3:1 on aggregate; tie 2 is level (0:0, 1:1), so the shootout of its
		// second leg decides.
		const second = played[3];
		if (second?.result) second.result.penalties = { home: 3, away: 5 };
		expect(finalMatchOf(played)).toEqual({ round: 3, home: 3, away: 5 });
		expect(() => finalMatchOf(played.slice(0, 2))).toThrow();
	});
});

describe("possessionShares", () => {
	it("suma zawsze 100, takze przy udziale x,5 (404:396); bez podan 50/50", () => {
		expect(possessionShares(404, 396)).toEqual({ home: 51, away: 49 });
		expect(possessionShares(396, 404)).toEqual({ home: 50, away: 50 });
		expect(possessionShares(0, 0)).toEqual({ home: 50, away: 50 });
		for (let h = 0; h <= 900; h += 7) {
			const p = possessionShares(h, 900 - h);
			expect(p.home + p.away).toBe(100);
		}
	});
});

describe("bezrobotny trener: idleStep (coach-market-player p4)", () => {
	/** The user's league (38 rounds: round 1 at step 2) and a 46-round league with rounds 1-2. */
	const OTHER = 2;
	const CUP = 99;
	const idleWorld = (over: Partial<StartInput> = {}) => {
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
		}
		// Cup round 1: one tie of two clubs of the user's league.
		w.fixtures.push({
			fixtureId: 900,
			round: 1,
			homeClubId: 3,
			awayClubId: 4,
			competitionSeasonId: CUP,
		});
		return baseInput(w, {
			clubId: null,
			competitions: [
				{
					competitionSeasonId: CS,
					country: "England",
					totalRounds: 38,
					matchModel: MATCH_MODEL,
				},
				{
					competitionSeasonId: OTHER,
					country: "England",
					totalRounds: 46,
					matchModel: MATCH_MODEL,
				},
			],
			cup: [
				{
					competitionSeasonId: CUP,
					cup: LEAGUE_CUP_ID,
					country: "England",
					totalRounds: LEAGUE_CUP_ROUNDS,
					matchModel: MATCH_MODEL,
				},
			],
			...over,
		});
	};

	it("leagueFixturesByStep: mecze lig pogrupowane po pozycji, po id; bez pucharu", () => {
		const byStep = leagueFixturesByStep(idleWorld(), 1, 2);
		const ids = (step: number) =>
			(byStep.get(step) ?? []).map((f) => f.fixtureId);
		expect(ids(1)).toEqual([300, 301, 302, 303, 304]);
		expect(ids(2)).toEqual([
			100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 400, 401, 402, 403, 404,
		]);
		expect(byStep.get(2)?.find((f) => f.fixtureId === 100)?.totalRounds).toBe(
			38,
		);
		expect(leagueFixturesByStep(idleWorld(), 2, 2).has(1)).toBe(false);
	});

	it("pozycja ligowa: wszystkie mecze pozycji w tle, bez meczu gracza", () => {
		const input = idleWorld({ step: 2 });
		const r = idleStep(input);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.results.map((x) => x.fixtureId).sort((a, b) => a - b)).toEqual([
			100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 400, 401, 402, 403, 404,
		]);
		expect(r.played).toEqual([]);
		expect(r.ownModel).toBeUndefined();
		expect(r.from).toEqual({ seasonNo: 1, round: 2 });
		expect(r.next).toEqual({ seasonNo: 1, round: 3 });
		expect(r.matches.every((m) => m.competitionSeasonId !== null)).toBe(true);
		expect(Object.keys(r.models ?? {}).map(Number)).toEqual([CS, OTHER]);
		expectBackgroundMinutes(
			r.appearances.filter((a) => a.fixtureId === 100 && a.clubId === 1),
		);
		// Deterministic for the seed.
		expect(idleStep(input)).toEqual(r);
	});

	it("pozycja z pauza ligi gracza: tylko mecze drugiej ligi", () => {
		const r = idleStep(idleWorld({ step: 1 }));
		if (!r.ok) throw new Error(r.error.code);
		expect(r.results.map((x) => x.fixtureId)).toEqual([
			300, 301, 302, 303, 304,
		]);
	});

	it("pozycja pucharowa: to samo co playStage", () => {
		const input = idleWorld({
			step: CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1),
		});
		const r = idleStep(input);
		if (!r.ok) throw new Error(r.error.code);
		expect(r.results.map((x) => x.fixtureId)).toEqual([900]);
		expect(r).toEqual(playStage(input));
	});

	it("bledy: klub, koniec sezonu, inna pozycja, mecz na zywo", () => {
		expect(errorOf(idleStep(idleWorld({ clubId: OWN })))).toEqual({
			code: "employed",
		});
		expect(errorOf(idleStep(idleWorld({ step: END })))).toEqual({
			code: "seasonOver",
		});
		expect(
			errorOf(idleStep(idleWorld({ step: 2 }), { seasonNo: 1, round: 1 })),
		).toEqual({ code: "roundMoved" });
		expect(errorOf(idleStep(idleWorld({ existing: "live" })))).toEqual({
			code: "matchInProgress",
		});
	});

	it("startRound bez klubu: unemployed", () => {
		expect(errorOf(startRound(idleWorld({ step: 2 })))).toEqual({
			code: "unemployed",
		});
	});
});

describe("kraje w tle (background-countries p1)", () => {
	const HOME = "England";
	const FAR = "Testland";
	/** Leagues: the user's (38 rounds), another one of his country and one of each other country. */
	const [HOME_2, FAR_1, NEAR_1] = [2, 3, 4];
	/** Play-offs and League Cup of each country. */
	const [PO_HOME, PO_FAR, CUP_HOME, CUP_FAR] = [11, 12, 21, 22];
	const CUP_POS = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2);
	/** The cup round after it: only the other country has a tie there. */
	const CUP_POS_FAR = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 3);

	/**
	 * England: clubs 1-20 (38 rounds, so step 1 is a pause) and 21-24 (46 rounds). Testland: clubs
	 * 31-36 with rounds 1-2 in steps 1-2, fixture ids below the English ones, so a stream or an
	 * order shared by the countries would move England's results.
	 */
	const twoCountries = (over: Partial<StartInput> = {}): StartInput => {
		const w = world(1, 2);
		for (let c = 21; c <= 24; c++) w.squads.set(c, squadOf(c, 70));
		for (let c = 31; c <= 36; c++) w.squads.set(c, squadOf(c, 40 + c));
		const add = (
			competitionSeasonId: number,
			round: number,
			firstId: number,
			pairs: [number, number][],
		) =>
			pairs.forEach(([homeClubId, awayClubId], i) => {
				w.fixtures.push({
					fixtureId: firstId + i,
					round,
					homeClubId,
					awayClubId,
					competitionSeasonId,
				});
			});
		add(HOME_2, 1, 300, [
			[21, 22],
			[23, 24],
		]);
		add(HOME_2, 2, 400, [
			[22, 21],
			[24, 23],
		]);
		add(FAR_1, 1, 10, [
			[31, 32],
			[33, 34],
			[35, 36],
		]);
		add(FAR_1, 2, 20, [
			[32, 31],
			[34, 33],
			[36, 35],
		]);
		add(PO_HOME, 1, 1000, [
			[1, 2],
			[3, 4],
		]);
		add(PO_HOME, 2, 1010, [
			[2, 1],
			[4, 3],
		]);
		add(PO_FAR, 1, 30, [
			[31, 32],
			[33, 34],
		]);
		add(PO_FAR, 2, 40, [
			[32, 31],
			[34, 33],
		]);
		// Only Testland's final is known.
		add(PO_FAR, 3, 50, [[31, 33]]);
		add(CUP_HOME, 2, 3000, [
			[1, 2],
			[3, 4],
		]);
		add(CUP_FAR, 2, 60, [
			[31, 32],
			[33, 34],
		]);
		add(CUP_FAR, 3, 70, [[31, 33]]);
		const farModel = { ...MATCH_MODEL, logBaseGoals: 0.35 };
		return baseInput(w, {
			competitions: [
				{
					competitionSeasonId: FAR_1,
					country: FAR,
					totalRounds: 46,
					matchModel: farModel,
				},
				{
					competitionSeasonId: CS,
					country: HOME,
					totalRounds: 38,
					matchModel: MATCH_MODEL,
				},
				{
					competitionSeasonId: HOME_2,
					country: HOME,
					totalRounds: 46,
					matchModel: MATCH_MODEL,
				},
			],
			playoffs: [
				{ id: PO_FAR, country: FAR, matchModel: farModel },
				{ id: PO_HOME, country: HOME, matchModel: MATCH_MODEL },
			].map(({ id, ...c }) => ({
				...c,
				competitionSeasonId: id,
				totalRounds: 3,
			})),
			playoffResults: [1000, 1001, 30, 31].map((fixtureId) => ({
				fixtureId,
				homeGoals: 1,
				awayGoals: 1,
			})),
			cup: [
				{ id: CUP_FAR, country: FAR, matchModel: farModel },
				{ id: CUP_HOME, country: HOME, matchModel: MATCH_MODEL },
			].map(({ id, ...c }) => ({
				...c,
				competitionSeasonId: id,
				cup: LEAGUE_CUP_ID,
				totalRounds: LEAGUE_CUP_ROUNDS,
			})),
			...over,
		});
	};
	/** The same world without the other countries: their competitions, fixtures and squads gone. */
	const alone = (input: StartInput): StartInput => {
		const home = <C extends { country: string }>(list: C[] = []) =>
			list.filter((c) => c.country === HOME);
		const competitions = home(input.competitions);
		const playoffs = home(input.playoffs);
		const cup = home(input.cup);
		const ids = new Set(
			[...competitions, ...playoffs, ...cup].map((c) => c.competitionSeasonId),
		);
		return {
			...input,
			competitions,
			playoffs,
			cup,
			fixtures: input.fixtures.filter((f) => ids.has(f.competitionSeasonId)),
			squads: new Map([...input.squads].filter(([clubId]) => clubId < 31)),
		};
	};
	const others = (
		input: Parameters<typeof playOtherCountries>[0],
		row: LiveMatchRow,
	) => {
		const r = playOtherCountries(input, row);
		if (!r.ok) throw new Error(r.error.code);
		return r.other;
	};
	const done = (r: ReturnType<typeof finishRound>): RoundFinish => {
		if (!r.ok) throw new Error(r.error.code);
		const { ok: _ok, ...finish } = r;
		return finish;
	};
	const through = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
	const isFar = (fixtureId: number) => fixtureId < 100;
	/** The part of a finish that belongs to one of the two countries, in its order. */
	const partOf = (input: StartInput, finish: RoundFinish, far: boolean) => {
		const players = new Set(
			[...input.squads]
				.filter(([clubId]) => clubId >= 31 === far)
				.flatMap(([, squad]) => squad.map((p) => p.playerId)),
		);
		const mine = (x: { fixtureId: number }) => isFar(x.fixtureId) === far;
		return {
			results: finish.results.filter(mine),
			matches: finish.matches.filter(mine),
			goals: finish.goals.filter(mine),
			appearances: finish.appearances.filter(mine),
			states: finish.states.filter((s) => players.has(s.playerId)),
		};
	};
	/** `both` = `own` (the user's country alone), then Testland's `farIds`, and nothing else. */
	const expectOwnThenFar = (
		input: StartInput,
		both: RoundFinish,
		own: RoundFinish,
		farIds: number[],
	) => {
		const { results, matches, goals, appearances, states, models, ...rest } =
			own;
		const far = partOf(input, both, true);
		expect(far.results.map((x) => x.fixtureId)).toEqual(farIds);
		expect(both).toEqual({
			...rest,
			results: [...results, ...far.results],
			matches: [...matches, ...far.matches],
			goals: [...goals, ...far.goals],
			appearances: [...appearances, ...far.appearances],
			states: [...states, ...far.states],
			models: expect.objectContaining(models ?? {}),
		});
	};
	const positions: [string, number, number[]][] = [
		["liga, dwie pozycje", 1, [10, 11, 12, 20, 21, 22]],
		["baraz", S1, [30, 31]],
		["rewanz barazu", S2, [40, 41]],
		["puchar", CUP_POS, [60, 61]],
	];

	it.each(positions)(
		"(a) %s: wiersz i koniec kraju gracza takie same z drugim krajem i bez niego",
		(_name, step, farIds) => {
			const input = twoCountries({ step });
			const row = started(input);
			const single = started(alone(input));
			expect(row).toEqual({
				...single,
				background: { ...single.background, otherCountries: [FAR] },
			});
			const other = others(input, row);
			const both = done(
				finishRound({ ...atMinute(row, 120), otherBackground: other }),
			);
			const own = done(finishRound(atMinute(single, 120)));
			expectOwnThenFar(input, both, own, farIds);
			expect(both.models).toEqual({ ...own.models, ...other.models });
		},
	);

	it("(b) wiersz startu bez meczow, wystepow, stanow i modeli drugiego kraju", () => {
		const input = twoCountries();
		const { background } = started(input);
		const farPlayers = new Set(
			[...input.squads]
				.filter(([clubId]) => clubId >= 31)
				.flatMap(([, squad]) => squad.map((p) => p.playerId)),
		);
		expect(background.matches.some((m) => isFar(m.fixtureId))).toBe(false);
		expect(Object.keys(background.appearances).map(Number).some(isFar)).toBe(
			false,
		);
		expect(background.states).toHaveLength(24 * 25);
		expect(background.states.some((s) => farPlayers.has(s.playerId))).toBe(
			false,
		);
		expect(Object.keys(background.models ?? {}).map(Number)).toEqual([
			CS,
			HOME_2,
		]);
	});

	it("(c) koniec ma kazdy mecz raz, z golami, ocenami, statystykami i stanem", () => {
		const input = twoCountries();
		const row = started(input);
		const finish = done(
			finishRound(
				through({
					...atMinute(row, 90),
					otherBackground: others(input, row),
				}),
			),
		);
		const expected = [
			...[10, 11, 12, 20, 21, 22],
			...Array.from({ length: 10 }, (_, i) => 100 + i),
			...[300, 301, 400, 401],
		];
		const sorted = (list: { fixtureId: number }[]) =>
			list.map((x) => x.fixtureId).sort((a, b) => a - b);
		expect(sorted(finish.results)).toEqual(expected);
		expect(sorted(finish.matches)).toEqual(expected);
		expect(finish.states).toHaveLength(30 * 25);
		expect(new Set(finish.states.map((s) => s.playerId)).size).toBe(30 * 25);
		for (const m of finish.matches.filter((x) => isFar(x.fixtureId))) {
			expect(m.step).toBe(m.fixtureId < 20 ? 1 : 2);
			expect(m.ratings).toBeDefined();
			expect(
				finish.goals.filter((g) => g.fixtureId === m.fixtureId),
			).toHaveLength(m.homeGoals + m.awayGoals);
			const rows = finish.appearances.filter(
				(a) => a.fixtureId === m.fixtureId,
			);
			for (const clubId of [m.homeClubId, m.awayClubId]) {
				expectBackgroundMinutes(rows.filter((a) => a.clubId === clubId));
			}
			for (const a of rows) {
				expect(a.passes).not.toBeNull();
				if (a.minutes >= 10) expect(a.rating).not.toBeNull();
			}
		}
	});

	it("(d) playOtherCountries: ten sam wynik przy powtorzeniu i po JSON, z ziarna wiersza", () => {
		const input = twoCountries();
		const row = started(input);
		const first = others(input, row);
		expect(others(input, row)).toEqual(first);
		expect(through(others(input, through(row)))).toEqual(through(first));
		// The seed of the input does not matter, the live seed of the row does.
		expect(others({ ...input, seed: 777 } as StartInput, row)).toEqual(first);
		expect(others(input, { ...row, seed: row.seed + 1 })).not.toEqual(first);
	});

	it("(d) playOtherCountries: swiat poszedl dalej -> roundMoved", () => {
		const input = twoCountries();
		const row = started(input);
		for (const moved of [{ seasonNo: 2 }, { step: 2 }, { step: 3 }]) {
			expect(errorOf(playOtherCountries({ ...input, ...moved }, row))).toEqual({
				code: "roundMoved",
			});
		}
	});

	it("(d) kazdy kraj ma wlasny strumien, kraje alfabetycznie", () => {
		const input = twoCountries();
		const base = others(input, started(input));
		// Listed last, with the lowest fixture ids: neither moves it nor Testland.
		const near = "Alfaland";
		for (const c of [41, 42]) input.squads.set(c, squadOf(c, 65));
		const three: StartInput = {
			...input,
			competitions: [
				...input.competitions,
				{
					competitionSeasonId: NEAR_1,
					country: near,
					totalRounds: 46,
					matchModel: MATCH_MODEL,
				},
			],
			fixtures: [
				...input.fixtures,
				{
					fixtureId: 1,
					round: 1,
					homeClubId: 41,
					awayClubId: 42,
					competitionSeasonId: NEAR_1,
				},
			],
		};
		const row = started(three);
		expect(row.background.otherCountries).toEqual([near, FAR]);
		const other = others(three, row);
		expect(other.matches.map((m) => m.fixtureId)).toEqual([
			1, 10, 11, 12, 20, 21, 22,
		]);
		expect(other.matches.slice(1)).toEqual(base.matches);
		expect(other.states.slice(2 * 25)).toEqual(base.states);
	});

	it("(e) wiersz z kilkoma pozycjami: stany drugiego kraju przechodza miedzy nimi", () => {
		// The best goalkeeper of club 31 misses step 1 and is back in step 2.
		const input = twoCountries();
		const keeper = input.squads.get(31)?.[0]?.playerId ?? -1;
		input.states = new Map([[keeper, injured(1)]]);
		const row = started(input);
		expect([row.background.fromStep, row.round]).toEqual([1, 2]);
		const other = others(input, row);
		const played = (fixtureId: number) =>
			other.appearances[fixtureId]?.[fixtureId === 10 ? "home" : "away"].some(
				([playerId]) => playerId === keeper,
			);
		expect([played(10), played(20)]).toEqual([false, true]);

		// The same two steps by hand: one stream for both, step 2 from the states after step 1.
		const model = input.competitions.find((c) => c.country === FAR)?.matchModel;
		const rng = createRng(hashString(`${FAR}|${row.seed}`));
		const stepOf = (round: number, states: Map<number, PlayerState>) =>
			simulateBackgroundStep(
				input.squads,
				states,
				input.fixtures
					.filter((f) => f.competitionSeasonId === FAR_1 && f.round === round)
					.map((f) => ({ ...f, model, totalRounds: 46 })),
				rng,
			);
		const one = stepOf(1, input.states);
		const two = stepOf(2, one.states);
		expect(
			other.matches.map((m) => [m.fixtureId, m.homeGoals, m.awayGoals]),
		).toEqual(
			[...one.matches, ...two.matches].map((m) => [
				m.fixture.fixtureId,
				m.homeGoals,
				m.awayGoals,
			]),
		);
		expect(other.states).toHaveLength(6 * 25);
		for (const { playerId, state } of other.states) {
			expect(state).toEqual(two.states.get(playerId));
		}
	});

	it("(f) baraze obu krajow na jednej pozycji: rewanz drugiego kraju z jego pierwszym meczem", () => {
		const input = twoCountries({
			step: S2,
			// 9:0 in the first legs of Testland: no second leg gets to extra time.
			playoffResults: [1000, 1001, 30, 31].map((fixtureId) => ({
				fixtureId,
				homeGoals: isFar(fixtureId) ? 9 : 0,
				awayGoals: 0,
			})),
		});
		const row = started(input);
		expect(row.fixtureId).toBe(1010);
		expect(row.background.matches.map((m) => m.fixtureId)).toEqual([1011]);
		expect(row.background.otherCountries).toEqual([FAR]);
		const other = others(input, row);
		expect(other.matches.map((m) => [m.fixtureId, m.step])).toEqual([
			[40, S2],
			[41, S2],
		]);
		expect(other.matches.some((m) => m.extraTime)).toBe(false);
		expect(Object.keys(other.models ?? {}).map(Number)).toEqual([PO_FAR]);
	});

	it.each([
		["final barazu", FIN, 50, PO_FAR],
		["runda pucharu", CUP_POS_FAR, 70, CUP_FAR],
	])(
		"(f) %s tylko w drugim kraju: startRound noOwnFixture, playStage go gra",
		(_name, step, fixtureId, competitionSeasonId) => {
			const input = twoCountries({ step });
			expect(errorOf(startRound(input))).toEqual({ code: "noOwnFixture" });
			const r = done(playStage(input));
			expect(r.results.map((x) => x.fixtureId)).toEqual([fixtureId]);
			expect(r.states).toHaveLength(2 * 25);
			expect(r.models?.[competitionSeasonId]).toBeDefined();
			expect(r.next).toEqual({ seasonNo: 1, round: step + 1 });
			expect(done(idleStep({ ...input, clubId: null }))).toEqual(r);
			// Without that country nobody plays there.
			expect(() => playStage(alone(input))).toThrow("no stage matches");
			// A match of the user counts in any country.
			expect(errorOf(playStage({ ...input, clubId: 31 }))).toEqual({
				code: "stageHasOwnMatch",
			});
		},
	);

	it.each(positions.slice(1))(
		"(g) playStage, %s: kraj gracza bez zmian, potem drugi kraj",
		(_name, step, farIds) => {
			const input = twoCountries({ step, clubId: 9 });
			const both = done(playStage(input));
			expectOwnThenFar(input, both, done(playStage(alone(input))), farIds);
			expect(done(idleStep({ ...input, clubId: null }))).toEqual(both);
		},
	);

	it.each([
		[1, [10, 11, 12]],
		[2, [20, 21, 22]],
	])(
		"(g) idleStep, pozycja ligowa %i: kraj gracza bez zmian, potem drugi kraj",
		(step, farIds) => {
			const input = twoCountries({ step, clubId: null });
			const both = done(idleStep(input));
			expectOwnThenFar(input, both, done(idleStep(alone(input))), farIds);
			// There is no live row: the other country draws from the seed of the step.
			const live = { ...started({ ...input, clubId: OWN }), round: step };
			const other = others(input, { ...live, seed: input.seed });
			expect(partOf(input, both, true).states).toEqual(other.states);
			// The user's country keeps the plain stream of the seed.
			const home = simulateBackgroundStep(
				input.squads,
				input.states,
				leagueFixturesByStep(alone(input), step, step).get(step) ?? [],
				createRng(input.seed),
			);
			for (const { playerId, state } of partOf(input, both, false).states) {
				expect(state).toEqual(home.states.get(playerId));
			}
		},
	);

	describe("Copa del Rey (copa-del-rey p1)", () => {
		const COPA = 143;
		const SEMI1 = CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, 7);
		const SEMI2 = CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, 8);
		/** The other country as Spain with a Copa semi-final: 31 v 32 and 33 v 34, then swapped. */
		const spainWorld = (over: Partial<StartInput>, copa = true) => {
			const input = twoCountries({});
			const legs = [
				[600, 7, 31, 32],
				[601, 7, 33, 34],
				[610, 8, 32, 31],
				[611, 8, 34, 33],
			] as const;
			const copaCompetition: NonNullable<StartInput["cup"]>[number] = {
				competitionSeasonId: COPA,
				cup: COPA_DEL_REY_ID,
				country: "Spain",
				totalRounds: 9,
				matchModel: MATCH_MODEL,
			};
			return {
				...input,
				ownCompetitionSeasonId: FAR_1,
				competitions: input.competitions.map((c) =>
					c.country === FAR ? { ...c, country: "Spain", totalRounds: 42 } : c,
				),
				playoffs: input.playoffs?.filter((c) => c.country === HOME),
				cup: [
					...(input.cup ?? []).filter((c) => c.country === HOME),
					...(copa ? [copaCompetition] : []),
				],
				fixtures: [
					...input.fixtures,
					// An English tie at the only-English position 12.
					{
						fixtureId: 3200,
						round: 3,
						homeClubId: 1,
						awayClubId: 3,
						competitionSeasonId: CUP_HOME,
					},
					{
						fixtureId: 3300,
						round: 1,
						homeClubId: 5,
						awayClubId: 6,
						competitionSeasonId: CUP_HOME,
					},
					...legs.map(([fixtureId, round, homeClubId, awayClubId]) => ({
						fixtureId,
						round,
						homeClubId,
						awayClubId,
						competitionSeasonId: COPA,
					})),
				],
				clubId: 31,
				...over,
			};
		};
		const results = (homeGoals: number, awayGoals: number) =>
			[600, 601].map((fixtureId) => ({ fixtureId, homeGoals, awayGoals }));

		it.each([
			[3, 3300],
			[12, 3200],
		])(
			"a user in Spain at position %i, where only England has a cup: playStage plays it",
			(step, fixtureId) => {
				for (const copa of [true, false]) {
					const input = spainWorld({ step }, copa);
					expect(CALENDAR.cupAt(step, "Spain")).toBeNull();
					expect(errorOf(startRound(input))).toEqual({ code: "noOwnFixture" });
					const r = done(playStage(input));
					expect(r.results.map((x) => x.fixtureId)).toEqual([fixtureId]);
					expect(r.next).toEqual({ seasonNo: 1, round: step + 1 });
					expect(done(idleStep({ ...input, clubId: null }))).toEqual(r);
				}
			},
		);

		it("the first leg ends at 90 with any result", () => {
			let draws = 0;
			for (let seed = 1; seed <= 60; seed++) {
				const row = started(spainWorld({ step: SEMI1, seed }));
				expect(row.fixtureId).toBe(600);
				expect(row.setup.knockout).toEqual({
					decides: false,
					countYellows: false,
				});
				expect(endOfMatch(row)).toBe(90);
				const r = done(finishRound(atMinute(row, 120)));
				for (const x of r.results.filter((y) => y.fixtureId >= 600)) {
					expect(x.homePens).toBeUndefined();
					expect(x.extraTime).toBeUndefined();
					if (x.fixtureId < 700 && x.homeGoals === x.awayGoals) draws++;
				}
			}
			expect(draws).toBeGreaterThan(0);
		});

		it("the second leg is decided by both legs", () => {
			const legOf = (cupResults: StartInput["cupResults"], seed: number) => {
				const row = started(spainWorld({ step: SEMI2, seed, cupResults }));
				expect(row.fixtureId).toBe(610);
				const { results: list } = done(finishRound(atMinute(row, 120)));
				return {
					row,
					own: list.find((x) => x.fixtureId === 610),
					other: list.find((x) => x.fixtureId === 611),
				};
			};
			const seen = { decided: 0, level: 0 };
			for (let seed = 1; seed <= 80; seed++) {
				const { row, own, other } = legOf(results(1, 0), seed);
				// The club at home now was away in the first leg.
				expect(row.setup.knockout).toEqual({
					countYellows: false,
					firstLeg: { home: 0, away: 1 },
				});
				for (const x of [own, other]) {
					if (!x) throw new Error("no second leg");
					const level = x.homeGoals === x.awayGoals + 1;
					expect(x.homePens !== undefined).toBe(level);
					if (level) seen.level++;
					else seen.decided++;
				}
			}
			expect(seen.level).toBeGreaterThan(0);
			expect(seen.decided).toBeGreaterThan(0);
			// 9:0 before: nothing to play for after 90 minutes, a draw included.
			for (let seed = 1; seed <= 20; seed++) {
				expect(legOf(results(9, 0), seed).own?.extraTime).toBeUndefined();
			}
		});

		it("matchView: the cup, the aggregate of the second leg only, the other semi-final", () => {
			const clubs = [31, 32, 33, 34].map((clubId) => ({
				clubId,
				name: `Club ${clubId}`,
			}));
			const leagueOfClub = new Map(clubs.map((c) => [c.clubId, 140]));
			const viewAt = (step: number, cupResults?: StartInput["cupResults"]) =>
				matchView(
					atMinute(started(spainWorld({ step, cupResults })), 60),
					clubs,
					[],
					140,
					COPA,
					leagueOfClub,
				);
			const first = viewAt(SEMI1);
			expect(first.cup).toMatchObject({ cup: COPA_DEL_REY_ID, round: 7 });
			expect(first.aggregate).toBeUndefined();
			const second = viewAt(SEMI2, results(2, 1));
			expect(second.cup).toEqual({
				cup: COPA_DEL_REY_ID,
				round: 8,
				homeLeagueApiId: 140,
				awayLeagueApiId: 140,
			});
			expect(second.aggregate).toEqual({
				home: second.score.home + 1,
				away: second.score.away + 2,
			});
			expect(second.others.map((m) => [m.home.name, m.away.name])).toEqual([
				["Club 34", "Club 33"],
			]);
		});

		it("throws for a second leg without the result of the first one", () => {
			expect(() => startRound(spainWorld({ step: SEMI2 }))).toThrow(
				/no first leg result/,
			);
		});
	});

	describe("kalendarz kraju (spain-promotion-relegation p2)", () => {
		const LAST_ENGLISH = CALENDAR.positionOfLeagueStep(46);
		/** The other country is Spain (45 steps, play-offs from position 62), its league of 42 rounds. */
		const withSpain = (over: Partial<StartInput>, playoffs = true) => {
			const input = twoCountries(over);
			const spanish = <C extends { country: string; totalRounds: number }>(
				list: C[] = [],
				totalRounds: number,
			) =>
				list.map((c) =>
					c.country === FAR ? { ...c, country: "Spain", totalRounds } : c,
				);
			return {
				...input,
				competitions: spanish(input.competitions, 42),
				playoffs: spanish(input.playoffs, 4).filter(
					(c) => playoffs || c.country !== "Spain",
				),
				cup: input.cup?.filter((c) => c.country === HOME),
				fixtures: [
					...input.fixtures,
					{
						fixtureId: 500,
						round: 38,
						homeClubId: OWN,
						awayClubId: 2,
						competitionSeasonId: CS,
					},
					{
						fixtureId: 90,
						round: 42,
						homeClubId: 35,
						awayClubId: 36,
						competitionSeasonId: FAR_1,
					},
				],
			};
		};

		it("ostatnia kolejka: Anglia na pozycji 62, Hiszpania na 60", () => {
			const byStep = leagueFixturesByStep(withSpain({}), 60, LAST_ENGLISH);
			const ids = [...byStep].map(([p, list]) => [
				p,
				list.map((f) => f.fixtureId),
			]);
			expect(ids.sort()).toEqual([
				[60, [90]],
				[62, [500]],
			]);
		});

		it("pozycja 62: liga gracza i 1. runda barazy Hiszpanii", () => {
			const input = withSpain({ step: LAST_ENGLISH });
			const row = started(input);
			expect(row.fixtureId).toBe(500);
			expect(row.background.otherCountries).toEqual(["Spain"]);
			expect(
				others(input, row).matches.map((m) => [m.fixtureId, m.step]),
			).toEqual([
				[30, LAST_ENGLISH],
				[31, LAST_ENGLISH],
			]);
			// In the user's country it is a league position.
			expect(errorOf(playStage(input))).toEqual({ code: "notStagePosition" });
			const idle = done(idleStep({ ...input, clubId: null }));
			expect(idle.results.map((r) => r.fixtureId)).toEqual([500, 30, 31]);
		});

		/** Both legs of Spain's ties and of its final at position `step`; England plays nothing. */
		const spanishStage = (
			step: number,
			playoffResults: StartInput["playoffResults"],
		) => {
			const input = withSpain({ step, clubId: null, playoffResults });
			const legs = [
				[40, 2, 32, 31],
				[41, 2, 34, 33],
				[50, 3, 31, 33],
				[51, 4, 33, 31],
			] as const;
			return {
				...input,
				fixtures: [
					...input.fixtures.filter(
						(f) =>
							f.competitionSeasonId !== PO_HOME &&
							(f.competitionSeasonId !== PO_FAR || f.round === 1),
					),
					...legs.map(([fixtureId, round, homeClubId, awayClubId]) => ({
						fixtureId,
						round,
						homeClubId,
						awayClubId,
						competitionSeasonId: PO_FAR,
					})),
				],
			};
		};
		const spanishOf = (input: StartInput) =>
			done(idleStep(input)).results.filter((r) =>
				[30, 31, 40, 41, 50, 51].includes(r.fixtureId),
			);

		it("final Hiszpanii: pierwszy mecz bez dogrywki, rewanz z wynikiem pierwszego", () => {
			const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
			const first = seeds.flatMap((seed) =>
				spanishOf({ ...spanishStage(64, []), seed }),
			);
			expect(first.map((r) => r.fixtureId)).toEqual(seeds.map(() => 50));
			expect(first.some((r) => r.homeGoals === r.awayGoals)).toBe(true);
			expect(first.some((r) => r.extraTime || r.homePens !== undefined)).toBe(
				false,
			);
			// 9:0 in the first leg: the second one never reaches extra time.
			const [second] = spanishOf(
				spanishStage(65, [{ fixtureId: 50, homeGoals: 9, awayGoals: 0 }]),
			);
			expect(second?.fixtureId).toBe(51);
			expect(second?.extraTime ?? false).toBe(false);
			expect(() => idleStep(spanishStage(65, []))).toThrow();
		});

		it("rewanz: rzuty karne tylko tam, gdzie nie decyduje rozstawienie", () => {
			const level = [{ fixtureId: 50, homeGoals: 1, awayGoals: 1 }];
			// One world for both: new squads would play other matches.
			const base = spanishStage(65, level);
			const play = (seedDecides?: true) => {
				const input = {
					...base,
					fixtures: base.fixtures.map((x) =>
						seedDecides ? { ...x, seedDecides } : x,
					),
				};
				return Array.from({ length: 100 }, (_, i) =>
					spanishOf({ ...input, seed: i + 1 }),
				).flat();
			};
			const seeded = play(true);
			const open = play();
			expect(open.some((r) => r.homePens !== undefined)).toBe(true);
			expect(seeded.some((r) => r.homePens !== undefined)).toBe(false);
			// The same matches, only without the shootout.
			const levelAfter = (r: (typeof seeded)[number]) =>
				r.extraTime && r.homeGoals === r.awayGoals;
			expect(seeded.filter(levelAfter).length).toBeGreaterThan(0);
			expect(seeded.filter(levelAfter).map((r) => r.homeGoals)).toEqual(
				open.filter(levelAfter).map((r) => r.homeGoals),
			);
		});

		it("Hiszpania bez rozgrywek barazowych: pozycje 62-65 bez jej meczow", () => {
			const input = withSpain({ step: LAST_ENGLISH }, false);
			const row = started(input);
			expect("otherCountries" in row.background).toBe(false);
			expect(finishRound(atMinute(row, 90)).ok).toBe(true);
			const stage = done(
				playStage(withSpain({ step: LAST_ENGLISH + 1, clubId: 9 }, false)),
			);
			expect(stage.results.map((r) => r.fixtureId)).toEqual([1000, 1001]);
		});
	});

	it("(h) finishRound bez wymaganych wynikow drugiego kraju rzuca wyjatek", () => {
		const row = atMinute(started(twoCountries()), 90);
		expect(() => finishRound(row)).toThrow(FAR);
		expect(() => finishRound({ ...row, otherBackground: null })).toThrow(FAR);
		// Too early is still an error code.
		expect(errorOf(finishRound({ ...row, minute: 45 }))).toEqual({
			code: "matchStillRunning",
		});
	});

	it("(i) bez meczow innych krajow wiersz nie ma otherCountries", () => {
		const input = twoCountries();
		const single = started(alone(input));
		expect("otherCountries" in single.background).toBe(false);
		expect(finishRound(atMinute(single, 90)).ok).toBe(true);
		// The country is in the world, but has no match in the steps of the row.
		const pause = started({
			...input,
			fixtures: input.fixtures.filter((f) => f.competitionSeasonId !== FAR_1),
		});
		expect(pause).toEqual(single);
		expect("otherCountries" in pause.background).toBe(false);
		expect(others(input, single)).toEqual({
			matches: [],
			appearances: {},
			states: [],
			models: {},
		});
	});
});
