// Starts the import process (scripts/data-import.ts) detached from the app. The API key is in neither
// the arguments nor the environment: the process reads it from the database.

import { spawn } from "node:child_process";

/** Arguments of `node`; the script path is plain text, so the bundler leaves scripts/ alone. */
export function launchArgs(league: number): string[] {
	return [
		"--import",
		"tsx",
		"scripts/data-import.ts",
		"--league",
		String(league),
	];
}

/** Environment of the process: the app's own without the timer's key and without node flags. */
export function launchEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const { API_FOOTBALL_KEY: _key, NODE_OPTIONS: _options, ...rest } = env;
	return rest;
}

/** Resolves once the process runs; rejects when it could not be started. */
export function launchImport(league: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, launchArgs(league), {
			cwd: process.cwd(),
			env: launchEnv(process.env),
			detached: true,
			stdio: "ignore",
		});
		// Stays after the start: an unhandled `error` event would stop the app.
		child.on("error", reject);
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}
