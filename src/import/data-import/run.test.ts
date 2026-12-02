import { describe, expect, it } from "vitest";

import type { CalibrateVersionResult } from "~/server/engine-input/calibrate-version";
import { ApiHttpError, ApiPlanError } from "../api-football/client";
import { IncompleteDataError } from "../api-football/load";
import { LockLostError, WORKER_LOCK } from "../api-football/locks";
import { type ImportDeps, runImport } from "./run";

const KEY = "abcdef0123456789abcdef0123456789";
const entry = { league: 42, season: 2024 };

const pass: CalibrateVersionResult = {
	kind: "report",
	lines: [],
	exitCode: 0,
	failed: [],
	decision: { ready: true, reasons: [] },
};

// Records the calls in order ("save:<stage>" for stages); `over` replaces single steps, which are
// still recorded.
function setup(over: Partial<ImportDeps> = {}) {
	const calls: string[] = [];
	const base: ImportDeps = {
		apiKey: KEY,
		filesComplete: async () => false,
		acquireApiLock: async () => true,
		releaseApiLock: async () => {},
		checkQuota: async () => 95,
		fetch: async () => ({ missingAfter: [] }),
		inUse: async () => false,
		ready: async () => false,
		assertHeld: async () => {},
		hasGenerated: async () => true,
		link: async () => {},
		load: async () => {},
		coaches: async () => {},
		calibrate: async () => pass,
		save: async () => {},
		...over,
	};
	const rec =
		<A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) =>
		(...a: A) => {
			calls.push(name);
			return fn(...a);
		};
	const deps: ImportDeps = {
		apiKey: base.apiKey,
		filesComplete: rec("filesComplete", base.filesComplete),
		acquireApiLock: rec("acquire", base.acquireApiLock),
		releaseApiLock: rec("release", base.releaseApiLock),
		checkQuota: rec("quota", base.checkQuota),
		fetch: rec("fetch", base.fetch),
		inUse: rec("inUse", base.inUse),
		ready: rec("ready", base.ready),
		assertHeld: rec("assertHeld", base.assertHeld),
		hasGenerated: rec("hasGenerated", base.hasGenerated),
		link: rec("link", base.link),
		load: rec("load", base.load),
		coaches: rec("coaches", base.coaches),
		calibrate: rec("calibrate", base.calibrate),
		save: (p) => {
			calls.push(`save:${p.stage}`);
			return base.save(p);
		},
	};
	return { calls, run: () => runImport(entry, deps) };
}

const throwing = (e: unknown) => async () => {
	throw e;
};

// true from the n-th call on.
const fromCall = (n: number) => {
	let i = 0;
	return async () => ++i >= n;
};

const WRITES = ["link", "load", "coaches", "calibrate"];
const wrote = (calls: string[]) => calls.filter((c) => WRITES.includes(c));

describe("runImport", () => {
	it("runs the whole chain in order", async () => {
		const { calls, run } = setup();
		expect(await run()).toEqual({ status: "done", ready: true });
		expect(calls).toEqual([
			"save:fetch",
			"filesComplete",
			"acquire",
			"quota",
			"fetch",
			"release",
			"inUse",
			"ready",
			"hasGenerated",
			"save:link",
			"assertHeld",
			"link",
			"save:load",
			"assertHeld",
			"load",
			"save:coaches",
			"coaches",
			"inUse",
			"ready",
			"save:calibrate",
			"assertHeld",
			"calibrate",
		]);
	});

	it("passes the quota budget to the fetch", async () => {
		const budgets: number[] = [];
		const { run } = setup({
			checkQuota: async () => 17,
			fetch: async (_e, budget) => {
				budgets.push(budget);
				return { missingAfter: [] };
			},
		});
		await run();
		expect(budgets).toEqual([17]);
	});

	it("needs no key, lock or network when every file is on disk", async () => {
		const { calls, run } = setup({
			apiKey: null,
			filesComplete: async () => true,
		});
		expect(await run()).toEqual({ status: "done", ready: true });
		for (const c of ["acquire", "release", "quota", "fetch"])
			expect(calls).not.toContain(c);
	});

	it("fails without a key when files are missing", async () => {
		const { calls, run } = setup({ apiKey: null });
		expect(await run()).toMatchObject({
			status: "failed",
			error: "apiKeyMissing",
		});
		expect(calls).not.toContain("acquire");
	});

	it("waits when the daily quota is already used up", async () => {
		const { calls, run } = setup({ checkQuota: async () => 0 });
		expect(await run()).toMatchObject({
			status: "waiting",
			error: "quotaExhausted",
		});
		expect(calls).not.toContain("fetch");
		expect(calls).toContain("release");
	});

	it("waits when the budget runs out during the fetch", async () => {
		const { calls, run } = setup({
			fetch: async () => ({ missingAfter: ["players/x.json"] }),
		});
		expect(await run()).toMatchObject({
			status: "waiting",
			error: "quotaExhausted",
		});
		expect(calls).toContain("release");
		expect(wrote(calls)).toEqual([]);
	});

	it("waits when the timer holds the quota lock, releasing nothing", async () => {
		const { calls, run } = setup({ acquireApiLock: async () => false });
		expect(await run()).toMatchObject({
			status: "waiting",
			error: "quotaBusy",
		});
		expect(calls).not.toContain("release");
		expect(calls).not.toContain("quota");
	});

	it.each([
		[
			new ApiPlanError("/teams", '{"requests":"limit"}'),
			"waiting",
			"quotaExhausted",
		],
		[new ApiPlanError("/teams", '{"rateLimit":"x"}'), "waiting", "rateLimited"],
		[new ApiPlanError("/teams", '{"token":"x"}'), "failed", "apiKeyInvalid"],
		[new ApiPlanError("/teams", '{"plan":"x"}'), "failed", "apiPlan"],
		[new ApiHttpError("/teams", 500, ""), "failed", "apiHttp"],
		[new TypeError("fetch failed"), "failed", "network"],
		[new Error("boom"), "failed", "internal"],
		[new LockLostError(WORKER_LOCK), "failed", "lockLost"],
	])(
		"fetch error %s -> %s/%s with the quota lock released",
		async (e, status, error) => {
			const { calls, run } = setup({ fetch: throwing(e) });
			expect(await run()).toMatchObject({ status, error });
			expect(calls).toContain("release");
			expect(wrote(calls)).toEqual([]);
		},
	);

	it("releases the quota lock when /status fails", async () => {
		const { calls, run } = setup({
			checkQuota: throwing(new ApiPlanError("/status", '{"token":"x"}')),
		});
		expect(await run()).toMatchObject({ error: "apiKeyInvalid" });
		expect(calls).toContain("release");
	});

	it("keeps the fetch error when the release fails as well", async () => {
		const { run } = setup({
			fetch: throwing(new TypeError("fetch failed")),
			releaseApiLock: throwing(new Error("gone")),
		});
		expect(await run()).toMatchObject({ error: "network" });
	});

	it.each([
		["inUse", "apiVersionInUse"],
		["ready", "versionReady"],
	] as const)("%s before link: nothing is written", async (dep, error) => {
		const { calls, run } = setup({ [dep]: async () => true });
		expect(await run()).toMatchObject({ status: "failed", error });
		expect(wrote(calls)).toEqual([]);
	});

	it.each([
		["inUse", "apiVersionInUse"],
		["ready", "versionReady"],
	] as const)("%s before calibration: not calibrated", async (dep, error) => {
		const { calls, run } = setup({ [dep]: fromCall(2) });
		expect(await run()).toMatchObject({ status: "failed", error });
		expect(wrote(calls)).toEqual(["link", "load", "coaches"]);
	});

	it("links only a league with a generated version", async () => {
		const { calls, run } = setup({ hasGenerated: async () => false });
		expect(await run()).toEqual({ status: "done", ready: true });
		expect(calls).not.toContain("save:link");
		expect(wrote(calls)).toEqual(["load", "coaches", "calibrate"]);
	});

	it.each([
		[1, []],
		[2, ["link"]],
		[3, ["link", "load", "coaches"]],
	])(
		"worker lock lost at check %i stops before the next step",
		async (n, done) => {
			const lost = fromCall(n);
			const { calls, run } = setup({
				assertHeld: async () => {
					if (await lost()) throw new LockLostError(WORKER_LOCK);
				},
			});
			expect(await run()).toEqual({
				status: "failed",
				error: "lockLost",
				detail: null,
			});
			expect(wrote(calls)).toEqual(done);
		},
	);

	it.each([
		["link", new Error("boom"), "linkFailed"],
		["load", new Error("boom"), "loadFailed"],
		["load", new IncompleteDataError(["x.json"]), "incompleteData"],
		["coaches", new Error("boom"), "loadFailed"],
		["calibrate", new Error("boom"), "internal"],
		["filesComplete", new Error("boom"), "internal"],
		["acquireApiLock", new Error("boom"), "internal"],
		["inUse", new Error("boom"), "internal"],
		["save", new Error("boom"), "internal"],
	] as const)("error in %s (%s) -> %s", async (dep, e, error) => {
		const { run } = setup({ [dep]: throwing(e) });
		expect(await run()).toMatchObject({ status: "failed", error });
	});

	it("redacts the key in the detail", async () => {
		const { run } = setup({ load: throwing(new Error(`bad ${KEY}`)) });
		expect(await run()).toMatchObject({ detail: "bad ***" });
	});

	it("reports a failed calibration with the gate ids", async () => {
		const { run } = setup({
			calibrate: async () => ({
				kind: "report",
				lines: [],
				exitCode: 3,
				failed: ["gole", "rho"],
				decision: { ready: false, reasons: ["x"] },
			}),
		});
		expect(await run()).toEqual({
			status: "done",
			ready: false,
			error: "calibrationFailed",
			detail: "gole, rho",
		});
	});

	it("reports short squads as club and size", async () => {
		const { run } = setup({
			calibrate: async () => ({
				kind: "shortSquads",
				short: [
					{ name: "Alpha", players: 0 },
					{ name: "Beta", players: 7 },
				],
				decision: { ready: false, reasons: ["x"] },
			}),
		});
		expect(await run()).toEqual({
			status: "done",
			ready: false,
			error: "calibrationFailed",
			detail: "shortSquads: Alpha 0, Beta 7",
		});
	});

	it.each(["notLoaded", "noResults"] as const)(
		"calibration %s -> loadFailed",
		async (kind) => {
			const { run } = setup({ calibrate: async () => ({ kind }) });
			expect(await run()).toEqual({
				status: "failed",
				error: "loadFailed",
				detail: kind,
			});
		},
	);

	it("a report that could not run is internal", async () => {
		const { run } = setup({
			calibrate: async () => ({
				kind: "report",
				lines: [],
				exitCode: 1,
				failed: [],
			}),
		});
		expect(await run()).toMatchObject({ status: "failed", error: "internal" });
	});
});
