import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
	ApiHttpError,
	ApiPlanError,
	BudgetExhaustedError,
} from "../api-football/client";
import { IncompleteDataError } from "../api-football/load";
import { LockLostError, WORKER_LOCK } from "../api-football/locks";
import {
	ApiVersionInUseError,
	classifyImportError,
	errorDetail,
	redact,
} from "./errors";

const KEY = "abcdef0123456789abcdef0123456789";
const plan = (errors: unknown) =>
	new ApiPlanError("/teams", JSON.stringify(errors));

describe("classifyImportError", () => {
	it.each([
		[
			plan({
				token:
					"Error/Missing application key. Go to https://www.api-football.com/documentation-v3 to learn how to get your API application key.",
			}),
			"apiKeyInvalid",
			"failed",
		],
		[new ApiHttpError("/teams", 401, ""), "apiKeyInvalid", "failed"],
		[new ApiHttpError("/teams", 403, ""), "apiKeyInvalid", "failed"],
		[
			plan({ requests: "You have reached the request limit for the day." }),
			"quotaExhausted",
			"waiting",
		],
		[new BudgetExhaustedError(0, "/teams"), "quotaExhausted", "waiting"],
		[plan({ rateLimit: "Too many requests." }), "rateLimited", "waiting"],
		[new ApiHttpError("/teams", 429, ""), "rateLimited", "waiting"],
		[
			plan({ plan: "Free plans do not have access to this season." }),
			"apiPlan",
			"failed",
		],
		[new ApiHttpError("/teams", 500, "requests"), "apiHttp", "failed"],
		[new TypeError("fetch failed"), "network", "failed"],
		[new IncompleteDataError(["teams.json"]), "incompleteData", "failed"],
		[new LockLostError(WORKER_LOCK), "lockLost", "failed"],
		[new Error("boom"), "internal", "failed"],
		["boom", "internal", "failed"],
	])("%s -> %s (%s)", (e, code, status) => {
		expect(classifyImportError(e)).toEqual({ code, status });
	});

	it("matches errors text cut to 300 characters", () => {
		const cut = JSON.stringify({ requests: "x".repeat(400) }).slice(0, 300);
		expect(classifyImportError(new ApiPlanError("/teams", cut)).code).toBe(
			"quotaExhausted",
		);
	});

	it("does not take a value for an error key", () => {
		expect(classifyImportError(plan({ plan: 'no "token" here' })).code).toBe(
			"apiPlan",
		);
	});

	it("keeps a version that a career took during calibration", () => {
		const e = new ApiVersionInUseError();
		expect(classifyImportError(e, "calibrate").code).toBe("apiVersionInUse");
		expect(errorDetail(e, KEY)).toBeNull();
	});

	it("blames the stage for an unrecognised error", () => {
		const e = new Error("boom");
		expect(classifyImportError(e, "fetch").code).toBe("internal");
		expect(classifyImportError(e, "link").code).toBe("linkFailed");
		expect(classifyImportError(e, "load").code).toBe("loadFailed");
		expect(classifyImportError(e, "coaches").code).toBe("loadFailed");
		expect(classifyImportError(e, "calibrate").code).toBe("internal");
		expect(
			classifyImportError(new IncompleteDataError(["x"]), "load").code,
		).toBe("incompleteData");
	});
});

describe("redact", () => {
	it("removes every occurrence of the key and cuts to 300 characters", () => {
		expect(redact(`a ${KEY} b ${KEY}`, KEY)).toBe("a *** b ***");
		expect(redact("x".repeat(500), KEY)).toHaveLength(300);
		expect(redact("plain", null)).toBe("plain");
	});

	it("leaves no part of the key at the cut", () => {
		const out = redact(`${"x".repeat(290)}${KEY}`, KEY);
		expect(out).not.toContain(KEY.slice(0, 4));
		expect(out.length).toBeLessThanOrEqual(300);
	});

	it("removes a fragment left by an earlier cut", () => {
		expect(redact(`key: ${KEY.slice(0, 20)}`, KEY)).toBe("key: ***");
	});
});

describe("errorDetail", () => {
	it("drops the query parameters of a database error", () => {
		const e = new DrizzleQueryError(
			"insert",
			[KEY],
			new Error("connection closed"),
		);
		expect(e.message).toContain(KEY);
		expect(errorDetail(e, null)).toBe("connection closed");
	});

	it("is redacted and language-neutral for known errors", () => {
		expect(errorDetail(plan({ token: `bad ${KEY}` }), KEY)).toBe(
			'{"token":"bad ***"}',
		);
		expect(errorDetail(new ApiHttpError("/teams", 500, KEY), KEY)).toBe(
			"HTTP 500 /teams",
		);
		expect(
			errorDetail(new IncompleteDataError(["a.json", "b.json"]), KEY),
		).toBe("a.json, b.json");
		expect(errorDetail(new LockLostError(WORKER_LOCK), KEY)).toBeNull();
		expect(errorDetail(new Error(`with ${KEY}`), KEY)).toBe("with ***");
		expect(errorDetail("text", KEY)).toBeNull();
	});
});
