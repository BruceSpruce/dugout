// Calibration of one squad version: optional fit, report on the stored model and the ready gate.
// Shared by scripts/calibration-report.ts and the in-app import process. Returns data only; the
// callers build their own (localised) output.

import { fitMatchModel } from "~/engine/calibration-fit";
import {
	buildCalibrationReport,
	calibrationFitInput,
} from "~/engine/calibration-report";
import { calibrationTargetOf } from "~/engine/calibration-targets";
import type { Db } from "~/import/api-football/load";
import { MIN_SQUAD_SIZE } from "~/server/game/leagues";
import {
	loadSeasonMatchModel,
	loadShortSquads,
	readyDecision,
	type SquadSource,
	saveSeasonMatchModel,
	setSeasonReady,
} from "./competition-season";
import { loadSeasonInput } from "./season-input";

export type CalibrateVersionOptions = {
	competitionSeasonId: number;
	league: number;
	season: number;
	source?: SquadSource;
	fit: boolean;
	markReady: boolean;
	seasons: number;
	seed: number;
	club?: string;
	coachEffect?: boolean;
	/** Called right before every write; throws to keep the version as it is. */
	beforeWrite?: () => Promise<void>;
};

export type CalibrationFit = {
	// The model as stored after the fit (the report runs on it).
	strengthBeta: number;
	logBaseGoals: number;
	iterations: number;
	converged: boolean;
};

export type ReadyDecision = ReturnType<typeof readyDecision>;

export type CalibrateVersionResult =
	| { kind: "notLoaded" }
	// A club below MIN_SQUAD_SIZE with fit and/or markReady: nothing was simulated or fitted.
	| {
			kind: "shortSquads";
			short: { name: string; players: number }[];
			decision?: ReadyDecision;
	  }
	// fit without league results and without a fixed target; ready_at was cleared under markReady.
	| { kind: "noResults" }
	| {
			kind: "report";
			lines: string[];
			exitCode: 0 | 1 | 3;
			failed: string[];
			fitted?: CalibrationFit;
			decision?: ReadyDecision;
	  };

export async function calibrateVersion(
	db: Db,
	opts: CalibrateVersionOptions,
): Promise<CalibrateVersionResult> {
	const { competitionSeasonId: id, league, season, markReady, fit } = opts;
	const input = await loadSeasonInput(db, id);
	if (!input) return { kind: "notLoaded" };
	// A version with an empty squad cannot be simulated meaningfully: refuse it before the run.
	const short = await loadShortSquads(db, id, MIN_SQUAD_SIZE);
	if ((markReady || fit) && short.length > 0) {
		if (!markReady) return { kind: "shortSquads", short };
		const decision = readyDecision({
			exitCode: 3,
			shortSquads: short,
			minSquad: MIN_SQUAD_SIZE,
		});
		await opts.beforeWrite?.();
		await setSeasonReady(db, id, decision.ready);
		return { kind: "shortSquads", short, decision };
	}
	const reportInput = {
		season: `${league}/${season}`,
		...input,
		target: calibrationTargetOf(league),
	};
	let fitted: CalibrationFit | undefined;
	if (fit) {
		const { season: fitSeason, target } = calibrationFitInput(reportInput);
		if (!target) {
			// No fit means no gate: a stale ready_at must not survive it.
			if (markReady) {
				await opts.beforeWrite?.();
				await setSeasonReady(db, id, false);
			}
			return { kind: "noResults" };
		}
		const result = fitMatchModel(fitSeason, target);
		await opts.beforeWrite?.();
		await saveSeasonMatchModel(db, id, {
			strengthBeta: result.model.strengthBeta,
			logBaseGoals: result.model.logBaseGoals,
		});
		// The report runs on the model as stored.
		reportInput.model = await loadSeasonMatchModel(db, id);
		fitted = {
			strengthBeta: reportInput.model.strengthBeta,
			logBaseGoals: reportInput.model.logBaseGoals,
			iterations: result.iterations,
			converged: result.converged,
		};
	}
	const report = buildCalibrationReport(reportInput, {
		seasons: opts.seasons,
		seed: opts.seed,
		club: opts.club,
		coachEffect: opts.coachEffect,
	});
	const base = {
		kind: "report" as const,
		lines: report.lines,
		exitCode: report.exitCode,
		failed: report.failed,
		...(fitted ? { fitted } : {}),
	};
	if (!markReady || report.exitCode === 1) return base;
	const decision = readyDecision({
		exitCode: report.exitCode,
		shortSquads: short,
		minSquad: MIN_SQUAD_SIZE,
	});
	await opts.beforeWrite?.();
	await setSeasonReady(db, id, decision.ready);
	return { ...base, decision };
}
