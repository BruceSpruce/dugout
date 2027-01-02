// generations:report --background: the options, the background of a career from the database
// (read-only), the runs of both variants in child processes and the output. Workers as in
// scripts/training-runner.ts.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import {
	type BackgroundInput,
	type BackgroundRun,
	simulateBackgroundRun,
} from "../src/engine/background-world";
import { summarizeBackgroundReport } from "../src/engine/generations-report";
import { runSeedOf } from "../src/engine/training-report";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import { isSquadSource } from "../src/server/engine-input/competition-season";
import { loadBackgroundInput } from "../src/server/engine-input/world-input";
import {
	arg,
	defaultWorkers,
	exitWith,
	runParallel,
	WORKER_FLAG,
	workerMain,
} from "./training-runner";

export const BACKGROUND_FLAG = "--background";

type Task = { seasons: number; runSeed: number; anchored: boolean };

export type BackgroundCli = {
	/** The npm script, for the usage and error texts. */
	name: string;
	defaultSeasons: number;
	/** Runs of each variant without --runs. */
	defaultRuns: number;
};

const simulateTask = (input: BackgroundInput, task: Task) =>
	simulateBackgroundRun(input, { ...task, firstYear: POOL_SEASON });

async function main(cli: BackgroundCli): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const seasons = Number(arg("seasons", String(cli.defaultSeasons)));
	const runs = Number(arg("runs", String(cli.defaultRuns)));
	const seed = Number(arg("seed", "1"));
	const workers = Number(arg("workers", String(defaultWorkers())));
	const source = arg("source");
	if (
		(source !== undefined && !isSquadSource(source)) ||
		process.argv.includes("--countries") ||
		![seasons, runs, workers].every((n) => Number.isInteger(n) && n >= 1) ||
		!Number.isInteger(seed)
	) {
		console.error(
			`Usage: npm run ${cli.name} -- ${BACKGROUND_FLAG} [--seasons ${cli.defaultSeasons}] [--runs ${cli.defaultRuns}] [--seed 1] [--source generated|api] [--workers N] (without --countries)`,
		);
		return 1;
	}

	const conn = postgres(url);
	let world: Awaited<ReturnType<typeof loadBackgroundInput>>;
	try {
		world = await loadBackgroundInput(drizzle(conn, { schema }), source);
	} finally {
		await conn.end();
	}

	const t0 = performance.now();
	const tasks: Task[] = [];
	for (let r = 1; r <= runs; r++) {
		for (const anchored of [false, true]) {
			tasks.push({ seasons, runSeed: runSeedOf(seed, r), anchored });
		}
	}
	const results =
		workers === 1
			? tasks.map((task) => simulateTask(world.input, task))
			: await runParallel<BackgroundInput, Task, BackgroundRun>(
					world.input,
					tasks,
					workers,
					[BACKGROUND_FLAG],
				);
	const report = summarizeBackgroundReport(
		world.input.groups.map((g) => g.name),
		results.filter((_, i) => i % 2 === 0),
		results.filter((_, i) => i % 2 === 1),
		{ seasons, runs, seed, ms: performance.now() - t0 },
	);
	console.log(
		`piłkarzy ${world.players}, z datą urodzenia ${world.knownBirths}, źródło: ${source ?? "domyślne"}, procesów ${Math.min(workers, tasks.length)}; kadry i przesunięcia: ${world.sources.join(", ")}`,
	);
	for (const line of report.lines) console.log(line);
	return report.exitCode;
}

/** Entry point of the background report: the report, or a worker of it. */
export function runBackgroundCli(cli: BackgroundCli): void {
	if (process.argv.includes(WORKER_FLAG)) workerMain(simulateTask);
	else exitWith(cli.name, main(cli));
}
