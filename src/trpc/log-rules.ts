import { appErrorOf } from "~/i18n/error-text";

/** The part of a loggerLink event these rules read. */
type LoggedOp = { direction: "up" | "down"; path?: string; result?: unknown };

/**
 * Whether the client logs a tRPC event: everything in development, else only errors. Never
 * `data.setKey`, which carries the API key, nor a refusal with an app error code: the screen
 * explains it, and as a console error it would open the Next.js overlay (with an empty `{}`).
 */
export function shouldLogOp(op: LoggedOp, development: boolean): boolean {
	if (op.path === "data.setKey") return false;
	const failed = op.direction === "down" && op.result instanceof Error;
	if (failed && appErrorOf(op.result) !== null) return false;
	return development || failed;
}
