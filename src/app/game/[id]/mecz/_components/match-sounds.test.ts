import { describe, expect, it } from "vitest";
import type { MatchViewEvent, MatchViewKick } from "~/server/game/match-flow";
import {
	goalVolume,
	matchSoundCues,
	type SoundState,
	whistleSchedule,
} from "./match-sounds";

const ev = (
	minute: number,
	kind: MatchViewEvent["kind"],
	extra: Partial<MatchViewEvent> = {},
): MatchViewEvent => ({
	minute,
	side: "home",
	kind,
	playerId: null,
	playerName: null,
	...extra,
});

const state = (p: Partial<SoundState> = {}): SoundState => ({
	fixtureId: 1,
	minute: 10,
	events: [],
	revealedKicks: [],
	neutral: false,
	userSide: "home",
	...p,
});

const kick = (side: "home" | "away", scored: boolean): MatchViewKick => ({
	side,
	playerId: null,
	playerName: null,
	scored,
});

const whistle = (repeat: number) => ({ sound: "whistle", volume: 1, repeat });

describe("matchSoundCues", () => {
	it("plays nothing for the first view or another match", () => {
		const next = state({ events: [ev(5, "goal")] });
		expect(matchSoundCues(null, next)).toEqual([]);
		expect(matchSoundCues(state({ fixtureId: 2, minute: 0 }), next)).toEqual(
			[],
		);
	});

	it("home goal is loud, away goal quiet, neutral without a side", () => {
		const prev = state({ minute: 10 });
		const own = state({
			minute: 11,
			events: [ev(11, "goal", { side: "home" })],
		});
		// The away side stays behind.
		const rival = state({
			minute: 11,
			events: [
				ev(11, "goal", { side: "away" }),
				ev(5, "goal", { side: "home" }),
				ev(3, "goal", { side: "home" }),
			],
		});
		const neutral = state({
			minute: 11,
			events: [ev(11, "goal", { side: null })],
		});
		expect(matchSoundCues(prev, own)).toEqual([{ sound: "goal", volume: 1 }]);
		expect(matchSoundCues(prev, rival)).toEqual([
			{ sound: "goal", volume: 0.35 },
		]);
		expect(matchSoundCues(prev, neutral)).toEqual([
			{ sound: "goal", volume: 0.7 },
		]);
	});

	it("penalty goal adds a whistle", () => {
		const next = state({
			minute: 11,
			events: [ev(11, "goal", { penalty: true })],
		});
		expect(matchSoundCues(state(), next)).toEqual([
			whistle(1),
			{ sound: "goal", volume: 1 },
		]);
	});

	it("cards and injuries whistle once", () => {
		for (const kind of ["yellow", "second-yellow", "red", "injury"] as const) {
			const next = state({ minute: 11, events: [ev(11, kind)] });
			expect(matchSoundCues(state(), next)).toEqual([whistle(1)]);
		}
	});

	it("half-time x2, full-time x3", () => {
		const prev = state({ minute: 44 });
		expect(
			matchSoundCues(
				prev,
				state({ minute: 45, events: [ev(45, "half-time")] }),
			),
		).toEqual([whistle(2)]);
		expect(
			matchSoundCues(
				state({ minute: 89 }),
				state({ minute: 90, events: [ev(90, "full-time")] }),
			),
		).toEqual([whistle(3)]);
	});

	it("start and second half whistle once", () => {
		expect(matchSoundCues(state({ minute: 0 }), state({ minute: 1 }))).toEqual([
			whistle(1),
		]);
		expect(
			matchSoundCues(state({ minute: 45 }), state({ minute: 46 })),
		).toEqual([whistle(1)]);
		expect(
			matchSoundCues(state({ minute: 20 }), state({ minute: 21 })),
		).toEqual([]);
	});

	it("extra time thresholds cross at 90 and 105 only beyond them", () => {
		expect(
			matchSoundCues(state({ minute: 89 }), state({ minute: 90 })),
		).toEqual([]);
		expect(
			matchSoundCues(state({ minute: 90 }), state({ minute: 91 })),
		).toEqual([whistle(1)]);
		expect(
			matchSoundCues(state({ minute: 105 }), state({ minute: 106 })),
		).toEqual([whistle(1)]);
		expect(
			matchSoundCues(
				state({ minute: 89 }),
				state({ minute: 90, events: [ev(90, "extraTimeStart")] }),
			),
		).toEqual([whistle(2)]);
		expect(
			matchSoundCues(
				state({ minute: 119 }),
				state({ minute: 120, events: [ev(120, "extraTimeEnd")] }),
			),
		).toEqual([whistle(3)]);
	});

	it("saved penalty gives whistle and oh", () => {
		const next = state({
			minute: 11,
			events: [ev(11, "shot", { penalty: true, outcome: "saved" })],
		});
		expect(matchSoundCues(state(), next)).toEqual([
			whistle(1),
			{ sound: "oh", volume: 0.8 },
		]);
	});

	it("missed penalty (off target) also gives whistle and oh", () => {
		const next = state({
			minute: 11,
			events: [ev(11, "shot", { penalty: true, outcome: "off" })],
		});
		expect(matchSoundCues(state(), next)).toEqual([
			whistle(1),
			{ sound: "oh", volume: 0.8 },
		]);
	});

	it("a plain shot, errors, subs, tactics, shootout rows are ignored", () => {
		const next = state({
			minute: 11,
			events: [
				ev(11, "shot"),
				ev(11, "error"),
				ev(11, "sub"),
				ev(11, "tactic"),
				ev(11, "penalty"),
				ev(11, "shootoutEnd"),
				ev(11, "tieDecided"),
			],
		});
		expect(matchSoundCues(state(), next)).toEqual([]);
	});

	it("shootout kicks come from newly revealed kicks", () => {
		const prev = state({ minute: 120, revealedKicks: [kick("home", true)] });
		const goal = state({
			minute: 120,
			revealedKicks: [kick("home", true), kick("away", true)],
		});
		const miss = state({
			minute: 120,
			revealedKicks: [kick("home", true), kick("away", false)],
		});
		expect(matchSoundCues(prev, goal)).toEqual([
			whistle(1),
			{ sound: "goal", volume: 0.35 },
		]);
		// The user is the home side: the opponent's miss is cheered.
		expect(matchSoundCues(prev, miss)).toEqual([
			whistle(1),
			{ sound: "goal", volume: 0.35 },
		]);
		expect(matchSoundCues(prev, prev)).toEqual([]);
	});

	it("a jump to the end collapses to one goal and one whistle series", () => {
		const prev = state({ minute: 10 });
		const next = state({
			minute: 90,
			events: [
				ev(90, "full-time"),
				ev(80, "goal", { side: "away" }),
				ev(70, "red"),
				ev(60, "goal", { side: "home" }),
				ev(45, "half-time"),
				ev(30, "goal", { side: "away" }),
			],
		});
		expect(matchSoundCues(prev, next)).toEqual([
			whistle(3),
			{ sound: "goal", volume: 1 },
		]);
	});

	it("a user change at 45 inserted below half-time yields nothing", () => {
		const prev = state({ minute: 45, events: [ev(45, "half-time")] });
		const next = state({
			minute: 45,
			events: [ev(45, "half-time"), ev(45, "sub", { by: "player" })],
		});
		expect(matchSoundCues(prev, next)).toEqual([]);
	});
});

describe("the leading side and missed penalties", () => {
	const goals = (...sides: ("home" | "away")[]) =>
		sides.map((side, i) => ev(i + 1, "goal", { side })).reverse();
	/** The goal cue of the last of `sides`, scored in minute `sides.length`. */
	const lastGoal = (
		sides: ("home" | "away")[],
		extra: Partial<SoundState> = {},
	) =>
		matchSoundCues(
			state({ minute: sides.length - 1 }),
			state({ minute: sides.length, events: goals(...sides), ...extra }),
		).find((c) => c.sound === "goal")?.volume;

	it("an away goal that takes the lead is loud, an equaliser is not", () => {
		expect(lastGoal(["away"])).toBe(1);
		expect(lastGoal(["home", "away", "away"])).toBe(1);
		expect(lastGoal(["home", "away"])).toBe(0.35);
	});

	it("a home goal is loud also while still behind", () => {
		expect(lastGoal(["away", "away", "home"])).toBe(1);
	});

	it("on a neutral pitch only the lead is loud", () => {
		const neutral = { neutral: true };
		expect(lastGoal(["home"], neutral)).toBe(1);
		expect(lastGoal(["away"], neutral)).toBe(1);
		expect(lastGoal(["away", "home"], neutral)).toBe(0.7);
		expect(lastGoal(["away", "away", "home"], neutral)).toBe(0.7);
	});

	it("a jump over several goals gives one cue, the loudest", () => {
		const jump = (...sides: ("home" | "away")[]) =>
			matchSoundCues(
				state({ minute: 0 }),
				state({ minute: 20, events: goals(...sides) }),
			).filter((c) => c.sound === "goal");
		// The away side leads after its first goal only.
		expect(jump("away", "home", "home")).toEqual([
			{ sound: "goal", volume: 1 },
		]);
		const behind = matchSoundCues(
			state({ minute: 2, events: goals("home", "home") }),
			state({ minute: 20, events: goals("home", "home", "away", "away") }),
		).filter((c) => c.sound === "goal");
		expect(behind).toEqual([{ sound: "goal", volume: 0.35 }]);
	});

	it("shootout kicks are judged by the shootout score", () => {
		const events = goals("home", "home");
		const cue = (kicks: MatchViewKick[], extra: Partial<SoundState> = {}) =>
			matchSoundCues(
				state({ minute: 120, events, revealedKicks: kicks.slice(0, -1) }),
				state({ minute: 120, events, revealedKicks: kicks, ...extra }),
			).find((c) => c.sound === "goal")?.volume;
		const lead = [kick("home", false), kick("away", true)];
		const level = [kick("home", true), kick("away", true)];
		expect(cue(lead)).toBe(1);
		expect(cue(level)).toBe(0.35);
		expect(cue(level, { neutral: true })).toBe(0.7);
		expect(cue([...level, kick("home", true)], { neutral: true })).toBe(1);
	});

	it("a penalty wasted by the user's opponent is cheered", () => {
		const inPlay = (side: "home" | "away", userSide: SoundState["userSide"]) =>
			matchSoundCues(
				state({ userSide }),
				state({
					minute: 11,
					userSide,
					events: [ev(11, "shot", { side, penalty: true, outcome: "saved" })],
				}),
			);
		const shootout = (
			side: "home" | "away",
			userSide: SoundState["userSide"],
		) =>
			matchSoundCues(
				state({ minute: 120, userSide }),
				state({ minute: 120, userSide, revealedKicks: [kick(side, false)] }),
			);
		const cheer = [whistle(1), { sound: "goal", volume: 0.35 }];
		const groan = [whistle(1), { sound: "oh", volume: 0.8 }];
		for (const cues of [inPlay, shootout]) {
			expect(cues("away", "home")).toEqual(cheer);
			expect(cues("home", "away")).toEqual(cheer);
			expect(cues("home", "home")).toEqual(groan);
			expect(cues("away", "away")).toEqual(groan);
			expect(cues("home", null)).toEqual(groan);
			expect(cues("away", null)).toEqual(groan);
		}
	});
});

describe("goalVolume", () => {
	const at = (home: number, away: number, neutral = false) => ({
		score: { home, away },
		neutral,
	});

	it("the leader and the home side are loud, neutral without a side", () => {
		expect(goalVolume("home", at(1, 0))).toBe(1);
		expect(goalVolume("home", at(1, 2))).toBe(1);
		expect(goalVolume("away", at(0, 1))).toBe(1);
		expect(goalVolume("away", at(1, 1))).toBe(0.35);
		expect(goalVolume("home", at(1, 1, true))).toBe(0.7);
		expect(goalVolume(null, at(1, 0))).toBe(0.7);
	});

	it("a scored home shootout kick is loud, an away one quiet", () => {
		const prev = state({ minute: 120 });
		const home = state({ minute: 120, revealedKicks: [kick("home", true)] });
		const level = state({
			minute: 120,
			revealedKicks: [kick("home", true), kick("away", true)],
		});
		expect(matchSoundCues(prev, home)).toContainEqual({
			sound: "goal",
			volume: 1,
		});
		expect(matchSoundCues(home, level)).toContainEqual({
			sound: "goal",
			volume: 0.35,
		});
	});
});

describe("whistleSchedule", () => {
	it("a free whistle plays a 2-blast series at 0 and 700, then pauses 2000", () => {
		const r = whistleSchedule(5000, 0, 2);
		expect(r.delays).toEqual([0, 700]);
		expect(r.freeAt).toBe(5000 + 700 + 2000);
	});

	it("repeat below 1 counts as 1", () => {
		const r = whistleSchedule(100, 0, 0);
		expect(r.delays).toEqual([0]);
		expect(r.freeAt).toBe(100 + 700);
	});

	it("a resume 1000 ms (1x) or 250 ms (4x) after half-time waits for the pause", () => {
		const half = whistleSchedule(10000, 0, 2);
		expect(half.freeAt - (10000 + 700)).toBeGreaterThanOrEqual(2000);
		const resume1 = whistleSchedule(11000, half.freeAt, 1);
		expect(11000 + (resume1.delays[0] ?? 0)).toBe(half.freeAt);
		const resume4 = whistleSchedule(10250, half.freeAt, 1);
		expect(10250 + (resume4.delays[0] ?? 0)).toBe(half.freeAt);
	});

	it("a single whistle 300 ms after a single one waits until 700 ms", () => {
		const first = whistleSchedule(1000, 0, 1);
		const second = whistleSchedule(1300, first.freeAt, 1);
		expect(1300 + (second.delays[0] ?? 0)).toBe(1700);
	});

	it("a freeAt in the past starts now", () => {
		expect(whistleSchedule(9000, 100, 3).delays).toEqual([0, 700, 1400]);
	});
});
