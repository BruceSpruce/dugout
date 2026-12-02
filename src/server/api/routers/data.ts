import { join } from "node:path";

import { z } from "zod";

import { createClient } from "~/import/api-football/client";
import {
	IncompleteDataError,
	readSeasonFiles,
} from "~/import/api-football/load";
import { parseQuota, type Quota } from "~/import/api-football/quota";
import { classifyImportError } from "~/import/data-import/errors";
import type { ImportEntry } from "~/import/data-import/run";
import { OPEN_SEASON } from "~/import/openfootball/leagues";
import {
	appTRPCError,
	createTRPCRouter,
	publicProcedure,
} from "~/server/api/trpc";
import { AppError, type AppErrorCode, appError } from "~/server/app-error";
import {
	clearApiKey,
	dropQueuedImport,
	loadDataOverview,
	queueImport,
	readApiKey,
	saveApiKey,
	saveQuota,
} from "~/server/data/imports";
import { launchImport } from "~/server/data/launch";

const DATA_DIR = join(".data", "api-football");

// Both carry the code only: the original error (message, cause, stack) may hold the API key.
const refused = (code: AppErrorCode) =>
	appTRPCError("BAD_REQUEST", appError(code));
const failed = (code: AppErrorCode) =>
	appTRPCError("INTERNAL_SERVER_ERROR", appError(code));

/** Every raw file of the season is on disk, so the import needs no key. */
async function filesComplete(e: ImportEntry): Promise<boolean> {
	try {
		await readSeasonFiles(join(DATA_DIR, String(e.league), String(e.season)));
		return true;
	} catch (err) {
		if (err instanceof IncompleteDataError) return false;
		throw err;
	}
}

/** Today's quota from the free /status call. */
async function fetchQuota(apiKey: string): Promise<Quota | null> {
	// No waiting for the per-minute limit here: the player can ask again.
	const client = createClient({ apiKey, maxRequests: 0, rateLimitRetries: 0 });
	return parseQuota(await client.get("/status"));
}

export const dataRouter = createTRPCRouter({
	/** State of the data screen; no network and no key in any form. */
	overview: publicProcedure.query(({ ctx }) => loadDataOverview(ctx.db)),

	setKey: publicProcedure
		.input(
			z.object({
				apiKey: z
					.string()
					.trim()
					.regex(/^[A-Za-z0-9_-]{20,128}$/),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			try {
				await saveApiKey(ctx.db, input.apiKey);
			} catch {
				throw failed("dataKeySaveFailed");
			}
			return { ok: true as const };
		}),

	clearKey: publicProcedure.mutation(async ({ ctx }) => {
		try {
			await clearApiKey(ctx.db);
		} catch {
			throw failed("dataKeySaveFailed");
		}
		return { ok: true as const };
	}),

	/** The only network call of the app process; stores and returns today's quota. */
	checkQuota: publicProcedure.mutation(async ({ ctx }) => {
		let code: AppErrorCode = "dataQuotaFailed";
		try {
			const apiKey = await readApiKey(ctx.db);
			if (apiKey) {
				const quota = await fetchQuota(apiKey);
				if (quota) {
					await saveQuota(ctx.db, quota);
					return quota;
				}
			} else code = "dataKeyMissing";
		} catch (e) {
			if (classifyImportError(e).code === "apiKeyInvalid")
				code = "dataKeyInvalid";
		}
		throw code === "dataQuotaFailed" ? failed(code) : refused(code);
	}),

	/** Queues the import of one career league and starts its process. */
	start: publicProcedure
		.input(z.object({ leagueApiId: z.number().int() }))
		.mutation(async ({ ctx, input }) => {
			const entry = { league: input.leagueApiId, season: OPEN_SEASON };
			try {
				await queueImport(ctx.db, entry, () => filesComplete(entry));
			} catch (e) {
				throw e instanceof AppError ? refused(e.code) : e;
			}
			try {
				await launchImport(entry.league);
			} catch {
				// Best effort: a row left queued turns interrupted by its age.
				await dropQueuedImport(ctx.db, entry, "workerStart").catch(() => {});
				throw failed("dataStartFailed");
			}
			return { ok: true as const };
		}),
});
