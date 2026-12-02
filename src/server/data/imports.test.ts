import { describe, expect, it } from "vitest";

import {
	type ImportState,
	importState,
	isImportEntry,
	startRefusal,
} from "./imports";

const now = new Date("2026-12-02T12:00:00Z");
const row = (status: string, ageMs = 0) => ({
	status,
	updatedAt: new Date(now.getTime() - ageMs),
});
const ctx = (over: { workerAlive?: boolean; ready?: boolean } = {}) => ({
	workerAlive: false,
	ready: false,
	now,
	...over,
});

describe("importState", () => {
	it("none without a job", () => {
		expect(importState(null, ctx())).toBe("none");
		expect(importState(null, ctx({ workerAlive: true }))).toBe("none");
	});

	it("queued: starting with a held lock at any age", () => {
		expect(
			importState(row("queued", 3_600_000), ctx({ workerAlive: true })),
		).toBe("starting");
	});

	it("queued without a lock: starting below 30 s, interrupted from 30 s", () => {
		expect(importState(row("queued", 0), ctx())).toBe("starting");
		expect(importState(row("queued", 29_999), ctx())).toBe("starting");
		expect(importState(row("queued", 30_000), ctx())).toBe("interrupted");
		expect(importState(row("queued", 30_001), ctx())).toBe("interrupted");
	});

	it("running follows the lock", () => {
		expect(importState(row("running"), ctx({ workerAlive: true }))).toBe(
			"running",
		);
		expect(importState(row("running"), ctx())).toBe("interrupted");
	});

	it("waiting and failed as stored", () => {
		expect(importState(row("waiting"), ctx())).toBe("waiting");
		expect(importState(row("failed"), ctx())).toBe("failed");
	});

	it("done without ready_at is a failed calibration", () => {
		expect(importState(row("done"), ctx())).toBe("calibrationFailed");
	});

	it("ready_at wins over every row but a live running one", () => {
		expect(importState(null, ctx({ ready: true }))).toBe("ready");
		for (const s of ["queued", "running", "waiting", "done", "failed"])
			expect(importState(row(s), ctx({ ready: true }))).toBe("ready");
		expect(
			importState(row("running"), ctx({ ready: true, workerAlive: true })),
		).toBe("running");
	});
});

describe("isImportEntry", () => {
	it("accepts only the career leagues of the open season", () => {
		for (const league of [39, 40, 41, 42])
			expect(isImportEntry({ league, season: 2024 })).toBe(true);
		expect(isImportEntry({ league: 42, season: 2023 })).toBe(false);
		for (const league of [78, 900001, Number.NaN])
			expect(isImportEntry({ league, season: 2024 })).toBe(false);
	});
});

describe("startRefusal", () => {
	const refusal = (
		state: ImportState,
		over: { inUse?: boolean; busy?: boolean } = {},
	) => startRefusal({ state, inUse: over.inUse ?? false }, over.busy ?? false);

	it("lets a new, interrupted, waiting or failed job start", () => {
		for (const state of ["none", "interrupted", "waiting", "failed"] as const)
			expect(refusal(state)).toBeNull();
	});

	it("refuses anything while a job runs or starts", () => {
		for (const state of ["none", "starting", "running", "failed"] as const)
			expect(refusal(state, { busy: true })).toBe("dataImportBusy");
	});

	it("refuses a ready, used, calibration-failed or unknown league", () => {
		expect(refusal("ready")).toBe("dataLeagueReady");
		expect(refusal("failed", { inUse: true })).toBe("dataVersionInUse");
		expect(refusal("calibrationFailed")).toBe("dataCalibrationFailed");
		expect(startRefusal(undefined, false)).toBe("dataLeagueUnknown");
	});
});
