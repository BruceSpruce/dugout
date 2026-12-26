// The human coach's decision on the offers of a coach window (S-18): accept one offer or decline
// all (only while he holds a club). The window wrote the offers pending and held their vacancies
// out of its hiring chain; the decision completes the window in one transaction under the game row
// lock: the human moves (spells, moves, season row, saved lineup dropped), the AI coach displaced by
// a `replace` offer is sacked, the hiring chain fills every vacancy still open (declined offers, the
// human's former club) with the window's rules from the coaches of their country alone, coaches are re-ranked and the offers stamped.
// While an offer is pending no step and no season start may run (assertNoPendingOffers).
// With the transfer window of the same position open, the requests of the players of the club he
// then holds are stored last (openLeaveRequests).
// The choice, the open vacancies and the move entries are pure (tested without a database).

import { sql } from "drizzle-orm";

import type { CareerCountry } from "~/engine/career-leagues";
import {
	type CoachWindow,
	hiringChain,
	newCoachPoints,
	type Vacancy,
} from "~/engine/coach-market";
import { AppError } from "~/server/app-error";
import { gameCoachMove, gameCoachSpell } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import {
	applyHires,
	closeSpell,
	coachCountries,
	copyClubSeasonRow,
	type LeagueClubs,
	leaveSeasonRow,
	loadLastClubs,
	loadLeagueClubs,
	type MoveEntry,
	tierMediansOf,
	type WindowHire,
	type WindowWrite,
	windowHiresOf,
} from "./coach-market";
import { rerankCoaches } from "./coach-ranking";
import { yearOf } from "./load-transition";
import { openLeaveRequests, type TransferHooks } from "./transfers";

/** A pending offer as the decision reads it. */
export type PendingOffer = {
	seasonNo: number;
	window: CoachWindow;
	clubId: number;
	tier: number;
	kind: "vacancy" | "replace";
	replacedCoachId: number | null;
	/** CALENDAR position of the window that made the offer. */
	createdPosition: number;
};

export type OfferChoice = { accept: number } | { declineAll: true };

/**
 * The accepted offer (null = all declined), or the error: `offerNotFound` without a pending offer
 * or for a club not offered; `offerRequired` for declining all while unemployed.
 */
export function chooseOffer(
	pending: readonly PendingOffer[],
	employed: boolean,
	choice: OfferChoice,
):
	| { ok: true; accepted: PendingOffer | null }
	| { ok: false; code: "offerNotFound" | "offerRequired" } {
	if (pending.length === 0) return { ok: false, code: "offerNotFound" };
	if ("declineAll" in choice) {
		return employed
			? { ok: true, accepted: null }
			: { ok: false, code: "offerRequired" };
	}
	const accepted = pending.find((o) => o.clubId === choice.accept);
	return accepted
		? { ok: true, accepted }
		: { ok: false, code: "offerNotFound" };
}

/**
 * Vacancies the decision's hiring chain fills: the vacancy offers not accepted and, when the
 * human leaves a club for the accepted offer, that club. A declined `replace` offer opens nothing
 * (its coach stays). Ordered as the chain takes them (tier, club id).
 */
export function remainingVacancies(input: {
	pending: readonly PendingOffer[];
	accepted: PendingOffer | null;
	/** The human's club before the decision (null = unemployed). */
	humanClub: Vacancy | null;
}): Vacancy[] {
	const out: Vacancy[] = input.pending
		.filter((o) => o.kind === "vacancy" && o.clubId !== input.accepted?.clubId)
		.map((o) => ({ clubId: o.clubId, tier: o.tier }));
	if (input.accepted !== null && input.humanClub !== null) {
		out.push(input.humanClub);
	}
	return out.sort((a, b) => a.tier - b.tier || a.clubId - b.clubId);
}

/**
 * Coaches the decision's chain may not move: every coach with a move row of the window (sacked,
 * hired or new: a second move of a kind would break the once-per-window key), the coach displaced
 * by the accepted offer, and the human.
 */
export function decisionMoved(
	windowMovers: Iterable<number>,
	accepted: PendingOffer | null,
	humanCoachId: number,
): Set<number> {
	const moved = new Set(windowMovers);
	if (accepted?.replacedCoachId != null) moved.add(accepted.replacedCoachId);
	moved.add(humanCoachId);
	return moved;
}

/**
 * Country of the vacancies the decision fills. The offers of a window and the club the human leaves
 * are all of his country; throws otherwise, and for a club in no league.
 */
export function vacancyCountry(
	vacancies: readonly Vacancy[],
	clubs: LeagueClubs,
): CareerCountry {
	const [country, ...others] = new Set(
		vacancies.map((v) => clubs.get(v.clubId)?.country),
	);
	if (country === undefined || others.length > 0) {
		throw new Error(
			`coach-offers: vacancies ${vacancies.map((v) => v.clubId).join(", ")} are not of one country`,
		);
	}
	return country;
}

/** The candidates of the decision's hiring chain: the coaches of `country` alone (coachCountries). */
export function chainCandidates(input: {
	country: CareerCountry;
	coaches: readonly {
		coachId: number;
		clubId: number | null;
		isHuman: boolean;
		points: number;
	}[];
	lastClubs: ReadonlyMap<number, number>;
	clubs: LeagueClubs;
}): Pick<
	Parameters<typeof hiringChain>[0],
	"unemployed" | "employed" | "tierMedians"
> {
	const countryOf = coachCountries(input.coaches, input.lastClubs, input.clubs);
	const here = input.coaches.filter(
		(c) => countryOf.get(c.coachId) === input.country,
	);
	const employed = here.flatMap(({ clubId, ...c }) => {
		const club = clubId === null ? undefined : input.clubs.get(clubId);
		return clubId === null || club === undefined
			? []
			: [{ ...c, clubId, tier: club.tier }];
	});
	return {
		unemployed: here
			.filter((c) => c.clubId === null && !c.isHuman)
			.map((c) => ({ coachId: c.coachId, points: c.points })),
		employed,
		tierMedians: tierMediansOf(employed),
	};
}

/** First seq of the decision's moves: after the window's last one (1 when it logged none). */
export const nextMoveSeq = (maxSeq: number | null): number => (maxSeq ?? 0) + 1;

/**
 * Move entries of the accepted offer, in order: the displaced AI coach sacked (reason `replaced`),
 * then the human hired (poached from his club, or from the unemployed).
 */
export function humanMoveEntries(input: {
	humanCoachId: number;
	accepted: PendingOffer;
	/** The club the human leaves (null = unemployed). */
	fromClubId: number | null;
}): MoveEntry[] {
	const { accepted } = input;
	const out: MoveEntry[] = [];
	if (accepted.kind === "replace") {
		if (accepted.replacedCoachId === null) {
			throw new Error("coach-offers: a replace offer without its coach");
		}
		out.push({
			coachId: accepted.replacedCoachId,
			clubId: accepted.clubId,
			kind: "sacked",
			reason: "replaced",
		});
	}
	out.push({
		coachId: input.humanCoachId,
		clubId: accepted.clubId,
		kind: "hired",
		source: input.fromClubId === null ? "unemployed" : "poached",
		fromClubId: input.fromClubId,
	});
	return out;
}

/** `offersPending` while the game has an offer not decided yet. */
export async function assertNoPendingOffers(
	db: DbOrTx,
	gameId: number,
): Promise<void> {
	const rows = await db.execute(
		sql`select 1 from dugout_game_coach_offer
			where game_id = ${gameId} and decided_at is null
			limit 1`,
	);
	if (rows.length > 0) throw new AppError("offersPending");
}

/** Number of the game's offers waiting for the human's decision (decided_at null). */
export async function countPendingOffers(
	db: DbOrTx,
	gameId: number,
): Promise<number> {
	const [r] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_coach_offer
			where game_id = ${gameId} and decided_at is null`,
	);
	return Number(r?.n ?? 0);
}

/** Pending offers of a game, best tier first. */
async function loadPending(
	db: DbOrTx,
	gameId: number,
): Promise<PendingOffer[]> {
	const rows = await db.execute<{
		season_no: number;
		window: CoachWindow;
		club_id: number;
		tier: number;
		kind: "vacancy" | "replace";
		replaced_coach_id: number | null;
		created_position: number;
	}>(
		sql`select season_no, "window", club_id, tier, kind, replaced_coach_id, created_position
			from dugout_game_coach_offer
			where game_id = ${gameId} and decided_at is null
			order by tier, club_id`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		window: r.window,
		clubId: r.club_id,
		tier: r.tier,
		kind: r.kind,
		replacedCoachId: r.replaced_coach_id,
		createdPosition: r.created_position,
	}));
}

/**
 * Summer: the incoming coach takes over the season row of the club left by the coach before him
 * (the row of a coach who no longer holds the club, not left, not evaluated); without one (a club
 * held by an offer, which had no coach when the goals were set) he gets the goal stored on the
 * club's offer row.
 */
async function takeSummerRow(
	w: WindowWrite,
	coachId: number,
	clubId: number,
): Promise<void> {
	const handed = await w.tx.execute(
		sql`update dugout_game_coach_season s set coach_id = ${coachId}
			where s.game_id = ${w.gameId} and s.season_no = ${w.seasonNo} and s.club_id = ${clubId}
				and s.left_position is null and s.outcome is null and s.coach_id <> ${coachId}
				and not exists (
					select 1 from dugout_game_coach c where c.id = s.coach_id and c.club_id = ${clubId}
				)
			returning s.coach_id`,
	);
	if (handed.length > 0) return;
	await w.tx.execute(
		sql`insert into dugout_game_coach_season
				(game_id, season_no, coach_id, club_id, league_api_id, expected_place, goal, extra_goal)
			select o.game_id, o.season_no, ${coachId}::int, o.club_id, cs.league_api_id,
				o.expected_place, o.goal, o.extra_goal
			from dugout_game_coach_offer o
			join dugout_game_competition gc
				on gc.game_id = o.game_id and gc.season_no = o.season_no and gc.stage = 'league'
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where o.game_id = ${w.gameId} and o.season_no = ${w.seasonNo} and o.window = 'summer'
				and o.club_id = ${clubId} and o.goal is not null
				and exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = o.club_id or f.away_club_id = o.club_id)
				)
			limit 1
			on conflict do nothing`,
	);
}

export type OfferDecision = {
	/** The club taken (null = all declined). */
	acceptedClubId: number | null;
	/** Hires of the chain that filled the vacancies left open. */
	hires: WindowHire[];
};

/**
 * Decides the human's pending offers inside the caller's transaction (see the module comment).
 * `gameNotFound`, `offerNotFound` (nothing pending, or the club is not offered), `offerRequired`
 * (declining all while unemployed). Every move holds from the window's position.
 */
export async function decideOffers(
	tx: DbOrTx,
	gameId: number,
	choice: OfferChoice,
	hooks: TransferHooks = {},
): Promise<OfferDecision> {
	const [g] = await tx.execute<{ window_open: boolean }>(
		sql`select transfer_window_position is not distinct from current_round as window_open
			from dugout_game where id = ${gameId} for update`,
	);
	if (!g) throw new AppError("gameNotFound");
	const pending = await loadPending(tx, gameId);
	const [human] = await tx.execute<{ id: number; club_id: number | null }>(
		sql`select id, club_id from dugout_game_coach
			where game_id = ${gameId} and is_human`,
	);
	if (!human) throw new AppError("gameNotFound");
	const chosen = chooseOffer(pending, human.club_id !== null, choice);
	if (!chosen.ok) throw new AppError(chosen.code);
	const { accepted } = chosen;
	const first = pending[0] as PendingOffer;
	if (
		pending.some(
			(o) =>
				o.seasonNo !== first.seasonNo ||
				o.window !== first.window ||
				o.createdPosition !== first.createdPosition,
		)
	) {
		throw new Error("coach-offers: pending offers of two windows");
	}
	const { seasonNo, window } = first;
	const w: WindowWrite = {
		tx,
		gameId,
		seasonNo,
		window,
		position: first.createdPosition,
	};
	const clubs = await loadLeagueClubs(tx, gameId, seasonNo);
	let humanClub: Vacancy | null = null;
	if (human.club_id !== null) {
		const tier = clubs.get(human.club_id)?.tier;
		if (tier === undefined) {
			throw new Error(
				`coach-offers: club ${human.club_id} is in no league of season ${seasonNo}`,
			);
		}
		humanClub = { clubId: human.club_id, tier };
	}

	const [last] = await tx.execute<{ max_seq: number | null }>(
		sql`select max(seq) as max_seq from dugout_game_coach_move
			where game_id = ${gameId} and season_no = ${seasonNo} and "window" = ${window}`,
	);
	let seq = nextMoveSeq(last?.max_seq ?? null);
	const moves: (typeof gameCoachMove.$inferInsert)[] = [];
	const log = (m: MoveEntry) =>
		moves.push({
			gameId,
			seasonNo,
			window,
			seq: seq++,
			position: w.position,
			...m,
		});
	const seasonRow = (coachId: number, clubId: number) =>
		window === "winter"
			? copyClubSeasonRow(w, coachId, clubId)
			: takeSummerRow(w, coachId, clubId);

	if (accepted !== null) {
		const entries = humanMoveEntries({
			humanCoachId: human.id,
			accepted,
			fromClubId: humanClub?.clubId ?? null,
		});
		if (accepted.replacedCoachId !== null) {
			const replaced = accepted.replacedCoachId;
			await closeSpell(w, replaced, "sacked");
			await leaveSeasonRow(w, replaced, accepted.clubId);
			const out = await tx.execute(
				sql`update dugout_game_coach set club_id = null
					where game_id = ${gameId} and id = ${replaced} and club_id = ${accepted.clubId}
						and not is_human
					returning id`,
			);
			if (out.length !== 1) {
				throw new Error(
					`coach-offers: coach ${replaced} no longer holds club ${accepted.clubId}`,
				);
			}
		}
		if (humanClub !== null) {
			await closeSpell(w, human.id, "poached");
			await leaveSeasonRow(w, human.id, humanClub.clubId);
		}
		await tx.execute(
			sql`update dugout_game_coach set club_id = ${accepted.clubId}
				where game_id = ${gameId} and id = ${human.id} and is_human`,
		);
		await tx.insert(gameCoachSpell).values({
			gameId,
			coachId: human.id,
			clubId: accepted.clubId,
			fromSeason: seasonNo,
			fromPosition: w.position,
		});
		await seasonRow(human.id, accepted.clubId);
		// The saved lineup belongs to the club he left.
		await tx.execute(
			sql`delete from dugout_game_lineup where game_id = ${gameId}`,
		);
		for (const e of entries) log(e);
	}

	const vacancies = remainingVacancies({ pending, accepted, humanClub });
	let hires: WindowHire[] = [];
	if (vacancies.length > 0) {
		const movers = await tx.execute<{ coach_id: number }>(
			sql`select distinct coach_id from dugout_game_coach_move
				where game_id = ${gameId} and season_no = ${seasonNo} and "window" = ${window}`,
		);
		const coaches = await tx.execute<{
			id: number;
			club_id: number | null;
			is_human: boolean;
			points: number;
		}>(
			sql`select id, club_id, is_human, points from dugout_game_coach
				where game_id = ${gameId}`,
		);
		const country = vacancyCountry(vacancies, clubs);
		const chain = hiringChain({
			vacancies,
			...chainCandidates({
				country,
				coaches: coaches.map((c) => ({
					coachId: c.id,
					clubId: c.club_id,
					isHuman: c.is_human,
					points: Number(c.points),
				})),
				lastClubs: await loadLastClubs(tx, gameId),
				clubs,
			}),
			newCoachPoints,
			moved: decisionMoved(
				movers.map((m) => m.coach_id),
				accepted,
				human.id,
			),
		});
		hires = windowHiresOf(chain, {
			gameId,
			coachCount: coaches.length,
			year: yearOf(seasonNo),
			country,
		});
		await applyHires(w, hires, log, seasonRow);
	}
	if (moves.length > 0) await tx.insert(gameCoachMove).values(moves);
	await rerankCoaches(tx, gameId, seasonNo, { keepPrevRank: true });
	await tx.execute(
		sql`update dugout_game_coach_offer
			set decided_at = now(), accepted = (club_id = ${accepted?.clubId ?? null}::int) is true
			where game_id = ${gameId} and decided_at is null`,
	);
	// Closed only in a career whose window ran before the user could trade.
	if (g.window_open) {
		const at = { seasonNo, window, position: w.position };
		await openLeaveRequests(tx, gameId, at, hooks);
	}
	return { acceptedClubId: accepted?.clubId ?? null, hires };
}

/** A pending offer as the views show it. */
export type OfferView = {
	clubId: number;
	clubName: string;
	tier: number;
	/** League of the club in the offer's season (null when not found). */
	leagueApiId: number | null;
	leagueName: string | null;
	kind: "vacancy" | "replace";
	/** The AI coach a `replace` offer displaces. */
	replacedCoachName: string | null;
};

/** The human's pending offers (best tier first) and whether he holds a club. */
export async function loadPendingOffers(
	db: DbOrTx,
	gameId: number,
): Promise<{
	employed: boolean;
	window: CoachWindow | null;
	offers: OfferView[];
}> {
	const rows = await db.execute<{
		club_id: number;
		club_name: string;
		tier: number;
		window: CoachWindow;
		kind: "vacancy" | "replace";
		replaced_coach_name: string | null;
		league_api_id: number | null;
		league_name: string | null;
	}>(
		sql`select o.club_id, c.name as club_name, o.tier, o."window", o.kind,
				rc.name as replaced_coach_name, l.league_api_id, l.league_name
			from dugout_game_coach_offer o
			join dugout_club c on c.id = o.club_id
			left join dugout_game_coach rc on rc.id = o.replaced_coach_id
			left join lateral (
				select cs.league_api_id, cs.name as league_name
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = o.game_id and gc.season_no = o.season_no and gc.stage = 'league'
					and exists (
						select 1 from dugout_fixture f
						where f.competition_season_id = gc.competition_season_id
							and (f.home_club_id = o.club_id or f.away_club_id = o.club_id)
					)
				limit 1
			) l on true
			where o.game_id = ${gameId} and o.decided_at is null
			order by o.tier, o.club_id`,
	);
	const [human] = await db.execute<{ club_id: number | null }>(
		sql`select club_id from dugout_game_coach where game_id = ${gameId} and is_human`,
	);
	return {
		employed: (human?.club_id ?? null) !== null,
		window: rows[0]?.window ?? null,
		offers: rows.map((r) => ({
			clubId: r.club_id,
			clubName: r.club_name,
			tier: r.tier,
			leagueApiId: r.league_api_id,
			leagueName: r.league_name,
			kind: r.kind,
			replacedCoachName: r.replaced_coach_name,
		})),
	};
}
