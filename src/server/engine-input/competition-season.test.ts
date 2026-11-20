import { describe, expect, it } from "vitest";

import { MATCH_MODEL } from "~/engine/match";
import {
	isSquadSource,
	pickCompetitionSeason,
	pickImportTarget,
	readyDecision,
	type SeasonVersion,
	seasonMatchModel,
} from "./competition-season";

const generated: SeasonVersion = {
	id: 5,
	squadSource: "generated",
	ready: false,
};
const apiReady: SeasonVersion = { id: 11, squadSource: "api", ready: true };
const apiNotReady: SeasonVersion = { ...apiReady, ready: false };

describe("pickCompetitionSeason", () => {
	it("prefers the ready api version", () => {
		expect(pickCompetitionSeason([generated, apiReady])).toBe(11);
	});

	it("falls back to generated while the api version is not ready", () => {
		expect(pickCompetitionSeason([generated, apiNotReady])).toBe(5);
	});

	it("reads the Premier League's only (api) version", () => {
		expect(pickCompetitionSeason([{ ...apiReady, id: 2 }])).toBe(2);
	});

	it("returns exactly the requested version", () => {
		expect(pickCompetitionSeason([generated, apiNotReady], "api")).toBe(11);
		expect(pickCompetitionSeason([generated, apiReady], "generated")).toBe(5);
		expect(pickCompetitionSeason([generated], "api")).toBeUndefined();
	});

	it("is undefined when the season is not loaded", () => {
		expect(pickCompetitionSeason([])).toBeUndefined();
	});

	it("reads an API-only league's only version before calibration", () => {
		expect(pickCompetitionSeason([apiNotReady])).toBe(11);
	});
});

describe("pickImportTarget", () => {
	it("targets generated when it exists", () => {
		expect(pickImportTarget([apiReady, generated])).toBe(generated);
	});

	it("targets the league's only version (Premier League: api)", () => {
		expect(pickImportTarget([apiReady])).toBe(apiReady);
	});

	it("creates generated when the season is not loaded", () => {
		expect(pickImportTarget([])).toEqual({
			id: undefined,
			squadSource: "generated",
		});
	});
});

describe("isSquadSource", () => {
	it("accepts only the known versions", () => {
		expect(isSquadSource("api")).toBe(true);
		expect(isSquadSource("generated")).toBe(true);
		expect(isSquadSource("openfootball")).toBe(false);
	});
});

describe("readyDecision", () => {
	const ok = { exitCode: 0, shortSquads: [], minSquad: 11 };

	it("is ready only on a passing report with full squads", () => {
		expect(readyDecision(ok)).toEqual({ ready: true, reasons: [] });
	});

	it("is not ready when calibration failed", () => {
		const d = readyDecision({ ...ok, exitCode: 3 });
		expect(d.ready).toBe(false);
		expect(d.reasons).toEqual(["calibration did not pass (exit 3)"]);
	});

	it("is not ready when a club has no playable squad, even on PASS", () => {
		const d = readyDecision({
			...ok,
			shortSquads: [{ name: "Estrela", players: 0 }],
		});
		expect(d.ready).toBe(false);
		expect(d.reasons).toEqual(["Estrela: 0 players (min 11)"]);
	});
});

describe("seasonMatchModel", () => {
	it("falls back to MATCH_MODEL for empty columns", () => {
		expect(
			seasonMatchModel({ strengthBeta: null, logBaseGoals: null }),
		).toEqual(MATCH_MODEL);
	});

	it("overrides each fitted column independently", () => {
		expect(
			seasonMatchModel({ strengthBeta: 0.035, logBaseGoals: null }),
		).toEqual({ ...MATCH_MODEL, strengthBeta: 0.035 });
		expect(
			seasonMatchModel({ strengthBeta: null, logBaseGoals: 0.04 }),
		).toEqual({
			...MATCH_MODEL,
			logBaseGoals: 0.04,
		});
	});

	it("keeps homeAdvantage and drawRho global", () => {
		const m = seasonMatchModel({ strengthBeta: 0.04, logBaseGoals: 0.1 });
		expect(m).toEqual({
			strengthBeta: 0.04,
			logBaseGoals: 0.1,
			homeAdvantage: MATCH_MODEL.homeAdvantage,
			drawRho: MATCH_MODEL.drawRho,
		});
	});
});
