import { describe, expect, it } from "vitest";

import { flatValues } from "./__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "./attributes";
import type {
	DevelopmentLeague,
	DevelopmentReportInput,
} from "./development-report";
import { PAID_TRAINING } from "./paid-training";
import { CAREER_LEAGUE_SIZES, type CareerLeagueId } from "./season-transition";
import {
	AI_SESSIONS_RANGE,
	applyTransfers,
	buildTrainingReport,
	limitBreachesOf,
	runSeedOf,
	simulateTrainingRun,
	summarizeTrainingReport,
	type TrainingRun,
	trackedClubs,
	tradeActively,
} from "./training-report";
import {
	leagueFloors,
	type PlannedTransfer,
	planTransferWindow,
	progressOf,
	purchaseReserve,
	requestSeeds,
	TRANSFERS,
	type TransferClub,
	type TransferInput,
} from "./transfers";

const LEAGUES: [CareerLeagueId, number][] = [
	[39, 1],
	[40, 2],
	[41, 3],
	[42, 4],
	[900001, 5],
	[900002, 5],
];

const SPEC: [Position, number][] = [
	["Goalkeeper", 2],
	["Defender", 5],
	["Midfielder", 5],
	["Attacker", 3],
];

/**
 * The smallest world transitionWorld accepts: the six career leagues at their real sizes (140
 * clubs), 15 players per club, strength falling with the tier and the table place.
 */
function world(): DevelopmentReportInput {
	let clubId = 0;
	let playerId = 0;
	const leagues: DevelopmentLeague[] = [];
	const squads = new Map<number, PlayerAttributes[]>();
	const birthDates = new Map<number, string | null>();
	for (const [leagueApiId, tier] of LEAGUES) {
		const clubs: DevelopmentLeague["clubs"] = [];
		for (let k = 0; k < CAREER_LEAGUE_SIZES[leagueApiId]; k++) {
			clubId++;
			clubs.push({ clubId, name: `C${clubId}` });
			const level = 80 - tier * 8 - k * 0.5;
			const squad: PlayerAttributes[] = [];
			for (const [position, n] of SPEC) {
				for (let i = 0; i < n; i++) {
					playerId++;
					const values = flatValues(level - i);
					squad.push({
						playerId,
						name: `P${playerId}`,
						clubId,
						position,
						minutes: 2000,
						...aggregateAttributes(values, position),
						values,
						heightCm: null,
					});
					// Young, prime, old and unknown ages.
					const born = [2003, 1998, 1990, null][playerId % 4] ?? null;
					birthDates.set(playerId, born === null ? null : `${born}-03-15`);
				}
			}
			squads.set(clubId, squad);
		}
		leagues.push({ leagueApiId, tier, clubs });
	}
	return { leagues, squads, birthDates };
}

const input = world();
const opts = { seasons: 2, engine: "analytic" as const, firstYear: 2024 };
const run = (variant: "A" | "B", runSeed = 5) =>
	simulateTrainingRun(input, { ...opts, runSeed, variant });
const a = run("A");
const b = run("B");

describe("trackedClubs", () => {
	it("picks the middle club of the first league of every tier 1-4", () => {
		const tracked = trackedClubs(input);
		expect([...tracked.values()]).toEqual([1, 2, 3, 4]);
		for (const [clubId, tier] of tracked) {
			const league = input.leagues.find((l) => l.tier === tier);
			const ids = league?.clubs.map((c) => c.clubId) ?? [];
			expect(ids).toContain(clubId);
			// Strength falls with the club id inside a league: the middle one by strength.
			expect(ids.indexOf(clubId)).toBe(Math.floor(ids.length / 2));
		}
	});
});

describe("simulateTrainingRun", () => {
	it("is plain data and deterministic", () => {
		expect(JSON.parse(JSON.stringify(b))).toEqual(b);
		expect(run("B")).toEqual(b);
		expect(run("B", 6)).not.toEqual(b);
	});

	it("A never trains, B does: sessions, spending, injuries and gains", () => {
		const sessions = (r: TrainingRun) =>
			r.training.flat().reduce((n, t) => n + t.sessions, 0);
		expect(sessions(a)).toBe(0);
		expect(a.minBalanceAfterPay).toBe(Number.POSITIVE_INFINITY);
		expect(sessions(b)).toBeGreaterThan(0);
		expect(b.minBalanceAfterPay).toBeGreaterThanOrEqual(0);
		const t = b.training[0]?.find((x) => x.tier === 1);
		expect(t?.coaches).toBe(CAREER_LEAGUE_SIZES[39] - 1);
		expect(t?.points).toHaveLength(t?.coaches ?? 0);
		expect(t?.spent).toBeGreaterThan(0);
		// Season 1 is the same world in both variants (training acts after the matches).
		expect(b.seasons[0]?.map((x) => x.pointsStd)).toEqual(
			a.seasons[0]?.map((x) => x.pointsStd),
		);
	});

	it("follows the always-training clubs in both variants", () => {
		for (const r of [a, b]) {
			expect(r.tracked.map((t) => t.startTier)).toEqual([1, 2, 3, 4]);
			for (const t of r.tracked) expect(t.seasons).toHaveLength(2);
		}
		for (const t of b.tracked) {
			// Trains at every step it can afford until the limit: far more than an AI coach.
			expect(t.seasons[0]?.sessions).toBeGreaterThan(10);
			expect(t.seasons[0]?.spent).toBeGreaterThan(0);
		}
		for (const t of a.tracked) expect(t.seasons[0]?.sessions).toBe(0);
		// The same club in A has more points left at the end of season 1.
		for (const [i, t] of b.tracked.entries()) {
			expect(t.seasons[0]?.points).toBeLessThan(
				a.tracked[i]?.seasons[0]?.points ?? 0,
			);
		}
	});
});

describe("tradeActively", () => {
	/** The world with squads doubled in size, so that everybody can sell. */
	const squads = new Map(
		[...input.squads].map(([clubId, squad]) => [
			clubId,
			squad.flatMap((p) => [p, { ...p, playerId: p.playerId + 100_000 }]),
		]),
	);
	const seats = input.leagues.flatMap((l) =>
		l.clubs.map(
			(c): TransferClub => ({
				clubId: c.clubId,
				coachId: c.clubId,
				tier: l.tier,
				points: 20_000 / 5 ** l.tier,
				formation: "4-3-3",
			}),
		),
	);
	const seedOf = requestSeeds(3, { seasonNo: 5, window: "summer" });
	/** The user holds the club in the middle of tier 2; `wantsAway` are places in his squad. */
	const open = (points: number, wantsAway: number[] = [], aiFirst = false) => {
		const club = seats.find((c) => c.clubId === 32) as TransferClub;
		const own = squads.get(32) ?? [];
		const clubs = seats.filter((c) => c !== club);
		const byTier = new Map(
			[1, 2, 3, 4, 5].map((tier) => [
				tier,
				new Map(
					seats
						.filter((c) => c.tier === tier)
						.map((c) => [c.clubId, squads.get(c.clubId) ?? []] as const),
				),
			]),
		);
		const start: TransferInput = {
			window: "summer",
			clubs,
			squads,
			ages: new Map(
				[...squads.values()].flat().map((p) => [p.playerId, 27] as const),
			),
			injuredIds: new Set(),
			floors: leagueFloors(byTier, new Map()),
			wantsAway: new Set(wantsAway.map((i) => own[i]?.playerId ?? 0)),
			progress: progressOf([]),
		};
		const before = structuredClone(start);
		const moves = aiFirst ? planTransferWindow(start, () => 0) : [];
		const input = {
			...start,
			squads: applyTransfers(squads, moves),
			progress: progressOf(moves),
		};
		const result = tradeActively(
			{ input, moves, exemptIds: new Set() },
			{ ...club, points },
			seedOf,
		);
		expect(start).toEqual(before);
		return result;
	};
	const ownMoves = (moves: PlannedTransfer[]) => ({
		bought: moves.filter((m) => m.toClubId === 32),
		sold: moves.filter((m) => m.fromClubId === 32),
	});

	it("buys and sells within the balance and the limits", () => {
		const { open: after, points, minBalance } = open(3000);
		const { bought, sold } = ownMoves(after.moves);
		expect(bought.length).toBeGreaterThan(0);
		expect(sold.length).toBeGreaterThan(0);
		expect(after.moves).toHaveLength(bought.length + sold.length);
		expect(limitBreachesOf("summer", after.moves, after.exemptIds)).toBe(0);
		expect(minBalance).toBeGreaterThanOrEqual(0);
		const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
		expect(points).toBeCloseTo(
			3000 - sum(bought.map((m) => m.price)) + sum(sold.map((m) => m.income)),
			6,
		);
		for (const m of after.moves) {
			const squad = after.input.squads.get(m.toClubId) ?? [];
			expect(squad.filter((p) => p.playerId === m.playerId)).toHaveLength(1);
			const other = m.toClubId === 32 ? m.fromClubId : m.toClubId;
			const now = after.input.clubs.find((c) => c.clubId === other)?.points;
			expect(now).not.toBe(seats.find((c) => c.clubId === other)?.points);
		}
	});

	it("keeps the reserve after every purchase, whatever the balance", () => {
		const reserve = purchaseReserve(2);
		let bought = 0;
		for (let points = reserve; points <= 2000; points += 97) {
			const { open: after, minBalance } = open(points);
			bought += ownMoves(after.moves).bought.length;
			expect(minBalance).toBeGreaterThanOrEqual(reserve - 1e-6);
		}
		expect(bought).toBeGreaterThan(0);
	});

	it("buys nothing without points", () => {
		expect(ownMoves(open(0).open.moves).bought).toEqual([]);
	});

	it("keeps a player who asks to leave when it can pay, else sells him past the limit", () => {
		const rich = open(3000, [0, 2, 7]);
		expect(rich.kept).toBeGreaterThan(0);
		expect(rich.keepCost).toBeGreaterThan(0);
		expect(rich.open.exemptIds.size).toBe(0);

		const poor = open(0, [0, 2, 7]);
		expect(poor.open.exemptIds.size).toBeGreaterThan(0);
		const { sold } = ownMoves(poor.open.moves);
		expect(sold.filter((m) => m.onRequest).map((m) => m.playerId)).toEqual([
			...poor.open.exemptIds,
		]);
		expect(sold.filter((m) => !m.onRequest)).toHaveLength(
			TRANSFERS.limits.summer,
		);
		expect(
			limitBreachesOf("summer", poor.open.moves, poor.open.exemptIds),
		).toBe(0);
		expect(
			limitBreachesOf("summer", poor.open.moves, new Set()),
		).toBeGreaterThan(0);
	});

	it("goes on from the AI window: its players and limits are used up", () => {
		const fresh = open(3000).open;
		const { moves, exemptIds, input: after } = open(3000, [], true).open;
		const own = (m: PlannedTransfer) =>
			m.toClubId === 32 || m.fromClubId === 32;
		const first = moves.findIndex(own);
		expect(first).toBeGreaterThan(0);
		expect(moves.slice(first).every(own)).toBe(true);
		expect(moves.slice(first)).not.toEqual(fresh.moves);
		expect(new Set(moves.map((m) => m.playerId)).size).toBe(moves.length);
		expect(limitBreachesOf("summer", moves, exemptIds)).toBe(0);
		expect(after.progress).toEqual(progressOf(moves));
	});
});

describe("season limit", () => {
	it("an always-training club stops at 15 sessions and starts again next season", () => {
		const max = PAID_TRAINING.maxSessionsPerSeason;
		const sessions = b.tracked.flatMap((t) => t.seasons.map((s) => s.sessions));
		for (const n of sessions) expect(n).toBeLessThanOrEqual(max);
		// The limit binds, in both seasons of at least one club.
		expect(
			b.tracked.some((t) => t.seasons.every((s) => s.sessions === max)),
		).toBe(true);
	});
});

describe("summarizeTrainingReport", () => {
	const meta = { seasons: 2, runs: 1, seed: 5, ms: 0 };
	const report = summarizeTrainingReport([a], [b], meta);

	it("prints a PASS/FAIL line, a row per tier and the tracked clubs", () => {
		expect(report.lines.at(-1)).toMatch(/^→ (PASS|FAIL)/);
		expect(report.exitCode).toBe(report.failed.length === 0 ? 0 : 1);
		expect(report.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
		expect(report.tracked.map((t) => t.startTier)).toEqual([1, 2, 3, 4]);
		expect(report.aiSessions).toBeGreaterThan(0);
		expect(report.lines.join("\n")).toContain(
			`limit ${PAID_TRAINING.maxSessionsPerSeason} sesji na sezon, cena ${PAID_TRAINING.priceShare}`,
		);
		expect(report.lines.join("\n")).toContain("dopuszczalne 0.67–2.67");
	});

	const fails = (mutate: (r: TrainingRun) => void, what: string) => {
		const copy = structuredClone(b);
		mutate(copy);
		const r = summarizeTrainingReport([a], [copy], meta);
		expect(r.exitCode).toBe(1);
		expect(r.failed.join()).toContain(what);
	};

	it("fails a balance below zero", () => {
		fails((r) => {
			r.minBalanceAfterPay = -0.5;
		}, "saldo");
	});

	it("fails too many or too few AI sessions", () => {
		fails((r) => {
			for (const s of r.training.flat()) s.sessions = 0;
		}, "sesje AI");
		fails((r) => {
			for (const s of r.training.flat()) s.sessions = s.coaches * 20;
		}, "sesje AI");
		expect(AI_SESSIONS_RANGE.min).toBeLessThan(AI_SESSIONS_RANGE.max);
	});

	it("fails coach points below half of A", () => {
		fails((r) => {
			for (const s of r.training.at(-1) ?? []) {
				s.points = s.points.map((p) => p * 0.1);
			}
		}, "mediana punktów");
	});

	it("fails a squad that runs away and a training that does not pay", () => {
		fails((r) => {
			for (const t of r.tracked) {
				for (const s of t.seasons) s.overall += 20;
			}
		}, "ucieczka siły");
		fails((r) => {
			for (const t of r.tracked) {
				for (const s of t.seasons) {
					s.attack -= 5;
					s.defense -= 5;
				}
			}
		}, "nie opłaca");
	});

	it("fails a mean overall of the tier above A + 1.5", () => {
		fails((r) => {
			for (const s of r.seasons.at(-1) ?? []) s.meanOverall += 2;
		}, "overall poziom");
	});

	it("fails a points spread above both limits", () => {
		fails((r) => {
			for (const s of r.seasons.flat()) s.pointsStd = 40;
		}, "std pkt");
	});
});

describe("buildTrainingReport", () => {
	it("is the sequential run of the same tasks", () => {
		const seed = 9;
		const built = buildTrainingReport(input, {
			seasons: 2,
			runs: 1,
			seed,
			engine: "analytic",
			firstYear: 2024,
			now: () => 0,
		});
		const runSeed = runSeedOf(seed, 1);
		const manual = summarizeTrainingReport(
			[run("A", runSeed)],
			[run("B", runSeed)],
			{ seasons: 2, runs: 1, seed, ms: 0 },
		);
		expect(built.lines).toEqual(manual.lines);
	});
});
