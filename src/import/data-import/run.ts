// Import chain of one league season: fetch -> link -> load -> coaches -> calibrate. Pure
// orchestration with injected steps (like runDaily), testable without network or database. The
// outcome is returned; only stages go through `save`. The caller stores the outcome.

import type { CalibrateVersionResult } from "~/server/engine-input/calibrate-version";
import {
	classifyImportError,
	errorDetail,
	type ImportErrorCode,
	type ImportStage,
	redact,
} from "./errors";

export type ImportEntry = { league: number; season: number };

export type ImportStatus = "queued" | "running" | "waiting" | "done" | "failed";

export type ImportPatch = {
	status?: ImportStatus;
	stage?: ImportStage | null;
	filesDone?: number;
	filesTotal?: number | null;
	ready?: boolean | null;
	error?: ImportErrorCode | null;
	detail?: string | null;
};

export type ImportOutcome =
	| { status: "done"; ready: true }
	| {
			status: "done";
			ready: false;
			error: "calibrationFailed";
			/** Ids of the failed gates, or "shortSquads: <club> <players>, ...". */
			detail: string;
	  }
	| {
			status: "waiting" | "failed";
			error: ImportErrorCode;
			detail: string | null;
	  };

export type ImportDeps = {
	/** Stored key (redaction, and needed only when files are missing); never logged. */
	apiKey: string | null;
	/** Every raw file of the season is on disk: no network, key or quota lock needed. */
	filesComplete: (e: ImportEntry) => Promise<boolean>;
	/** False when another process (the daily timer) holds the lock. */
	acquireApiLock: () => Promise<boolean>;
	releaseApiLock: () => Promise<void>;
	/** Requests to spend now, from /status. */
	checkQuota: () => Promise<number>;
	fetch: (
		e: ImportEntry,
		budget: number,
	) => Promise<{ missingAfter: string[] }>;
	/** A career plays the api version. */
	inUse: (e: ImportEntry) => Promise<boolean>;
	/** The api version passed calibration. */
	ready: (e: ImportEntry) => Promise<boolean>;
	/** Throws LockLostError when this process no longer holds the worker lock. */
	assertHeld: () => Promise<void>;
	hasGenerated: (e: ImportEntry) => Promise<boolean>;
	link: (e: ImportEntry) => Promise<void>;
	load: (e: ImportEntry) => Promise<void>;
	coaches: (e: ImportEntry) => Promise<void>;
	calibrate: (e: ImportEntry) => Promise<CalibrateVersionResult>;
	save: (patch: ImportPatch) => Promise<void>;
};

type Stopped = Extract<ImportOutcome, { status: "waiting" | "failed" }>;

const stopped = (
	status: Stopped["status"],
	error: ImportErrorCode,
	detail: string | null = null,
): Stopped => ({ status, error, detail });

/** Fetch stage under the quota lock; null = every file is on disk. */
async function fetchFiles(
	entry: ImportEntry,
	deps: ImportDeps,
): Promise<Stopped | null> {
	if (await deps.filesComplete(entry)) return null;
	if (!deps.apiKey) return stopped("failed", "apiKeyMissing");
	if (!(await deps.acquireApiLock())) return stopped("waiting", "quotaBusy");
	try {
		const budget = await deps.checkQuota();
		if (budget <= 0) return stopped("waiting", "quotaExhausted");
		// fetchSeason swallows an exhausted budget and lists what is still missing.
		const { missingAfter } = await deps.fetch(entry, budget);
		return missingAfter.length > 0
			? stopped("waiting", "quotaExhausted")
			: null;
	} finally {
		// A failed release means a broken connection: it must not hide the fetch result or error, and
		// the next assertHeld reports it.
		await deps.releaseApiLock().catch(() => {});
	}
}

/** The api version must not be touched: a career plays it or it is ready. */
async function locked(
	entry: ImportEntry,
	deps: ImportDeps,
): Promise<Stopped | null> {
	if (await deps.inUse(entry)) return stopped("failed", "apiVersionInUse");
	if (await deps.ready(entry)) return stopped("failed", "versionReady");
	return null;
}

function calibrationOutcome(
	result: CalibrateVersionResult,
	key: string | null,
): ImportOutcome {
	const notReady = (detail: string): ImportOutcome => ({
		status: "done",
		ready: false,
		error: "calibrationFailed",
		detail: redact(detail, key),
	});
	switch (result.kind) {
		case "notLoaded":
		case "noResults":
			return stopped("failed", "loadFailed", result.kind);
		case "shortSquads":
			return notReady(
				`shortSquads: ${result.short.map((c) => `${c.name} ${c.players}`).join(", ")}`,
			);
		case "report":
			// No decision = the report itself could not run; ready_at is unchanged.
			if (!result.decision) return stopped("failed", "internal");
			return result.decision.ready
				? { status: "done", ready: true }
				: notReady(result.failed.join(", "));
	}
}

export async function runImport(
	entry: ImportEntry,
	deps: ImportDeps,
): Promise<ImportOutcome> {
	let stage: ImportStage = "fetch";
	const enter = async (next: ImportStage) => {
		stage = next;
		await deps.save({ stage: next });
	};
	try {
		await enter("fetch");
		const unfetched = await fetchFiles(entry, deps);
		if (unfetched) return unfetched;

		const before = await locked(entry, deps);
		if (before) return before;

		if (await deps.hasGenerated(entry)) {
			await enter("link");
			await deps.assertHeld();
			await deps.link(entry);
		}

		await enter("load");
		await deps.assertHeld();
		await deps.load(entry);

		await enter("coaches");
		await deps.coaches(entry);

		// A career may have started on the version while it was loading.
		const after = await locked(entry, deps);
		if (after) return after;

		await enter("calibrate");
		await deps.assertHeld();
		return calibrationOutcome(await deps.calibrate(entry), deps.apiKey);
	} catch (e) {
		const { code, status } = classifyImportError(e, stage);
		return stopped(status, code, errorDetail(e, deps.apiKey));
	}
}
