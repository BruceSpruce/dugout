// Shared runner of the reports built on simulateTrainingRun (training:report, transfers:report,
// generations:report): the options, the world from the database (read-only), the runs of both sides
// in child processes and the output. A worker is the calling script started again (process.argv[1]) with WORKER_FLAG, so a
// CLI only calls runReportCli.

import { type ChildProcess, fork } from "node:child_process";
import { availableParallelism } from "node:os";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
	CAREER_COUNTRIES,
	type CareerCountry,
} from "../src/engine/career-leagues";
import type { DevelopmentReportInput } from "../src/engine/development-report";
import {
	runSeedOf,
	simulateTrainingRun,
	type TrainingRun,
	type TrainingVariant,
} from "../src/engine/training-report";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import { isSquadSource } from "../src/server/engine-input/competition-season";
import { loadWorldInput } from "../src/server/engine-input/world-input";

const WORKER_FLAG = "--training-worker";

/** One side of the comparison: what its runs simulate. */
export type ReportSide = {
	/** B: with the AI coaches' paid training. */
	variant: TrainingVariant;
	/** Whether the runs trade players (simulateTrainingRun `transfers`). */
	transfers: boolean;
	/** Whether players retire and join from the academies. */
	generations: boolean;
	/** Whether one club per tier 1-4 trades as an active user (simulateTrainingRun `trader`). */
	trader?: boolean;
};
type Task = ReportSide & {
	seasons: number;
	runSeed: number;
};
type ToWorker =
	| { type: "input"; input: DevelopmentReportInput }
	| { type: "task"; id: number; task: Task };
type FromWorker =
	| { type: "ready" }
	| { type: "done"; id: number; run: TrainingRun }
	| { type: "error"; id: number; message: string };

export type ReportCli = {
	/** The npm script, for the usage and error texts. */
	name: string;
	/** Seasons of a run without --seasons. */
	defaultSeasons: number;
	/** Runs of each side without --runs. */
	defaultRuns: number;
	/** The two sides, A and B of the report. */
	sides: readonly [ReportSide, ReportSide];
	/** The countries of a run without --countries; missing = England alone, without the option. */
	countries?: readonly CareerCountry[];
	summarize: (
		runsA: TrainingRun[],
		runsB: TrainingRun[],
		opts: { seasons: number; runs: number; seed: number; ms: number },
	) => { lines: string[]; exitCode: number };
};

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

async function main(cli: ReportCli): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const seasons = Number(arg("seasons", String(cli.defaultSeasons)));
	const runs = Number(arg("runs", String(cli.defaultRuns)));
	const seed = Number(arg("seed", "1"));
	const source = arg("source");
	const wanted = cli.countries
		? arg("countries", cli.countries.join(","))?.split(",")
		: undefined;
	const countries = CAREER_COUNTRIES.filter((c) => wanted?.includes(c));
	// England is in every world (the default path of loadWorldInput is England alone).
	if (
		wanted &&
		(wanted.some((c) => !countries.includes(c as CareerCountry)) ||
			!countries.includes("England"))
	) {
		console.error(
			`--countries must be a list of ${CAREER_COUNTRIES.join(", ")} with England`,
		);
		return 1;
	}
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
		console.error(
			`Usage: npm run ${cli.name} -- [--seasons ${cli.defaultSeasons}] [--runs ${cli.defaultRuns}] [--seed 1] [--source generated|api] [--workers N]${cli.countries ? ` [--countries ${CAREER_COUNTRIES.join(",")}]` : ""}`,
		);
		return 1;
	}

	const conn = postgres(url);
	let world: Awaited<ReturnType<typeof loadWorldInput>>;
	try {
		const db = drizzle(conn, { schema });
		try {
			world = await loadWorldInput(
				db,
				source,
				countries.length > 1 ? { countries } : {},
			);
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
		for (const side of cli.sides) {
			tasks.push({ ...side, seasons, runSeed: runSeedOf(seed, r) });
		}
	}
	const results =
		workers === 1
			? tasks.map((task) =>
					simulateTrainingRun(world.input, { ...task, firstYear: POOL_SEASON }),
				)
			: await runParallel(world.input, tasks, workers);
	const report = cli.summarize(
		results.filter((_, i) => i % 2 === 0),
		results.filter((_, i) => i % 2 === 1),
		{ seasons, runs, seed, ms: performance.now() - t0 },
	);
	console.log(
		`piłkarzy ${world.players}, z datą urodzenia ${world.knownBirths}, źródło lig 39–42: ${source ?? "domyślne"}, procesów ${Math.min(workers, tasks.length)}${countries.length > 1 ? `, kraje ${countries.join(" i ")} (jeden rynek)` : ""}`,
	);
	for (const line of report.lines) console.log(line);
	return report.exitCode;
}

/** Entry point of a report script: the report, or a worker of it (see WORKER_FLAG). */
export function runReportCli(cli: ReportCli): void {
	if (process.argv.includes(WORKER_FLAG)) {
		workerMain();
		return;
	}
	main(cli).then(
		(code) => process.exit(code),
		(e: unknown) => {
			console.error(
				`${cli.name} error: ${e instanceof Error ? e.message : String(e)}`,
			);
			process.exit(1);
		},
	);
}
