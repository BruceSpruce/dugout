// Career smoke test with timing: creates a career through the same server functions as the
// routers (src/server/game/*, round-tx.ts), plays world steps with the AI lineup (start, clock to
// 90, finish) and prints per start/finish: ms of the start and of the finish, queries, matches and
// player states written; then sum, median and max, a consistency check of the world and of the
// coach points, and the ranking's top 5 with the human's place. Deletes the career at the end
// unless --keep.
//
// Run:   npm run career:smoke -- [--steps 46] [--club <club id>] [--seed 1] [--keep]
// Needs: DATABASE_URL in .env and a loaded career world (4 leagues + pool).
// --steps: world steps to play (a start of the human's league after a pause covers several).
// --club:  the human's club (a club of tiers 1-4); default a random League Two club.
// Exit:  0 consistency OK, 3 a consistency check failed, 1 error.

import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { stepOfRound, WORLD_STEPS } from "../src/engine/world-calendar";
import * as schema from "../src/server/db/schema";
import { MIN_SQUAD_SIZE } from "../src/server/game/leagues";
import { createCareer, loadCareer } from "../src/server/game/load-career";
import {
	loadStartInput,
	lockLiveRow,
	updateLiveProgress,
} from "../src/server/game/load-match";
import { advanceMatch } from "../src/server/game/match-flow";
import {
	dropStaleRowOnRoundMoved,
	finishInTx,
	startInDb,
} from "../src/server/game/round-tx";

const USAGE =
	"Usage: npm run career:smoke -- [--steps 46] [--club <club id>] [--seed 1] [--keep]";

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

/** Deterministic rng in [0, 1) (mulberry32) for the random club and the step seeds. */
function rngOf(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const median = (xs: number[]): number => {
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length === 0
		? 0
		: s.length % 2 === 1
			? (s[m] ?? 0)
			: ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const steps = Number(arg("steps", String(WORLD_STEPS)));
	const clubArg = arg("club");
	const clubId = clubArg === undefined ? undefined : Number(clubArg);
	const seed = Number(arg("seed", "1"));
	const keep = process.argv.includes("--keep");
	if (
		!Number.isInteger(steps) ||
		steps < 1 ||
		steps > WORLD_STEPS ||
		(clubId !== undefined && !Number.isInteger(clubId)) ||
		!Number.isInteger(seed)
	) {
		console.error(USAGE);
		return 1;
	}

	let queries = 0;
	const conn = postgres(url, { onnotice: () => {} });
	const db = drizzle(conn, {
		schema,
		logger: { logQuery: () => void queries++ },
	});
	const rng = rngOf(seed);
	let gameId: number | null = null;
	try {
		const created = await createCareer(db, {
			clubId,
			coachName: "Smoke",
			rng,
		});
		if (!created.ok) {
			console.error(
				`career:smoke: ${created.error.code} ${JSON.stringify(created.error.params ?? {})}`,
			);
			return 1;
		}
		gameId = created.gameId;
		const id = gameId;
		const first = await loadCareer(db, id);
		if (!first) throw new Error("career not loaded after create");
		console.log(
			`game ${id}: club ${created.clubId}, league ${first.human.leagueApiId} (tier ${first.human.tier}), ${first.competitions.length} competitions`,
		);
		console.log(
			"steps  start_ms  start_q  finish_ms  finish_q  matches  states",
		);

		const startMs: number[] = [];
		const finishMs: number[] = [];
		let played = 0;
		let seasonEnded = false;
		while (played < steps && !seasonEnded) {
			let q0 = queries;
			let t0 = performance.now();
			const row = await startInDb(db, id, Math.floor(rng() * 2 ** 31));
			const tStart = performance.now() - t0;
			const qStart = queries - q0;
			await db.transaction(async (tx) => {
				const locked = await lockLiveRow(tx, id);
				if (!locked) throw new Error("no live row after start");
				const next = advanceMatch(locked, 90);
				if (!next.ok) throw new Error(next.error.code);
				await updateLiveProgress(tx, id, {
					minute: next.minute,
					changes: next.changes,
				});
			});
			q0 = queries;
			t0 = performance.now();
			const summary = await dropStaleRowOnRoundMoved(db, id, () =>
				db.transaction((tx) => finishInTx(tx, id)),
			);
			const tFinish = performance.now() - t0;
			const qFinish = queries - q0;
			const from = row.background.fromStep;
			played += row.round - from + 1;
			seasonEnded = summary.seasonEnded;
			startMs.push(tStart);
			finishMs.push(tFinish);
			const label =
				from === row.round ? `${row.round}` : `${from}-${row.round}`;
			console.log(
				`${label.padStart(5)}  ${tStart.toFixed(0).padStart(8)}  ${String(qStart).padStart(7)}  ${tFinish.toFixed(0).padStart(9)}  ${String(qFinish).padStart(8)}  ${String(summary.results).padStart(7)}  ${String(summary.states).padStart(6)}`,
			);
		}
		const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
		const total = startMs.map((s, i) => s + (finishMs[i] ?? 0));
		console.log(
			`starts ${startMs.length}, world steps ${played}: start sum ${sum(startMs).toFixed(0)} ms, median ${median(startMs).toFixed(0)}, max ${Math.max(...startMs).toFixed(0)}; finish sum ${sum(finishMs).toFixed(0)} ms, median ${median(finishMs).toFixed(0)}, max ${Math.max(...finishMs).toFixed(0)}; step (start+finish) median ${median(total).toFixed(0)}, max ${Math.max(...total).toFixed(0)}`,
		);

		// --- consistency ------------------------------------------------------------------------
		let ok = true;
		const check = (pass: boolean, line: string) => {
			if (!pass) ok = false;
			console.log(`${pass ? "OK  " : "FAIL"} ${line}`);
		};
		const after = await loadCareer(db, id);
		if (!after) throw new Error("career not loaded after the steps");
		// Results of season 1 per competition vs. its fixtures in the steps played.
		const counts = await db.execute<{
			competition_season_id: number;
			stage: "league" | "playoff";
			league_api_id: number;
			name: string;
			total_rounds: number;
			fixtures: number;
			results: number;
		}>(
			sql`select gc.competition_season_id, gc.stage, cs.league_api_id, cs.name,
					(select max(round) from dugout_fixture f where f.competition_season_id = gc.competition_season_id)::int as total_rounds,
					(select count(*) from dugout_fixture f where f.competition_season_id = gc.competition_season_id)::int as fixtures,
					(select count(*) from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
						where r.game_id = ${id} and r.season_no = 1
							and f.competition_season_id = gc.competition_season_id)::int as results
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = ${id} and gc.season_no = 1
				order by gc.tier, gc.competition_season_id`,
		);
		const lastStep = seasonEnded ? WORLD_STEPS : after.step - 1;
		for (const c of counts) {
			const rounds = await db.execute<{ round: number; n: number }>(
				sql`select round, count(*)::int as n from dugout_fixture
					where competition_season_id = ${c.competition_season_id} group by round`,
			);
			// Play-off round r is played in step WORLD_STEPS + r, not on the league calendar.
			const expected = rounds
				.filter((r) =>
					c.stage === "playoff"
						? r.round <= lastStep - WORLD_STEPS
						: stepOfRound(r.round, c.total_rounds) <= lastStep,
				)
				.reduce((a, r) => a + r.n, 0);
			check(
				c.results === expected,
				`${c.name} (${c.league_api_id}${c.stage === "playoff" ? ", play-offs" : ""}): ${c.results} results, expected ${expected} after step ${lastStep} (${c.fixtures} fixtures, ${c.total_rounds} rounds)`,
			);
		}
		check(
			seasonEnded
				? after.seasonNo === 2 && after.step === 1
				: after.seasonNo === 1,
			`position: season ${after.seasonNo}, step ${after.step}${seasonEnded ? " (after step 46: season 2, step 1)" : ""}`,
		);
		if (seasonEnded) {
			const copied = await db.execute<{ stage: string; n: number }>(
				sql`select stage, count(*)::int as n from dugout_game_competition
					where game_id = ${id} and season_no = 2 group by stage`,
			);
			const ofStage = (stage: string) =>
				copied.find((r) => r.stage === stage)?.n ?? 0;
			const leagues = counts.filter((c) => c.stage === "league").length;
			check(
				ofStage("league") === leagues && ofStage("playoff") === 0,
				`world of season 2: ${ofStage("league")} leagues (expected ${leagues}), ${ofStage("playoff")} play-offs (expected 0)`,
			);
		}
		// One club per player and >= 11 players per world club (the squads a start plays with).
		const input = await loadStartInput(db, id);
		if (!input) throw new Error("start input not loaded");
		const clubsOf = new Map<number, number>();
		for (const squad of input.squads.values()) {
			for (const p of squad)
				clubsOf.set(p.playerId, (clubsOf.get(p.playerId) ?? 0) + 1);
		}
		const twice = [...clubsOf.values()].filter((n) => n > 1).length;
		check(twice === 0, `players in two clubs: ${twice} (of ${clubsOf.size})`);
		const worldClubs = new Set(
			input.fixtures.flatMap((f) => [f.homeClubId, f.awayClubId]),
		);
		const short = [...worldClubs].filter(
			(c) => (input.squads.get(c)?.length ?? 0) < MIN_SQUAD_SIZE,
		);
		check(
			short.length === 0,
			`world clubs with >= ${MIN_SQUAD_SIZE} players: ${worldClubs.size - short.length}/${worldClubs.size}${short.length > 0 ? ` (short: ${short.join(", ")})` : ""}`,
		);
		const [states] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from dugout_game_player_state where game_id = ${id}`,
		);
		console.log(`player states of the game: ${states?.n ?? 0}`);
		// Coach points: the ledger, the sums, zero-sum matches, ranks and the human's start.
		const [ledger] = await db.execute<{ rows: number; results: number }>(
			sql`select
					(select count(*) from dugout_game_coach_match where game_id = ${id})::int as rows,
					(select count(*) from dugout_game_result where game_id = ${id})::int as results`,
		);
		check(
			ledger !== undefined && ledger.rows === 2 * ledger.results,
			`coach ledger: ${ledger?.rows ?? 0} rows, expected 2 x ${ledger?.results ?? 0} results`,
		);
		const [sums] = await db.execute<{ seats: number; wrong: number }>(
			sql`select count(*)::int as seats,
					count(*) filter (where abs(h.points - h.seed_points - coalesce(m.delta, 0)) > 1e-6)::int as wrong
				from dugout_game_coach h
				left join (
					select coach_id, sum(delta) as delta from dugout_game_coach_match
					where game_id = ${id} group by coach_id
				) m on m.coach_id = h.id
				where h.game_id = ${id}`,
		);
		check(
			sums?.wrong === 0,
			`points = seed_points + sum of deltas: ${sums?.wrong ?? "?"} wrong of ${sums?.seats ?? 0} seats`,
		);
		const [unbalanced] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from (
					select season_no, fixture_id from dugout_game_coach_match
					where game_id = ${id}
					group by season_no, fixture_id
					having abs(sum(delta)) > 1e-9 or count(*) <> 2
				) x`,
		);
		check(
			unbalanced?.n === 0,
			`matches with two deltas summing to 0: ${unbalanced?.n ?? "?"} wrong`,
		);
		const [ranks] = await db.execute<{
			seats: number;
			distinct_ranks: number;
			min_rank: number | null;
			max_rank: number | null;
		}>(
			sql`select count(*)::int as seats, count(distinct rank)::int as distinct_ranks,
					min(rank) as min_rank, max(rank) as max_rank
				from dugout_game_coach where game_id = ${id}`,
		);
		check(
			ranks?.seats === worldClubs.size &&
				ranks.distinct_ranks === ranks.seats &&
				ranks.min_rank === 1 &&
				ranks.max_rank === ranks.seats,
			`ranks 1..${worldClubs.size}: ${ranks?.distinct_ranks ?? 0} distinct of ${ranks?.seats ?? 0} seats, ${ranks?.min_rank ?? "-"}..${ranks?.max_rank ?? "-"}`,
		);
		const ranking = await db.execute<{
			rank: number | null;
			name: string;
			club_name: string;
			is_human: boolean;
			points: number;
			seed_points: number;
		}>(
			sql`select h.rank, h.name, c.name as club_name, h.is_human, h.points, h.seed_points
				from dugout_game_coach h
				join dugout_club c on c.id = h.club_id
				where h.game_id = ${id}
				order by h.rank`,
		);
		const human = ranking.find((r) => r.is_human);
		check(
			human !== undefined && Number(human.seed_points) === 0,
			`human starts with 0 points: seed_points ${human?.seed_points ?? "?"}`,
		);
		const rankLine = (r: (typeof ranking)[number]) =>
			`${String(r.rank ?? "-").padStart(3)}. ${r.name || "(no name)"} (${r.club_name}): ${Number(r.points).toFixed(1)} pts, start ${Number(r.seed_points).toFixed(1)}`;
		console.log("ranking top 5:");
		for (const r of ranking.slice(0, 5)) console.log(rankLine(r));
		if (human) {
			console.log(`player (of ${ranking.length}):`);
			console.log(rankLine(human));
		}
		console.log(ok ? "consistency OK" : "consistency FAILED");
		return ok ? 0 : 3;
	} finally {
		if (gameId !== null && !keep) {
			await db.delete(schema.game).where(eq(schema.game.id, gameId));
			console.log(`game ${gameId} deleted (use --keep to keep it)`);
		} else if (gameId !== null) {
			console.log(`game ${gameId} kept`);
		}
		await conn.end();
	}
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(
			`career:smoke error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
