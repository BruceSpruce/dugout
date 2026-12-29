import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";

import { shouldLogOp } from "./log-rules";

const failure = (appError: unknown) =>
	TRPCClientError.from({
		error: { message: "x", code: -32600, data: { appError } },
	});
const down = (result: unknown, path = "match.start") => ({
	direction: "down" as const,
	path,
	result,
});

describe("shouldLogOp", () => {
	it("skips a refusal with an app error code", () => {
		const refused = down(failure({ code: "matchInProgress" }));
		expect(shouldLogOp(refused, true)).toBe(false);
		expect(shouldLogOp(refused, false)).toBe(false);
	});

	it("logs a real failure, in production too", () => {
		for (const e of [failure(null), new Error("Failed to fetch")]) {
			expect(shouldLogOp(down(e), true)).toBe(true);
			expect(shouldLogOp(down(e), false)).toBe(true);
		}
	});

	it("logs calls and answers only in development", () => {
		const up = { direction: "up" as const, path: "match.start" };
		for (const op of [up, down({ result: { data: 1 } })]) {
			expect(shouldLogOp(op, true)).toBe(true);
			expect(shouldLogOp(op, false)).toBe(false);
		}
	});

	it("never logs the API key call", () => {
		expect(shouldLogOp({ direction: "up", path: "data.setKey" }, true)).toBe(
			false,
		);
		expect(shouldLogOp(down(new Error("x"), "data.setKey"), true)).toBe(false);
	});
});
