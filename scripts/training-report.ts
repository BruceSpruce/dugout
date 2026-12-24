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

import { summarizeTrainingReport } from "../src/engine/training-report";
import { runReportCli } from "./training-runner";

runReportCli({
	name: "training:report",
	defaultSeasons: 10,
	defaultRuns: 5,
	sides: [
		{ variant: "A", transfers: false, generations: false },
		{ variant: "B", transfers: false, generations: false },
	],
	summarize: summarizeTrainingReport,
});
