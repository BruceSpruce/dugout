// Error codes of the in-app data import: exceptions become a code (translated by the screen) and a
// short detail without the API key. Nothing here is shown or stored before `redact`.

import { DrizzleQueryError } from "drizzle-orm";

import {
	ApiHttpError,
	ApiPlanError,
	BudgetExhaustedError,
} from "../api-football/client";
import { IncompleteDataError } from "../api-football/load";
import { LockLostError } from "../api-football/locks";

export type ImportErrorCode =
	| "apiKeyMissing"
	| "apiKeyInvalid"
	| "quotaExhausted"
	| "quotaBusy"
	| "rateLimited"
	| "apiPlan"
	| "apiHttp"
	| "network"
	| "incompleteData"
	| "linkFailed"
	| "loadFailed"
	| "calibrationFailed"
	| "apiVersionInUse"
	| "versionReady"
	| "lockLost"
	| "interrupted"
	| "workerStart"
	| "internal";

export type ImportStage = "fetch" | "link" | "load" | "coaches" | "calibrate";

export const DETAIL_MAX = 300;
// Shortest key fragment removed from the end of a text that was cut before it got here.
const MIN_FRAGMENT = 4;

/** A career started on the api version while it was being calibrated. */
export class ApiVersionInUseError extends Error {
	override readonly name = "ApiVersionInUseError";
}

type Classified = { code: ImportErrorCode; status: "waiting" | "failed" };

const failed = (code: ImportErrorCode): Classified => ({
	code,
	status: "failed",
});
const waiting = (code: ImportErrorCode): Classified => ({
	code,
	status: "waiting",
});

// `errorsText` is JSON cut to 300 characters, so it is matched, not parsed.
const hasErrorKey = (text: string, key: string) =>
	new RegExp(`[{,]\\s*"${key}"\\s*:`).test(text);

// Errors of fetch itself; database connection errors are plain Errors and do not match.
const isNetworkError = (e: unknown) =>
	e instanceof Error &&
	((e instanceof TypeError && /fetch failed|terminated/i.test(e.message)) ||
		e.name === "AbortError" ||
		e.name === "TimeoutError");

/**
 * Code and resulting job status of an exception. An unrecognised one is the failure of its stage
 * (link, or load/coaches), else `internal`.
 */
export function classifyImportError(
	e: unknown,
	stage?: ImportStage,
): Classified {
	if (e instanceof LockLostError) return failed("lockLost");
	if (e instanceof ApiVersionInUseError) return failed("apiVersionInUse");
	if (e instanceof BudgetExhaustedError) return waiting("quotaExhausted");
	if (e instanceof ApiPlanError) {
		if (hasErrorKey(e.errorsText, "token")) return failed("apiKeyInvalid");
		if (hasErrorKey(e.errorsText, "requests")) return waiting("quotaExhausted");
		if (hasErrorKey(e.errorsText, "rateLimit")) return waiting("rateLimited");
		return failed("apiPlan");
	}
	if (e instanceof ApiHttpError) {
		if (e.status === 401 || e.status === 403) return failed("apiKeyInvalid");
		if (e.status === 429) return waiting("rateLimited");
		return failed("apiHttp");
	}
	if (e instanceof IncompleteDataError) return failed("incompleteData");
	if (isNetworkError(e)) return failed("network");
	if (stage === "link") return failed("linkFailed");
	if (stage === "load" || stage === "coaches") return failed("loadFailed");
	return failed("internal");
}

/**
 * Text without the key, at most 300 characters. The key goes first, so the cut cannot leave a part
 * of it; a text already cut inside the key loses the trailing fragment.
 */
export function redact(text: string, key: string | null | undefined): string {
	let out = text;
	if (key) {
		out = out.replaceAll(key, "***");
		for (let n = Math.min(key.length - 1, out.length); n >= MIN_FRAGMENT; n--) {
			if (out.endsWith(key.slice(0, n))) {
				out = `${out.slice(0, -n)}***`;
				break;
			}
		}
	}
	return out.slice(0, DETAIL_MAX);
}

function rawDetail(e: unknown): string | null {
	if (e instanceof LockLostError || e instanceof ApiVersionInUseError)
		return null;
	if (e instanceof IncompleteDataError) return e.missing.join(", ");
	if (e instanceof ApiPlanError) return e.errorsText;
	if (e instanceof ApiHttpError) return `HTTP ${e.status} ${e.path}`;
	// Its own message carries the query parameters; only the database's message is kept.
	if (e instanceof DrizzleQueryError) return e.cause?.message ?? null;
	return e instanceof Error ? e.message : null;
}

/** Detail of an exception as it may be stored: redacted, null when there is nothing to say. */
export function errorDetail(
	e: unknown,
	key: string | null | undefined,
): string | null {
	const raw = rawDetail(e);
	return raw ? redact(raw, key) : null;
}
