// Daily request quota of API-Football (from the free /status call) and the budget derived from it.

import type { ApiResult } from "./client";

export type Quota = { limitDay: number; usedToday: number };

type Json = Record<string, unknown>;

/** Limit and used requests of today from a /status response; null when either is missing. */
export function parseQuota(status: ApiResult): Quota | null {
	const req = (status.response as Json | undefined)?.requests as
		| Json
		| undefined;
	const limitDay = Number(req?.limit_day);
	const usedToday = Number(req?.current);
	if (!Number.isFinite(limitDay) || !Number.isFinite(usedToday)) return null;
	return { limitDay, usedToday };
}

/**
 * Requests to spend now: the quota left minus a margin (the counter can lag), at most `cap`.
 * Unknown quota gives `cap`; a NaN cap falls back to 95.
 */
export function dailyBudget(quota: Quota | null, cap = 95, margin = 5): number {
	const limit = Number.isNaN(cap) ? 95 : cap;
	const left = quota ? quota.limitDay - quota.usedToday - margin : limit;
	return Math.max(0, Math.min(limit, Number.isFinite(left) ? left : limit));
}
