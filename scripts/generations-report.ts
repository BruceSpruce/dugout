// Generations balance report (read-only): the career world over 20 seasons as the game was before
// the generations of players (A: paid training and transfers of the AI coaches) and with the
// retirements, academies and potentials (B; src/engine/generations-report.ts); prints per season
// and tier the level and age of the best elevens, the transfers, joiners and retirements, and gates
// that the world keeps its level, age and market. Both countries share the market by default
// (--countries England: the world of England alone).
//
// Run:   npm run generations:report -- [--seasons 20] [--runs 15] [--seed 1] [--source generated|api] [--workers N]
//        [--countries England,Spain]
// Needs: DATABASE_URL in .env. --source picks the version of leagues 39-42 (as development:report).
// The runs go to child processes as in training:report (scripts/training-runner.ts); the result is
// the same as a sequential run with the same seed.
// Exit:  0 pass, 1 gate failed or error.

import { CAREER_COUNTRIES } from "../src/engine/career-leagues";
import { summarizeGenerationsReport } from "../src/engine/generations-report";
import { runReportCli } from "./training-runner";

runReportCli({
	name: "generations:report",
	defaultSeasons: 20,
	defaultRuns: 15,
	countries: CAREER_COUNTRIES,
	sides: [
		{ variant: "B", transfers: true, generations: false },
		{ variant: "B", transfers: true, generations: true },
	],
	summarize: summarizeGenerationsReport,
});
