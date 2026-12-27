// Calibration report: simulated seasons vs. the real league and PRD ranges for one imported (league, season). Read-only unless --fit or --mark-ready.
//
// Run:   npm run calibration:report -- --league 39 --season 2024 [--source generated|api [--fit] [--mark-ready]] [--seasons 100] [--seed 1] [--club <name|apiId>] [--coach-effect]
// Needs: DATABASE_URL in .env.
// --fit (with --source, needs league results or a fixed target, src/engine/calibration-targets.ts):
//         fits strengthBeta and logBaseGoals of the version to the real (target) goals per match and points spread (30 seasons, seed 2), saves them (also when not
//         converged: best found) and reports on the saved model. A version with a club below 11
//         players is skipped and keeps its parameters.
// --mark-ready (with --source api): sets ready_at of the api version on PASS with every club >= 11
//         players (new games then use real squads), clears it otherwise and prints why.
// --coach-effect (read-only, not with --fit/--mark-ready): every simulation with the coach effect,
//         each club's coach at the career-start points of its place in the real final table.
// Promotion mode (read-only):
//        npm run calibration:report -- --promotion [--season 2024] [--source generated|api] [--seasons 200] [--seed 1]
//        per tier boundary of the career world the share of promoted clubs relegated again (the real
//        relegated clubs of the upper league replaced by the real promoted ones; pool winners are
//        simulated), then leagues 39-42 without and with the tier strength offset. --source picks the
//        version of leagues 39-42; the pool groups use their only version.
// Exit:  0 pass, 3 a gate failed (league stats, lineup test, --mark-ready refused, or --fit skipped for short squads), 1 error (usage, unknown club, season not loaded, --fit without results and target).

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import {
	buildPromotionReport,
	type PromotionLeague,
} from "../src/engine/calibration-report";
import type { CareerLeagueId } from "../src/engine/season-transition";
import { POOL_SEASON } from "../src/import/world/england";
import * as schema from "../src/server/db/schema";
import {
	calibrateVersion,
	type ReadyDecision,
} from "../src/server/engine-input/calibrate-version";
import {
	findCompetitionSeason,
	isSquadSource,
	type SquadSource,
} from "../src/server/engine-input/competition-season";
import { loadSeasonInput } from "../src/server/engine-input/season-input";
import {
	POOL_TIER,
	REPORT_LEAGUES,
	worldSquads,
} from "../src/server/game/world";

const USAGE =
	"Usage: npm run calibration:report -- --league 39 --season 2024 [--source generated|api [--fit] [--mark-ready]] [--seasons 100] [--seed 1] [--club <name|apiId>] [--coach-effect]\n       npm run calibration:report -- --promotion [--season 2024] [--source generated|api] [--seasons 200] [--seed 1]";

function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

/** --promotion: the English career leagues of one season, one club per player as in the game. */
async function runPromotion(
	url: string,
	opts: {
		season: number;
		source: SquadSource | undefined;
		seasons: number;
		seed: number;
	},
): Promise<number> {
	const conn = postgres(url);
	try {
		const db = drizzle(conn, { schema });
		const leagues: PromotionLeague[] = [];
		for (const { tier, leagueApiId } of REPORT_LEAGUES) {
			const id = await findCompetitionSeason(
				db,
				leagueApiId,
				opts.season,
				tier === POOL_TIER ? undefined : opts.source,
			);
			const input = id === undefined ? null : await loadSeasonInput(db, id);
			if (!input) {
				console.error(`Season ${leagueApiId}/${opts.season} not loaded`);
				return 1;
			}
			leagues.push({
				...input,
				tier,
				leagueApiId: leagueApiId as CareerLeagueId,
			});
		}
		const clubOf = worldSquads(
			leagues.flatMap((l) =>
				l.players.map((p) => ({
					playerId: p.playerId,
					clubId: p.clubId,
					tier: l.tier,
					minutes: p.minutes,
					rating: p.ratingMinutes,
				})),
			),
			leagues.flatMap((l) => l.clubs),
		);
		const report = buildPromotionReport(
			{ season: String(opts.season), leagues, clubOf },
			{ seasons: opts.seasons, seed: opts.seed },
		);
		for (const line of report.lines) console.log(line);
		return report.exitCode;
	} finally {
		await conn.end();
	}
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
	const fit = process.argv.includes("--fit");
	const coachEffect = process.argv.includes("--coach-effect");
	if (coachEffect && (fit || markReady)) {
		console.error(
			"--coach-effect only measures and writes nothing — drop --fit and --mark-ready",
		);
		return 1;
	}
	if (process.argv.includes("--promotion")) {
		if (
			fit ||
			markReady ||
			coachEffect ||
			club !== undefined ||
			arg("league") !== undefined
		) {
			console.error(
				"--promotion measures the whole career world and writes nothing — drop --league, --club, --fit, --mark-ready and --coach-effect",
			);
			return 1;
		}
		const year = Number(arg("season", String(POOL_SEASON)));
		if (
			!Number.isInteger(year) ||
			!Number.isInteger(seasons) ||
			seasons < 1 ||
			!Number.isInteger(seed)
		) {
			console.error(USAGE);
			return 1;
		}
		return runPromotion(url, { season: year, source, seasons, seed });
	}
	if (fit && source === undefined) {
		console.error("--fit needs --source generated|api");
		return 1;
	}
	if (fit && club !== undefined) {
		// The fit is per league and writes to the DB before the report validates --club.
		console.error("--fit fits the whole league — drop --club");
		return 1;
	}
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
		const notLoaded = "Season not loaded — run npm run import:season first";
		if (id === undefined) {
			console.error(notLoaded);
			return 1;
		}
		const result = await calibrateVersion(db, {
			competitionSeasonId: id,
			league,
			season,
			source,
			fit,
			markReady,
			seasons,
			seed,
			club,
			coachEffect,
		});
		let exitCode: number;
		let decision: ReadyDecision | undefined;
		switch (result.kind) {
			case "notLoaded":
				console.error(notLoaded);
				return 1;
			case "noResults":
				console.error(
					`--fit needs league results or a fixed target — ${league}/${season} has neither`,
				);
				return 1;
			case "shortSquads":
				exitCode = 3;
				decision = result.decision;
				console.log(
					`kalibracja ${league}/${season} (${source}) pominięta: ${result.short.length} klub(y) bez grywalnej kadry`,
				);
				console.log("→ FAIL (kadry)");
				break;
			case "report": {
				exitCode = result.exitCode;
				decision = result.decision;
				if (result.fitted) {
					const m = result.fitted;
					console.log(
						`model ${league}/${season} ${source}: strengthBeta ${m.strengthBeta.toFixed(4)} logBaseGoals ${m.logBaseGoals.toFixed(4)} (iteracji ${m.iterations}, zbieżne ${m.converged ? "tak" : "nie"})`,
					);
				}
				const out = exitCode === 1 ? console.error : console.log;
				for (const line of result.lines) out(line);
				break;
			}
		}
		if (!decision) return exitCode;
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
