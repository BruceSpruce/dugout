// Transfer market balance report (read-only): the career world over several seasons without paid
// training and transfers (A) and with both, by the AI coaches (B; src/engine/transfers-report.ts),
// both with the generations of players (retirements, academies);
// prints per tier the transfers, prices, directions, coach points, squad strength and points spread,
// and gates the prices and the number of transfers.
//
// Run:   npm run transfers:report -- [--seasons 10] [--runs 15] [--seed 1] [--source generated|api] [--workers N]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as development:report).
// The runs go to child processes as in training:report (scripts/training-runner.ts); the result is
// the same as a sequential run with the same seed.
// Exit:  0 pass, 1 gate failed or error.

import { summarizeTransfersReport } from "../src/engine/transfers-report";
import { runReportCli } from "./training-runner";

runReportCli({
	name: "transfers:report",
	defaultSeasons: 10,
	// 5 runs are too noisy for the immediate relegations (3 pp between seeds).
	defaultRuns: 15,
	sides: [
		{ variant: "A", transfers: true, generations: true },
		{ variant: "B", transfers: true, generations: true },
	],
	summarize: summarizeTransfersReport,
});
