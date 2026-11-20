// Calibration report: simulated seasons vs. the real league and PRD ranges for one imported (league, season). Read-only.
//
// Run:   npm run calibration:report -- --league 39 --season 2024 [--source generated|api [--mark-ready]] [--seasons 100] [--seed 1] [--club <name|apiId>]
// Needs: DATABASE_URL in .env.
// --mark-ready (with --source api): sets ready_at of the api version on PASS with every club >= 11
//         players (new games then use real squads), clears it otherwise and prints why.
// Exit:  0 pass, 3 a gate failed (league stats, lineup test, or --mark-ready refused), 1 error (usage, unknown club, season not loaded).

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { buildCalibrationReport } from "../src/engine/calibration-report";
import * as schema from "../src/server/db/schema";
import {
	findCompetitionSeason,
	isSquadSource,
	loadShortSquads,
	readyDecision,
	setSeasonReady,
} from "../src/server/engine-input/competition-season";
import { loadSeasonInput } from "../src/server/engine-input/season-input";
import { MIN_SQUAD_SIZE } from "../src/server/game/leagues";

const USAGE =
	"Usage: npm run calibration:report -- --league 39 --season 2024 [--source generated|api [--mark-ready]] [--seasons 100] [--seed 1] [--club <name|apiId>]";

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const league = Number(arg("league", "39"));
	const season = Number(arg("season"));
	const source = arg("source");
	if (source !== undefined && !isSquadSource(source)) {
		console.error("--source must be generated or api");
		return 1;
	}
	const seasons = Number(arg("seasons", "100"));
	const seed = Number(arg("seed", "1"));
	const club = arg("club");
	const markReady = process.argv.includes("--mark-ready");
	if (markReady && source !== "api") {
		console.error("--mark-ready needs --source api");
		return 1;
	}
	if (markReady && Number(arg("seasons", "100")) < 100) {
		console.error(
			"--mark-ready needs --seasons 100 or more (a quick pass must not move the gate)",
		);
		return 1;
	}
	if (
		!Number.isInteger(league) ||
		!Number.isInteger(season) ||
		!Number.isInteger(seasons) ||
		seasons < 1 ||
		!Number.isInteger(seed)
	) {
		console.error(USAGE);
		return 1;
	}
	const conn = postgres(url);
	try {
		const db = drizzle(conn, { schema });
		const id = await findCompetitionSeason(db, league, season, source);
		const input = id === undefined ? null : await loadSeasonInput(db, id);
		if (!input) {
			console.error("Season not loaded — run npm run import:season first");
			return 1;
		}
		// A version with an empty squad cannot be simulated meaningfully: refuse it before the run.
		const short =
			id === undefined ? [] : await loadShortSquads(db, id, MIN_SQUAD_SIZE);
		let exitCode: number;
		if (markReady && short.length > 0) {
			exitCode = 3;
			console.log(
				`kalibracja ${league}/${season} (api) pominięta: ${short.length} klub(y) bez grywalnej kadry`,
			);
			console.log("→ FAIL (kadry)");
		} else {
			const report = buildCalibrationReport(
				{ season: `${league}/${season}`, ...input },
				{ seasons, seed, club },
			);
			const out = report.exitCode === 1 ? console.error : console.log;
			for (const line of report.lines) out(line);
			exitCode = report.exitCode;
		}
		if (!markReady || id === undefined || exitCode === 1) return exitCode;
		const decision = readyDecision({
			exitCode,
			shortSquads: short,
			minSquad: MIN_SQUAD_SIZE,
		});
		await setSeasonReady(db, id, decision.ready);
		console.log(
			decision.ready
				? `ready_at ${league}/${season} api: ustawione (nowe gry na prawdziwych kadrach)`
				: `ready_at ${league}/${season} api: puste — ${decision.reasons.join("; ")}`,
		);
		return decision.ready ? 0 : 3;
	} finally {
		await conn.end();
	}
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(
			`calibration:report error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
