// Transfer market balance report (read-only): the career world over several seasons without paid
// training and transfers (A) and with both, by the AI coaches (B; src/engine/transfers-report.ts),
// both with the generations of players (retirements, academies);
// prints per tier the transfers, prices, directions, coach points, squad strength and points spread,
// and gates the prices and the number of transfers. Both countries share the market by default
// (--countries England: the world of England alone).
//
// With --trader: the world of B against the same world in which one club per country and tier 1-4
// trades as an active user after every AI window (summarizeTraderReport), with gates of its own.
//
// Run:   npm run transfers:report -- [--trader] [--seasons 10] [--runs 15] [--seed 1] [--source generated|api] [--workers N]
//        [--countries England,Spain]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as development:report).
// The runs go to child processes as in training:report (scripts/training-runner.ts); the result is
// the same as a sequential run with the same seed.
// Exit:  0 pass, 1 gate failed or error.

import { CAREER_COUNTRIES } from "../src/engine/career-leagues";
import {
	summarizeTraderReport,
	summarizeTransfersReport,
} from "../src/engine/transfers-report";
import { type ReportSide, runReportCli } from "./training-runner";

const ai: ReportSide = { variant: "B", transfers: true, generations: true };

runReportCli({
	name: "transfers:report",
	defaultSeasons: 10,
	// 5 runs are too noisy for the immediate relegations (3 pp between seeds).
	defaultRuns: 15,
	countries: CAREER_COUNTRIES,
	// The worker processes get no options: their tasks carry the side.
	...(process.argv.includes("--trader")
		? {
				sides: [ai, { ...ai, trader: true }] as const,
				summarize: summarizeTraderReport,
			}
		: {
				sides: [{ ...ai, variant: "A" }, ai] as const,
				summarize: summarizeTransfersReport,
			}),
});
