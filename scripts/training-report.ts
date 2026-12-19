// Paid training balance report (read-only): the career world over several seasons without (A) and
// with (B) the AI coaches' paid training sessions (src/engine/training-report.ts); prints per tier
// the sessions, spending, coach points, squad strength and points spread, and gates the price and
// the AI frequency.
//
// Run:   npm run training:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api] [--workers N]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as development:report).
// The runs and variants are independent simulations: the world is loaded once and they run in
// child processes (at most min(10, half the CPUs); --workers 1 = in this process); the result is
// the same as a sequential run with the same seed.
// Exit:  0 pass, 1 gate failed or error.

import { type ChildProcess, fork } from "node:child_process";
import { availableParallelism } from "node:os";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import type { DevelopmentReportInput } from "../src/engine/development-report";
import {
	runSeedOf,
	simulateTrainingRun,
	summarizeTrainingReport,
	type TrainingRun,
	type TrainingVariant,
} from "../src/engine/training-report";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import { isSquadSource } from "../src/server/engine-input/competition-season";
import { loadWorldInput } from "../src/server/engine-input/world-input";

const USAGE =
	"Usage: npm run training:report -- [--seasons 10] [--runs 5] [--seed 1] [--source generated|api] [--workers N]";

const WORKER_FLAG = "--training-worker";

type Task = { seasons: number; runSeed: number; variant: TrainingVariant };
type ToWorker =
	| { type: "input"; input: DevelopmentReportInput }
	| { type: "task"; id: number; task: Task };
type FromWorker =
	| { type: "ready" }
	| { type: "done"; id: number; run: TrainingRun }
	| { type: "error"; id: number; message: string };

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

/** Child process: gets the world once, then runs the tasks it is sent. */
function workerMain(): void {
	let input: DevelopmentReportInput | null = null;
	const send = (m: FromWorker) => process.send?.(m);
	process.on("message", (m: ToWorker) => {
		if (m.type === "input") {
			input = m.input;
			send({ type: "ready" });
			return;
		}
		try {
			if (!input) throw new Error("task before the world");
			const run = simulateTrainingRun(input, {
				...m.task,
				firstYear: POOL_SEASON,
			});
			send({ type: "done", id: m.id, run });
		} catch (e) {
			send({
				type: "error",
				id: m.id,
				message: e instanceof Error ? e.message : String(e),
			});
		}
	});
}

/** Runs the tasks on `workers` child processes; results in the order of `tasks`. */
function runParallel(
	input: DevelopmentReportInput,
	tasks: Task[],
	workers: number,
): Promise<TrainingRun[]> {
	return new Promise((resolve, reject) => {
		const results: TrainingRun[] = [];
		let next = 0;
		let done = 0;
		let settled = false;
		const children: ChildProcess[] = [];
		/** Workers without a task left, ended by this process. */
		const dismissed = new Set<ChildProcess>();
		const finish = (error?: Error) => {
			if (settled) return;
			settled = true;
			for (const c of children) c.kill();
			if (error) reject(error);
			else resolve(results);
		};
		const feed = (child: ChildProcess) => {
			const id = next++;
			const task = tasks[id];
			if (!task) {
				dismissed.add(child);
				child.kill();
				return;
			}
			child.send({ type: "task", id, task } satisfies ToWorker);
		};
		for (let w = 0; w < Math.min(workers, tasks.length); w++) {
			const script = process.argv[1];
			if (!script) throw new Error("no script path");
			const child = fork(script, [WORKER_FLAG], {
				serialization: "advanced",
				execArgv: process.execArgv,
			});
			children.push(child);
			child.on("message", (m: FromWorker) => {
				if (m.type === "ready") feed(child);
				else if (m.type === "error") finish(new Error(m.message));
				else {
					results[m.id] = m.run;
					done++;
					if (done === tasks.length) finish();
					else feed(child);
				}
			});
			child.on("exit", (code, signal) => {
				// Also a worker killed from outside (out of memory): its task would never come back and
				// the process would end with exit code 0 and no report.
				if (!dismissed.has(child)) {
					finish(new Error(`worker exited with ${signal ?? `code ${code}`}`));
				}
			});
			child.send({ type: "input", input } satisfies ToWorker);
		}
	});
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const seasons = Number(arg("seasons", "10"));
	const runs = Number(arg("runs", "5"));
	const seed = Number(arg("seed", "1"));
	const source = arg("source");
	const workers = Number(
		arg(
			"workers",
			String(Math.max(1, Math.min(10, Math.floor(availableParallelism() / 2)))),
		),
	);
	if (source !== undefined && !isSquadSource(source)) {
		console.error("--source must be generated or api");
		return 1;
	}
	if (
		!Number.isInteger(seasons) ||
		seasons < 1 ||
		!Number.isInteger(runs) ||
		runs < 1 ||
		!Number.isInteger(seed) ||
		!Number.isInteger(workers) ||
		workers < 1
	) {
		console.error(USAGE);
		return 1;
	}

	const conn = postgres(url);
	let world: Awaited<ReturnType<typeof loadWorldInput>>;
	try {
		const db = drizzle(conn, { schema });
		try {
			world = await loadWorldInput(db, source);
		} catch (e) {
			console.error(e instanceof Error ? e.message : String(e));
			return 1;
		}
	} finally {
		await conn.end();
	}

	const t0 = performance.now();
	const tasks: Task[] = [];
	for (let r = 1; r <= runs; r++) {
		for (const variant of ["A", "B"] as const) {
			tasks.push({ seasons, runSeed: runSeedOf(seed, r), variant });
		}
	}
	const results =
		workers === 1
			? tasks.map((task) =>
					simulateTrainingRun(world.input, { ...task, firstYear: POOL_SEASON }),
				)
			: await runParallel(world.input, tasks, workers);
	const report = summarizeTrainingReport(
		results.filter((_, i) => i % 2 === 0),
		results.filter((_, i) => i % 2 === 1),
		{ seasons, runs, seed, ms: performance.now() - t0 },
	);
	console.log(
		`piłkarzy ${world.players}, z datą urodzenia ${world.knownBirths}, źródło lig 39–42: ${source ?? "domyślne"}, procesów ${Math.min(workers, tasks.length)}`,
	);
	for (const line of report.lines) console.log(line);
	return report.exitCode;
}

if (process.argv.includes(WORKER_FLAG)) {
	workerMain();
} else {
	main().then(
		(code) => process.exit(code),
		(e: unknown) => {
			console.error(
				`training:report error: ${e instanceof Error ? e.message : String(e)}`,
			);
			process.exit(1);
		},
	);
}
