// Career smoke test with timing: creates a career through the same server functions as the
// routers (src/server/game/*, round-tx.ts), checks the goals of every coach (also after the start
// of season 2), plays the world steps of season 1 (league steps, League Cup and FA Cup rounds and
// play-off stages; the user's match with the AI lineup: start, clock to the end, finish; a stage
// without his match: playStage; his first cup match and his first play-off match are left at 37'
// instead), checks the cups of the career's countries (rounds, entrants, winners, shootouts, cup
// yellows; the FA Cup format in checkFaCup, the Copa del Rey in checkCopa, the super cups by
// SUPER_CUP_RULES in checkSuperCups), the
// evaluation of the goals, the bonuses, points and ranks after the final and prints the outcomes
// per tier, then starts season 2 and plays some of its steps. Prints per step ms and queries,
// matches and player states written; then sum, median and max, consistency checks of the world, of
// the season transition, of the appearances (the first step write is also replayed and rolled back),
// of their statistics, ratings and the goals' assists, of the coach points and of the coach dashboards (human and AI), and the ranking's top 5 with the human's place. Prints ms and queries of
// the career creation and of the season start. The coach windows (winter in the write leaving
// league step WINTER_WINDOW_AFTER_LEAGUE_STEP, summer in startSeason) print their ms and moves and
// are checked by checkCoachMarket (one coach per club, the human's spells, moves and club, no
// pending offer, spells, moves, ledger clubs, season rows) and a repeated winter write. Offers of
// the human (S-18): whenever a window leaves offers pending, an employed human declines all and an
// unemployed one accepts the first (the first decision is repeated and must fail offerNotFound);
// while unemployed the smoke plays idle steps (idleStepInDb, the first IDLE_STEPS positions) and
// then skips to the window (skipToWindowInDb). Paid training: before every position the human tries
// to buy a session (payTrainingInTx; team and individual in turn) and gets it or the refusal the
// smoke expects; checkTraining verifies the ledger. Transfers of the AI clubs: right after each
// window (before the human's decision) checkTransferWindow compares its ledger rows with the world
// it left, at the end checkTransferLedger recomputes prices, incomes, limits and clubs with the
// rules written here (TRANSFER_RULES). The user's transfers: after the AI rows are checked and his
// offers decided he trades in every open window (tradeHuman: a sale, a purchase, refusals; in a
// career of several countries across the border when somebody there can trade with him), outside
// one he gets the expected refusal; in one window his whole squad is forced to ask to leave (test
// hook forceLeaveRequests, never passed by the routers): the start is refused, one player is kept,
// one sold, all are settled (checkLeaveRequests, checkArrivals). Generations: the summer's retirements and academy players
// against GENERATION_RULES (checkGenerations), nobody retired in a later squad, lineup or match
// (checkRetired), no raw potential in any answer of the career API (checkPayloads). Cup draws not
// seen yet (drawWatch): the first round with a match of the user is marked as seen at the league
// position that announces it, every other one is left unseen up to its cup position; both through the
// API on the round, cup, club and inbox screens. Deletes the career at the end unless --keep.
//
// Run:   npm run career:smoke -- [--steps 65] [--season2-steps 3] [--club <club id> | --start-country England|Spain|random] [--seed 1] [--sack-human] [--abroad] [--split-country background|interrupted|mixed] [--countries England] [--no-super-cups] [--keep]
// Needs: DATABASE_URL in .env and a loaded career world (every league of CAREER_LEAGUES and the European
//          pool, or the leagues of --countries, without the pool).
// --steps: the last position of season 1 to play, 1 to 65 (CALENDAR: the season starts with the
//          Community Shield at 0; League Cup rounds at 3, 7, 12, 20, 30, 40, 49; FA Cup rounds at
//          15, 22, 27, 35, 42, 46, 53, 58, 61; Copa del Rey rounds at 7, 15, 22, 30, 35, 42, 49,
//          53, 61; Supercopa at 20, 27; 63..65 = play-offs; a start of the human's league after a
//          pause covers several). 65 reaches the end of the season, then season 2 starts.
// --season2-steps: the last position of season 2 to play after its start (0 = the Community Shield
//          only); 6 reach round 1 of the Copa del Rey, 22 the round in which its top four enter
//          (checkCopaOrder), 27 the final of the Supercopa.
// --club:  the human's club (a club of tiers 1-4 of either country); default a random club, see
//          --start-country.
// --start-country: where the random club comes from: a market country of --countries (default England) or
//          random (the draw takes the country too). Not with --club. Checks the club (the lowest
//          league of the country, no reserve team) and the candidates of its start swap: 5 for a
//          random country, 4 for a chosen one, all from the lower half of a league above.
// --sack-human: the season 1 winter window sacks the human (test hook forceSackHuman of the step
//          writes, never passed by the routers); with --steps 65 the smoke then plays idle steps,
//          skips to the season end, starts season 2 (summer window: at least one offer, a step
//          while it is pending must fail offersPending), accepts the first offer and plays
//          --season2-steps with the new club.
// --abroad: the season 1 winter window gives the human an offer from Spain (test hook forceOfferFrom
//          of the step writes and of startSeason, never passed by the routers) and he accepts it: he
//          plays the rest of the season there, up to its last play-off position, and the summer
//          window brings him an offer from England, which he accepts before --season2-steps. Checks
//          his club and country after each decision, a session of paid training and a traded window
//          in Spain, no cup draws of England while he is there, his league played to the end and his
//          goal, and the history of season 1. Needs --steps 65, both countries and a career that
//          starts in England (also with --club); not with --sack-human.
// --split-country: both pool groups play as another country (test hook countryOf of the starts and
//          step writes, never passed by the routers), so the user's live match names it and its
//          matches wait in game_live_match.other_background. background: playOthersInDb before the
//          end of every match; interrupted: never (the finish plays them); mixed: in turn before the
//          end, two at once, concurrently with the finish, never. Checks that nothing of them is
//          written before the finish, every match once after it, and that a late write changes
//          nothing; prints the median ms of playOthersInDb and of the finish. The step seeds are the
//          same in every mode. A user whose club is in the pool has no cup of his country: his cup
//          matches cannot be played in this mode.
// --countries: comma-separated countries of the career (test hook of createCareer, never passed by
//          the routers), England among them; default all. With England alone the smoke plays exactly
//          what it played before the world had other countries.
// --no-super-cups: a career without the Community Shield and the Supercopa (test hook superCups of
//          createCareer, startSeason and the step writes, never passed by the routers): its seasons
//          start at position 1 and with England alone it plays exactly what it played before them.
// Timing: at the end one line per measure, TIMING <name>=<ms>: league-step-median-ms (start and
//          finish of a league step with the user's match, the other countries computed in the
//          finish), no-user-match-median-ms (a league step played without him: idle steps, and in
//          a world of several countries also IDLE_PROBE_STEPS, played in a transaction that is
//          rolled back; England alone gets samples only with --sack-human), cup-position-max-ms (the
//          slowest cup position, start and finish), create-ms and season-start-ms.
// Exit:  0 consistency OK, 3 a consistency check failed, 1 error.

import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import superjson from "superjson";
import {
	ATTRIBUTE_IDS,
	aggregateAttributes,
	type PlayerAttributes,
	type PlayerAttributeValues,
} from "../src/engine/attributes";
import {
	bonusStake,
	cupBonus,
	evaluateGoal,
	type GoalId,
	type GoalOutcome,
	goalFor,
} from "../src/engine/board-goal";
import {
	CAREER_COUNTRIES,
	CAREER_LEAGUES,
	type CareerCountry,
	type CareerLeague,
	careerLeagueOf,
	findCareerLeague,
	isMarketCountry,
	MARKET_COUNTRIES,
} from "../src/engine/career-leagues";
import type { CoachWindow } from "../src/engine/coach-market";
import {
	COACH_POINTS,
	PLAYOFF_WEIGHT_FACTOR,
	squadExpected,
} from "../src/engine/coach-points";
import { CUP_TIER_SIZES, cupWinner } from "../src/engine/league-cup";
import { EXTRA_TIME_END, kickoffRatings } from "../src/engine/live-match";
import { outcomeProbabilities } from "../src/engine/match";
import {
	PAID_TRAINING,
	sessionPrice,
	TRAINING_AREAS,
	type TrainingChoice,
	trainees,
} from "../src/engine/paid-training";
import { DEVELOPMENT_MODEL } from "../src/engine/player-development";
import { scorerAwards } from "../src/engine/scorer-bonus";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
} from "../src/engine/season-transition";
import { START_SWAPS } from "../src/engine/start-swap";
import { bestElevenFor } from "../src/engine/tactics";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	lastLeagueStepOf,
	PLAYOFF_ROUNDS,
	SUPERCOPA_ID,
	stepOfRound,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
	WORLD_STEPS,
} from "../src/engine/world-calendar";
import { nationalityCode } from "../src/i18n/nationality";
import type { Db } from "../src/import/api-football/load";
import { careerTierOf } from "../src/import/world/england";
import { EUROPE_POOL } from "../src/import/world/europe-pool";
import {
	SPANISH_GROUP_CENTRES,
	seniorClubKeyOf,
	spanishClubLocation,
} from "../src/import/world/spain-clubs";
import { appRouter, createCaller } from "../src/server/api/root";
import {
	AppError,
	type AppErrorCode,
	isAppError,
} from "../src/server/app-error";
import * as schema from "../src/server/db/schema";
import type { DbOrTx } from "../src/server/db/types";
import { coachTactic } from "../src/server/engine-input/coaches";
import { loadClubDashboard } from "../src/server/game/club-dashboard";
import { loadCoachDashboard } from "../src/server/game/coach-dashboard";
import { loadPlayerGoal } from "../src/server/game/coach-goals";
import { loadCoachWindows } from "../src/server/game/coach-history";
import type { WindowHooks } from "../src/server/game/coach-market";
import {
	countPendingOffers,
	decideOffers,
	loadPendingOffers,
} from "../src/server/game/coach-offers";
import { humanCoachProfile } from "../src/server/game/coach-profile";
import { loadRanking } from "../src/server/game/coach-ranking";
import {
	CUP_DEFS,
	createCupRound,
	cupFinalWinner,
	cupIdOf,
	loadCupCompetitionId,
	loadCupCompetitionIds,
	loadCupFinals,
	loadCupMatches,
	loadCupsPlayedAt,
	loadRevealPosition,
	type SuperCupHook,
} from "../src/server/game/cup";
import { loadPendingDraws } from "../src/server/game/cup-draw-seen";
import {
	loadSeasonStartPoints,
	seasonYearOf,
	sumTenths,
} from "../src/server/game/development";
import { loadPoolClubs } from "../src/server/game/europe-pool";
import { countUnread, loadInbox } from "../src/server/game/inbox";
import {
	type InboxKind,
	isDelivered,
	messageKey,
	parseParams,
} from "../src/server/game/inbox-model";
import { MIN_SQUAD_SIZE } from "../src/server/game/leagues";
import { loadPlayerStates } from "../src/server/game/lineup";
import {
	createCareer,
	loadCareer,
	loadCareerCountries,
	loadTotalRounds,
} from "../src/server/game/load-career";
import {
	loadStartInput,
	lockLiveRow,
	saveOtherBackground,
	updateLiveProgress,
	writeRoundFinish,
} from "../src/server/game/load-match";
import {
	createPlayoffFinals,
	createPlayoffSemis,
	loadSeasonOutcome,
} from "../src/server/game/load-transition";
import {
	advanceMatch,
	finishRound,
	type GamePosition,
	type LiveMatchRow,
	type LiveStatus,
} from "../src/server/game/match-flow";
import { payTrainingInTx } from "../src/server/game/paid-training";
import {
	bySquadOrder,
	compareWorldAttributes,
	computeWorldAttributes,
	loadGameSquads,
	loadStoredPlayers,
} from "../src/server/game/player-attributes";
import { loadPlayerDashboard } from "../src/server/game/player-dashboard";
import { filterRankingByTier, NO_CLUB_TIER } from "../src/server/game/ranking";
import {
	dropStaleRowOnRoundMoved,
	exitInTx,
	type FinishSummary,
	finishInTx,
	idleStepInDb,
	playOthersInDb,
	playStageInDb,
	type StepHooks,
	skipToWindowInDb,
	startInDb,
} from "../src/server/game/round-tx";
import {
	type SeasonStartHooks,
	startSeason,
	startSeasonInTx,
} from "../src/server/game/season-start";
import {
	type SeasonTransition,
	seasonOverview,
	seasonTransition,
} from "../src/server/game/season-summary";
import {
	finishStartSwaps,
	loadStartSwap,
	pickStartSwap,
	skipStartSwap,
	startSwapsLeft,
} from "../src/server/game/start-swap";
import {
	groupTransferWindows,
	loadTransfers,
} from "../src/server/game/transfer-history";
import { loadArrivals, type TransferHooks } from "../src/server/game/transfers";
import { finalTables, transitionSeed } from "../src/server/game/transition";
import {
	buyPlayerInTx,
	keepPlayerInTx,
	loadOpenWindow,
	sellPlayerInTx,
} from "../src/server/game/user-transfers";
import { careerStageOf, START_COUNTRY } from "../src/server/game/world";

const USAGE =
	"Usage: npm run career:smoke -- [--steps 1..65] [--season2-steps 3] [--club <club id> | --start-country England|Spain|random] [--seed 1] [--sack-human] [--abroad] [--split-country background|interrupted|mixed] [--countries England] [--no-super-cups] [--keep]";

/** The country the human works in with --abroad, from the winter to the end of season 1. */
const ABROAD: CareerCountry = "Spain";

/** Paid training sessions of season 1 the human keeps for his club there. */
const SESSIONS_ABROAD = 3;

/** Positions an unemployed human plays one by one (idleStepInDb) before skipping to the window. */
const IDLE_STEPS = 3;

/** Minute the first cup match and the first play-off match of the user are left at. */
const EXIT_MINUTE = 37;
/** Where a promoted and a relegated club of a league go (League Two relegates into the pool). */
const ABOVE: Record<number, number[]> = {
	40: [39],
	41: [40],
	42: [41],
	900001: [42],
	900002: [42],
};
const BELOW: Record<number, number[]> = {
	39: [40],
	40: [41],
	41: [42],
	42: [900001, 900002],
};
/** League steps of season 1 measured without the user's match (probeIdleStep): every league plays in them. */
const IDLE_PROBE_STEPS: readonly number[] = [4, 11, 13, 19, 26, 33, 37, 43];
/** Position of the last league step of a season (the user's country, England). */
const LAST_LEAGUE_POSITION = CALENDAR.positionOfLeagueStep(WORLD_STEPS);
function arg(name: string, fallback?: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

const SPLIT_MODES = ["background", "interrupted", "mixed"] as const;
type SplitMode = (typeof SPLIT_MODES)[number];
/** --split-country as given; undefined without the option. main rejects a value outside SPLIT_MODES. */
const splitArg = process.argv.includes("--split-country")
	? (arg("split-country") ?? "")
	: undefined;
const splitMode = SPLIT_MODES.find((m) => m === splitArg);
/** The country of the pool groups with --split-country. */
const SPLIT_COUNTRY = "Testland";
const SPLIT_LEAGUES = [900001, 900002];
const splitCountryOf = (leagueApiId: number): string =>
	SPLIT_LEAGUES.includes(leagueApiId)
		? SPLIT_COUNTRY
		: careerLeagueOf(leagueApiId).country;
/** Whether the career has the super cups; not with --no-super-cups. */
const superCups = !process.argv.includes("--no-super-cups");
/** Test hook of --no-super-cups (empty without it) for the career creation, the season start and every step write. */
const SUPER_CUP_HOOK: SuperCupHook = superCups ? {} : { superCups: false };
/** Position a season starts at: that of the Community Shield, without the super cups that of league step 1. */
const SEASON_START = superCups ? 0 : 1;
/**
 * Test hooks of --split-country and --no-super-cups (empty without them). Every start, stage, idle,
 * skip, exit, finish and world read of the script gets them: all of them must agree on the countries.
 */
const RUN_HOOKS: Pick<StepHooks, "countryOf" | "superCups"> = {
	...(splitMode === undefined ? {} : { countryOf: splitCountryOf }),
	...SUPER_CUP_HOOK,
};

/** The countries of --countries; undefined = the whole world. main rejects an unknown one and a list without START_COUNTRY. */
const countriesArg = process.argv.includes("--countries")
	? (arg("countries") ?? "").split(",")
	: undefined;
const isCountry = (x: string): x is CareerCountry =>
	CAREER_LEAGUES.some((l) => l.country === x);
const countries = countriesArg?.filter(isCountry);
/** --start-country as given (default START_COUNTRY); undefined with --club. main rejects one outside MARKET_COUNTRIES. */
const startCountryArg =
	process.argv.includes("--start-country") || !process.argv.includes("--club")
		? (arg("start-country", START_COUNTRY) ?? "")
		: undefined;
/** The country the career must start in; undefined with --club or a random one. */
const startCountry =
	startCountryArg !== undefined && isMarketCountry(startCountryArg)
		? startCountryArg
		: undefined;
/** The start of a career at a random club, by the rules of the game (S-31). */
const START_RULES = {
	/** The lowest league of the country; the candidates of the swap play one tier above. */
	tier: 4,
	/** Candidates of the swap when the country is drawn too, and when it is chosen. */
	candidates: { random: 5, chosen: 4 },
} as const;
/** The leagues the career must have, in the order of the registry. */
const expectedLeagues = CAREER_LEAGUES.filter(
	(l) => countries === undefined || countries.includes(l.country),
).map((l) => l.leagueApiId);

/** The leagues of the career (its season 1), in the order of the registry. */
async function loadLeagueIds(
	db: DbOrTx,
	gameId: number,
): Promise<CareerLeagueId[]> {
	const rows = await db.execute<{ league_api_id: number }>(
		sql`select cs.league_api_id from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'`,
	);
	const own = new Set(rows.map((r) => r.league_api_id));
	return CAREER_LEAGUES.filter((l) => own.has(l.leagueApiId)).map(
		(l) => l.leagueApiId as CareerLeagueId,
	);
}

/** Deterministic rng in [0, 1) (mulberry32) for the random club and the step seeds. */
function rngOf(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const median = (xs: number[]): number => {
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length === 0
		? 0
		: s.length % 2 === 1
			? (s[m] ?? 0)
			: ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

type Check = (pass: boolean, line: string) => void;

/** A ranking row of a coach who holds a club (an unemployed coach has clubId null). */
const employed = <T extends { clubId: number | null }>(
	r: T,
): r is T & { clubId: number } => r.clubId !== null;

let nationalitiesMissing = 0;

type Timed<T> = { value: T; ms: number; q: number };

/** Results of one season per competition vs. its fixtures in the steps up to `lastStep`. */
async function checkResults(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	lastStep: number,
) {
	const counts = await db.execute<{
		competition_season_id: number;
		stage: "league" | "playoff" | "cup";
		league_api_id: number;
		name: string;
		total_rounds: number;
		fixtures: number;
		results: number;
	}>(
		sql`select gc.competition_season_id, gc.stage, cs.league_api_id, cs.name,
				(select max(round) from dugout_fixture f where f.competition_season_id = gc.competition_season_id)::int as total_rounds,
				(select count(*) from dugout_fixture f where f.competition_season_id = gc.competition_season_id)::int as fixtures,
				(select count(*) from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
					where r.game_id = ${gameId} and r.season_no = ${seasonNo}
						and f.competition_season_id = gc.competition_season_id)::int as results
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
				and gc.stage in ('league', 'playoff', 'cup')
			order by gc.stage, gc.tier, gc.competition_season_id`,
	);
	for (const c of counts) {
		const rounds = await db.execute<{ round: number; n: number }>(
			sql`select round, count(*)::int as n from dugout_fixture
				where competition_season_id = ${c.competition_season_id} group by round`,
		);
		// Play-off and cup round r are played at their positions, not on the league calendar.
		const expected = rounds
			.filter(
				(r) =>
					(c.stage === "playoff"
						? CALENDAR.positionOfPlayoffRound(
								r.round,
								careerLeagueOf(c.league_api_id).country,
							)
						: c.stage === "cup"
							? CALENDAR.positionOfCupRound(cupIdOf(c.league_api_id), r.round)
							: CALENDAR.positionOfLeagueStep(
									stepOfRound(
										r.round,
										c.total_rounds,
										careerLeagueOf(c.league_api_id).country,
									),
								)) <= lastStep,
			)
			.reduce((a, r) => a + r.n, 0);
		check(
			c.results === expected,
			`season ${seasonNo} ${c.name} (${c.league_api_id}${c.stage === "league" ? "" : c.stage === "playoff" ? ", play-offs" : ", cup"}): ${c.results} results, expected ${expected} after step ${lastStep} (${c.fixtures} fixtures, ${c.total_rounds} rounds)`,
		);
	}
}

/** League (league api id) of every club per the league fixtures of one season of the game. */
async function loadMembership(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<{ clubId: number; leagueApiId: number }[]> {
	const rows = await db.execute<{ club_id: number; league_api_id: number }>(
		sql`select distinct x.club_id, cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			cross join lateral (values (f.home_club_id), (f.away_club_id)) as x(club_id)
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'`,
	);
	return rows.map((r) => ({
		clubId: r.club_id,
		leagueApiId: r.league_api_id,
	}));
}

/** Country and tier of the league of every club in one season of the game. */
async function loadClubLeagues(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, CareerLeague>> {
	const rows = await loadMembership(db, gameId, seasonNo);
	return new Map(rows.map((r) => [r.clubId, careerLeagueOf(r.leagueApiId)]));
}

/** A club's record in a final table. */
type RecordRow = {
	clubId: number;
	points: number;
	diff: number;
	scored: number;
};

/** Final table (champion first) per league of one season, aggregated in SQL. */
async function loadRecords(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, RecordRow[]>> {
	const rows = await db.execute<{
		league_api_id: number;
		club_id: number;
		name: string;
		points: number;
		diff: number;
		scored: number;
	}>(
		sql`select cs.league_api_id, c.id as club_id, c.name,
				sum(case when x.gf > x.ga then 3 when x.gf = x.ga then 1 else 0 end)::int as points,
				sum(x.gf - x.ga)::int as diff, sum(x.gf)::int as scored
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			cross join lateral (values
				(f.home_club_id, r.home_goals, r.away_goals),
				(f.away_club_id, r.away_goals, r.home_goals)) as x(club_id, gf, ga)
			join dugout_club c on c.id = x.club_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
			group by cs.league_api_id, c.id, c.name`,
	);
	const sorted = [...rows].sort(
		(a, b) =>
			b.points - a.points ||
			b.diff - a.diff ||
			b.scored - a.scored ||
			a.name.localeCompare(b.name),
	);
	const tables = new Map<number, RecordRow[]>();
	for (const r of sorted) {
		const table = tables.get(r.league_api_id) ?? [];
		table.push({
			clubId: r.club_id,
			points: r.points,
			diff: r.diff,
			scored: r.scored,
		});
		tables.set(r.league_api_id, table);
	}
	return tables;
}

const isSpanish = (leagueApiId: number): boolean =>
	careerLeagueOf(leagueApiId).country === "Spain";

type PlayoffRow = {
	league_api_id: number;
	squad_source: string;
	source_key: string;
	round: number;
	home: number;
	away: number;
	hg: number;
	ag: number;
	extra_time: boolean;
	hp: number | null;
	ap: number | null;
};

/** Winner of a match from its goals, else its shootout. */
const matchWinner = (m: PlayoffRow): number | null =>
	m.hg !== m.ag
		? m.hg > m.ag
			? m.home
			: m.away
		: m.hp === null || m.ap === null
			? null
			: m.hp > m.ap
				? m.home
				: m.away;

/** The played play-off matches of a season, by league, round and creation. */
const loadPlayoffRows = (db: DbOrTx, gameId: number, seasonNo: number) =>
	db.execute<PlayoffRow>(
		sql`select cs.league_api_id, cs.squad_source, f.source_key, f.round,
				f.home_club_id as home, f.away_club_id as away, r.home_goals as hg, r.away_goals as ag, r.extra_time,
				r.home_pens as hp, r.away_pens as ap
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'playoff'
			order by cs.league_api_id, f.round, f.id`,
	);

/**
 * England's play-offs of a finished season against its tables: pairs and hosts of the semi-finals,
 * extra time and shootouts only where the tie was level, the finalists. Prints every match and
 * returns the winner per league. Spain's: checkSpanishSeason.
 */
async function checkPlayoffs(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	tables: Map<number, number[]>,
): Promise<Map<number, number>> {
	const rows = await loadPlayoffRows(db, gameId, seasonNo);
	const winners = new Map<number, number>();
	for (const leagueApiId of await loadLeagueIds(db, gameId)) {
		if (isSpanish(leagueApiId)) continue;
		const range = CAREER_RULES[leagueApiId].playoff;
		if (!range) continue;
		const [from, to] = range;
		const table = tables.get(leagueApiId) ?? [];
		const own = rows.filter((r) => r.league_api_id === leagueApiId);
		for (const m of own) {
			console.log(
				`play-off ${leagueApiId} round ${m.round}: place ${table.indexOf(m.home) + 1} - place ${table.indexOf(m.away) + 1} ${m.hg}:${m.ag}${m.extra_time ? " aet" : ""}${m.hp === null ? "" : `, pens ${m.hp}:${m.ap}`}`,
			);
		}
		const legs = (round: number) => own.filter((r) => r.round === round);
		// Lower placed at home first: best against worst place, then the two in between.
		const pairs = [
			[to, from],
			[to - 1, from + 1],
		].map(
			([home, away]) => `${table[(home ?? 0) - 1]}-${table[(away ?? 0) - 1]}`,
		);
		check(
			own.length === 5 &&
				legs(1)
					.map((m) => `${m.home}-${m.away}`)
					.join() === pairs.join(),
			`play-off ${leagueApiId}: ${own.length}/5 matches, semi-final pairs of places ${to}-${from} and ${to - 1}-${from + 1}`,
		);
		const finalists: number[] = [];
		let decidedRight = legs(1).every((m) => !m.extra_time && m.hp === null);
		for (const first of legs(1)) {
			const second = legs(2).find(
				(m) => m.home === first.away && m.away === first.home,
			);
			if (!second) {
				decidedRight = false;
				continue;
			}
			const home = second.hg + first.ag;
			const away = second.ag + first.hg;
			if (home !== away) {
				finalists.push(home > away ? second.home : second.away);
				decidedRight &&= second.hp === null;
			} else {
				decidedRight &&= second.extra_time && second.hp !== null;
				const pens = matchWinner({ ...second, hg: 0, ag: 0 });
				if (pens !== null) finalists.push(pens);
			}
		}
		const final = legs(PLAYOFF_ROUNDS)[0];
		const winner = final ? matchWinner(final) : null;
		if (final) {
			decidedRight &&=
				final.hg === final.ag
					? final.extra_time && final.hp !== null
					: final.hp === null;
		}
		check(
			decidedRight && winner !== null,
			`play-off ${leagueApiId}: extra time and shootouts only for level ties, a winner of the final`,
		);
		check(
			final !== undefined &&
				finalists.length === 2 &&
				finalists.includes(final.home) &&
				finalists.includes(final.away),
			`play-off ${leagueApiId}: the final between the semi-final winners`,
		);
		if (winner !== null) winners.set(leagueApiId, winner);
	}
	return winners;
}

/**
 * Spain's rules, written here apart from the game (src/engine/spanish-transition.ts is not used).
 * Places count without the reserve teams that may not go up or are pulled down. Change them
 * together with SPANISH_RULES.
 */
const SPAIN_TIERS: {
	tier: number;
	leagues: number[];
	/** Direct promotions per league. */
	up: number;
	/** Clubs per league in the play-offs, right after the direct places. */
	playoff: number;
	/** Best clubs of the tier in the next place that go up too. */
	bestNext: number;
	/** Direct relegations per league. */
	down: number;
	/** Clubs of the tier in the play-out: two of them go down. */
	playout: number;
}[] = [
	{
		tier: 1,
		leagues: [140],
		up: 0,
		playoff: 0,
		bestNext: 0,
		down: 3,
		playout: 0,
	},
	{
		tier: 2,
		leagues: [141],
		up: 2,
		playoff: 4,
		bestNext: 0,
		down: 4,
		playout: 0,
	},
	{
		tier: 3,
		leagues: [435, 436],
		up: 1,
		playoff: 4,
		bestNext: 0,
		down: 5,
		playout: 0,
	},
	{
		tier: 4,
		leagues: [875, 876, 877, 878, 879],
		up: 1,
		playoff: 4,
		bestNext: 0,
		down: 5,
		playout: 4,
	},
	{
		tier: 5,
		leagues: [900011, 900012, 900013, 900014, 900015],
		up: 5,
		playoff: 0,
		bestNext: 2,
		down: 0,
		playout: 0,
	},
];
/** Clubs going down, and as many up, between tiers 1-2, 2-3, 3-4 and 4-5. */
const SPAIN_EXCHANGE = [3, 4, 10, 27];
/** Matches per play-off competition: two-legged semi-finals and final, or the two ties of the play-out. */
const SPAIN_COMPETITIONS = [
	...[141, 435, 436, 875, 876, 877, 878, 879].map((l) => `${l} game_playoff 6`),
	"875 game_playout 4",
];

type SpanishSeason = {
	/** Club -> how it left its tier. */
	moves: Map<number, "promoted" | "playoff" | "relegated">;
	/** Clubs that won a promotion final. */
	finalWinners: Set<number>;
	/** Reserve teams held back and sent down because of their senior team. */
	blocked: Set<number>;
	dragged: Set<number>;
	/** Reserve team -> senior team. */
	seniors: Map<number, number>;
	/** Source key per club. */
	keys: Map<number, string>;
	/** Tier of every club next season. */
	nextTier: Map<number, number>;
};

/** Better record first: points, goal difference, goals. */
const byRecord = (a: RecordRow, b: RecordRow) =>
	b.points - a.points || b.diff - a.diff || b.scored - a.scored;

/** A two-legged tie read from its matches; `faults` = what breaks the rules of a tie. */
type SpanishTieRow = {
	league: number;
	source: string;
	/** Home club of the first leg, then of the second one. */
	first: number;
	second: number;
	/** The source key says that the seeding decides a level tie. */
	seeded: boolean;
	winner: number | null;
	faults: string[];
};

function spanishTiesOf(rows: PlayoffRow[], round: number): SpanishTieRow[] {
	return rows
		.filter((r) => r.round === round)
		.map((a) => {
			const faults: string[] = [];
			const back = rows.filter(
				(r) =>
					r.round === round + 1 &&
					r.league_api_id === a.league_api_id &&
					r.squad_source === a.squad_source &&
					r.home === a.away &&
					r.away === a.home,
			);
			const b = back[0];
			const seeded = a.source_key.endsWith(":seed");
			const tie = {
				league: a.league_api_id,
				source: a.squad_source,
				first: a.home,
				second: a.away,
				seeded,
				faults,
			};
			if (a.extra_time || a.hp !== null) {
				faults.push("extra time or penalties in a first leg");
			}
			if (!b || back.length !== 1) {
				faults.push(`${back.length} second legs`);
				return { ...tie, winner: null };
			}
			if (b.source_key.endsWith(":seed") !== seeded) {
				faults.push("another tie break in the second leg");
			}
			const diff = b.hg + a.ag - (b.ag + a.hg);
			if (diff !== 0) {
				if (b.hp !== null) faults.push("penalties in a decided tie");
				return { ...tie, winner: diff > 0 ? b.home : b.away };
			}
			if (!b.extra_time) faults.push("level without extra time");
			if (seeded) {
				if (b.hp !== null)
					faults.push("penalties although the seeding decides");
				return { ...tie, winner: b.home };
			}
			if (b.hp === null || b.ap === null || b.hp === b.ap) {
				faults.push("level without penalties");
				return { ...tie, winner: null };
			}
			return { ...tie, winner: b.hp > b.ap ? b.home : b.away };
		});
}

/**
 * Spain's end of season against SPAIN_TIERS: from the final tables and the play-offs as they were
 * played, tier by tier from the top (a reserve team depends on where its senior team goes): who
 * played off, with whom and where, extra time and penalties, and who goes up and down. Returns what
 * the evaluation and season 2 must show.
 */
async function checkSpanishSeason(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	records: Map<number, RecordRow[]>,
): Promise<SpanishSeason> {
	const rows = (await loadPlayoffRows(db, gameId, seasonNo)).filter((r) =>
		isSpanish(r.league_api_id),
	);
	const counts = new Map<string, number>();
	for (const r of rows) {
		const key = `${r.league_api_id} ${r.squad_source}`;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const competitions = [...counts].map(([k, n]) => `${k} ${n}`).sort();
	check(
		competitions.join() === [...SPAIN_COMPETITIONS].sort().join(),
		`Spain's play-offs: ${competitions.length} competitions (league, kind, matches: ${competitions.join("; ")})`,
	);

	const clubs = await db.execute<{ id: number; source_key: string }>(
		sql`select distinct c.id, c.source_key
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_club c on c.id = f.home_club_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and cs.country = 'Spain'`,
	);
	const keys = new Map(clubs.map((c) => [c.id, c.source_key]));
	const byKey = new Map(clubs.map((c) => [c.source_key, c.id]));
	const seniors = new Map<number, number>();
	for (const c of clubs) {
		const senior = seniorClubKeyOf(c.source_key);
		if (senior !== undefined) seniors.set(c.id, byKey.get(senior) ?? -1);
	}
	const leagueOf = new Map<number, number>();
	const placeOf = new Map<number, number>();
	const recordOf = new Map<number, RecordRow>();
	for (const [league, table] of records) {
		if (!isSpanish(league)) continue;
		table.forEach((r, i) => {
			leagueOf.set(r.clubId, league);
			placeOf.set(r.clubId, i + 1);
			recordOf.set(r.clubId, r);
		});
	}
	const best = (ids: number[]) =>
		[...ids].sort((a, b) =>
			byRecord(recordOf.get(a) as RecordRow, recordOf.get(b) as RecordRow),
		);
	const text = (id: number) => `${keys.get(id)} (${placeOf.get(id)})`;

	const semis = spanishTiesOf(
		rows.filter((r) => r.squad_source === "game_playoff"),
		1,
	);
	const finals = spanishTiesOf(
		rows.filter((r) => r.squad_source === "game_playoff"),
		3,
	);
	const playout = spanishTiesOf(
		rows.filter((r) => r.squad_source === "game_playout"),
		1,
	);
	const ties = [...semis, ...finals, ...playout];
	for (const t of ties) {
		const legs = rows.filter(
			(r) =>
				r.league_api_id === t.league &&
				r.squad_source === t.source &&
				((r.home === t.first && r.away === t.second) ||
					(r.home === t.second && r.away === t.first)),
		);
		console.log(
			`Spain ${t.source === "game_playout" ? "play-out" : (legs[0]?.round ?? 0) > 2 ? "final" : "semi-final"} ${t.league}: ${text(t.first)} - ${text(t.second)} ${legs.map((l) => `${l.hg}:${l.ag}${l.extra_time ? " aet" : ""}${l.hp === null ? "" : `, pens ${l.hp}:${l.ap}`}`).join(", ")} -> ${t.winner === null ? "?" : text(t.winner)}`,
		);
	}
	const faulty = ties.flatMap((t) =>
		t.faults.map((x) => `${text(t.first)} - ${text(t.second)}: ${x}`),
	);
	check(
		semis.length === 16 &&
			finals.length === 8 &&
			playout.length === 2 &&
			faulty.length === 0,
		`Spain's ties: ${semis.length}/16 semi-finals, ${finals.length}/8 finals, ${playout.length}/2 of the play-out, both legs, extra time and penalties by the rules${faulty.length > 0 ? `; ${faulty.join("; ")}` : ""}`,
	);
	const winners = new Set(ties.flatMap((t) => t.winner ?? []));
	const finalWinners = new Set(finals.flatMap((t) => t.winner ?? []));

	/** Tiers a club can still play in after the last round, and the tier it ends up in. */
	const range = new Map<number, { best: number; worst: number }>();
	const nextTier = new Map<number, number>();
	const moves: SpanishSeason["moves"] = new Map();
	const blocked = new Set<number>();
	const dragged = new Set<number>();
	const wrong: string[] = [];

	for (const {
		tier,
		leagues,
		up,
		playoff,
		bestNext,
		down,
		playout: outs,
	} of SPAIN_TIERS) {
		const all = leagues.flatMap((l) =>
			(records.get(l) ?? []).map((r) => r.clubId),
		);
		// A senior team not worked out yet plays beside its reserves (possible in the pool only).
		const seniorRange = (id: number) => {
			const senior = seniors.get(id);
			return senior === undefined
				? null
				: (range.get(senior) ?? { best: tier, worst: tier });
		};
		/** Its senior team surely / possibly plays above the tier it would go up to. */
		const surely = (id: number) => (seniorRange(id)?.worst ?? 0) < tier - 1;
		const possibly = (id: number) => (seniorRange(id)?.best ?? 0) < tier - 1;
		const direct: number[] = [];
		const players = new Map<number, number>();
		const nexts: { id: number; passed: number[] }[] = [];
		const lowest: { league: number; order: number[]; places: number }[] = [];
		const held = new Set<number>();
		for (const league of leagues) {
			const table = (records.get(league) ?? []).map((r) => r.clubId);
			const pulled =
				tier === 5
					? []
					: table.filter((id) => (seniorRange(id)?.best ?? 0) >= tier);
			for (const id of pulled) dragged.add(id);
			const queue = table.filter((id) => !pulled.includes(id));
			/** The first `n` clubs of the queue that fit; those before the last of them are held back. */
			const take = (n: number, fits: (id: number) => boolean) => {
				const taken: number[] = [];
				const passed: number[] = [];
				while (taken.length < n) {
					const id = queue.shift();
					if (id === undefined) throw new Error(`league ${league} ran out`);
					(fits(id) ? taken : passed).push(id);
				}
				return { taken, passed };
			};
			const first = take(up, surely);
			direct.push(...first.taken);
			const second = take(playoff, possibly);
			second.taken.forEach((id, i) => {
				players.set(id, up + 1 + i);
			});
			for (const id of [...first.passed, ...second.passed]) held.add(id);
			if (bestNext > 0) {
				const next = take(1, surely);
				nexts.push({ id: next.taken[0] as number, passed: next.passed });
			}
			lowest.push({
				league,
				order: table.filter(
					(id) =>
						!pulled.includes(id) &&
						!first.taken.includes(id) &&
						!players.has(id),
				),
				places: down - pulled.length,
			});
		}
		const chosen = best(nexts.map((n) => n.id)).slice(0, bestNext);
		direct.push(...chosen);
		const last = chosen.at(-1);
		for (const id of nexts.flatMap((n) => n.passed)) {
			if (last !== undefined && best([id, last])[0] === id) held.add(id);
		}
		// More dragged teams than places in a league: the best relegated clubs of the others stay.
		const extra = lowest.reduce((n, l) => n + Math.max(0, -l.places), 0);
		const falling = lowest.flatMap((l) =>
			l.places > 0 ? l.order.slice(-l.places) : [],
		);
		const spared = best(falling).slice(0, extra);
		const goingDown = new Set([
			...all.filter((id) => dragged.has(id)),
			...falling.filter((id) => !spared.includes(id)),
		]);
		const playoutClubs =
			outs === 0
				? []
				: best(
						lowest.flatMap((l) =>
							l.order.filter((id) => !goingDown.has(id)).slice(-1),
						),
					).slice(-outs);

		// The ties of the tier against the clubs that had to play them.
		const own = (list: SpanishTieRow[]) =>
			list.filter((t) => leagues.includes(t.league));
		const names = (ids: Iterable<number>) =>
			[...ids].sort((a, b) => a - b).join();
		const inTies = (list: SpanishTieRow[]) =>
			list.flatMap((t) => [t.first, t.second]);
		const place = (id: number) => players.get(id) ?? 0;
		/** Lower place first, at equal places the worse record. */
		const lowerFirst = (t: SpanishTieRow) =>
			place(t.first) !== place(t.second)
				? place(t.first) > place(t.second)
				: best([t.first, t.second])[1] === t.first;
		const ownSemis = own(semis);
		const ownFinals = own(finals);
		if (names(inTies(ownSemis)) !== names(players.keys())) {
			wrong.push(`tier ${tier}: other clubs in the semi-finals`);
		}
		if (names(inTies(own(playout))) !== names(playoutClubs)) {
			wrong.push(`tier ${tier}: other clubs in the play-out`);
		}
		if (own(playout).some((t) => t.seeded)) {
			wrong.push(`tier ${tier}: a play-out decided by the seeding`);
		}
		for (const t of [...ownSemis, ...ownFinals]) {
			const [a, b] = [place(t.first), place(t.second)];
			const label = `${text(t.first)} - ${text(t.second)}`;
			if (!lowerFirst(t)) wrong.push(`${label}: first leg at the better club`);
			if (t.seeded !== (tier !== 4 || a !== b)) {
				wrong.push(`${label}: wrong tie break`);
			}
		}
		// Segunda 3-6 and 4-5, the groups 2-5 and 3-4.
		for (const t of ownSemis) {
			if (place(t.first) + place(t.second) !== 2 * up + playoff + 1) {
				wrong.push(
					`${text(t.first)} - ${text(t.second)}: wrong pair of places`,
				);
			}
			const sameGroup = leagueOf.get(t.first) === leagueOf.get(t.second);
			if (tier > 2 && sameGroup) {
				wrong.push(
					`${text(t.first)} - ${text(t.second)}: a semi-final in one group`,
				);
			}
			// Tier 3: the path is held by the group of its second and fourth placed clubs.
			const even = [t.first, t.second].find((id) => place(id) % 2 === 0);
			if (tier === 3 && leagueOf.get(even ?? 0) !== t.league) {
				wrong.push(`${text(t.first)} - ${text(t.second)}: wrong path`);
			}
		}
		for (const league of tier === 1 || tier === 5 ? [] : leagues) {
			const through = ownSemis
				.filter((t) => t.league === league)
				.flatMap((t) => t.winner ?? []);
			const final = ownFinals.filter((t) => t.league === league);
			if (through.length !== 2 || final.length !== 1) {
				wrong.push(
					`league ${league}: ${through.length} semi-finals, ${final.length} finals`,
				);
			}
			if (tier < 4 && names(inTies(final)) !== names(through)) {
				wrong.push(
					`league ${league}: the final not between its semi-final winners`,
				);
			}
		}
		if (tier === 4) {
			const through = best(ownSemis.flatMap((t) => t.winner ?? [])).sort(
				(a, b) => place(a) - place(b),
			);
			const top = through.slice(0, 5);
			const low = through.slice(5);
			const group = (id: number) => leagueOf.get(id) as number;
			const clashes = (pairs: [number, number][]) =>
				pairs.filter(([a, b]) => group(a) === group(b)).length;
			const played = ownFinals.map((t): [number, number] => [
				t.second,
				t.first,
			]);
			const fewest = (i: number, left: number[]): number =>
				i === top.length
					? 0
					: Math.min(
							...left.map(
								(id) =>
									clashes([[top[i] as number, id]]) +
									fewest(
										i + 1,
										left.filter((x) => x !== id),
									),
							),
						);
			if (
				names(played.map(([a]) => a)) !== names(top) ||
				names(played.map(([, b]) => b)) !== names(low)
			) {
				wrong.push("tier 4: finals not between the better and the worse five");
			} else if (clashes(played) !== fewest(0, low)) {
				wrong.push(`tier 4: ${clashes(played)} finals within one group`);
			}
		}

		// Who goes up: a winner whose senior team ends too low passes the promotion on.
		const mayGoUp = (id: number) => {
			const senior = seniors.get(id);
			return senior === undefined || (nextTier.get(senior) ?? tier) < tier - 1;
		};
		for (const t of own(playout)) {
			goingDown.add(t.winner === t.first ? t.second : t.first);
		}
		const goingUp = new Map<number, "promoted" | "playoff">(
			direct.map((id) => [id, "promoted"]),
		);
		const waiting: number[] = [];
		for (const t of ownFinals) {
			const winner = t.winner as number;
			const loser = winner === t.first ? t.second : t.first;
			if (!mayGoUp(winner)) held.add(winner);
			const club = [winner, loser].find(mayGoUp);
			if (club === undefined) waiting.push(t.league);
			else goingUp.set(club, "playoff");
		}
		for (const league of waiting) {
			const free = best(
				all.filter(
					(id) => !goingUp.has(id) && !goingDown.has(id) && mayGoUp(id),
				),
			);
			const beaten = ownSemis
				.filter((t) => tier === 4 || t.league === league)
				.map((t) => (t.winner === t.first ? t.second : t.first));
			const club =
				free.find((id) => beaten.includes(id)) ??
				free.find((id) => !players.has(id));
			if (club !== undefined) goingUp.set(club, "playoff");
		}
		for (const id of held) if (!goingUp.has(id)) blocked.add(id);
		for (const id of all) {
			const kind =
				goingUp.get(id) ?? (goingDown.has(id) ? "relegated" : undefined);
			if (kind) moves.set(id, kind);
			nextTier.set(
				id,
				tier + (kind === undefined ? 0 : kind === "relegated" ? 1 : -1),
			);
			const surelyAway = direct.includes(id)
				? tier - 1
				: goingDown.has(id) && !playoutClubs.includes(id)
					? tier + 1
					: tier;
			range.set(id, {
				best: players.has(id) ? tier - 1 : surelyAway,
				worst: playoutClubs.includes(id) ? tier + 1 : surelyAway,
			});
		}
	}
	check(
		wrong.length === 0 && winners.size > 0,
		`Spain's play-offs: the right clubs, pairs, hosts and tie breaks${wrong.length > 0 ? `; wrong: ${wrong.join("; ")}` : ""}`,
	);
	const kinds = [...moves.values()];
	const downs = kinds.filter((k) => k === "relegated").length;
	console.log(
		`Spain's moves by the rules of the smoke: ${kinds.length - downs} up (${kinds.filter((k) => k === "playoff").length} by play-off), ${downs} down; held back: ${[...blocked].map(text).join(", ") || "-"}; sent down with their senior team: ${[...dragged].map(text).join(", ") || "-"}`,
	);
	// No session of a coach in Spain for a league step it does not have.
	const [late] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_training_session
			where game_id = ${gameId} and season_no = ${seasonNo}
				and (league_step > 45 or step > 60)
				and club_id = any(${`{${[...keys.keys()].join(",")}}`}::int[])`,
	);
	check(
		late?.n === 0,
		`no paid training in Spain after its last league step: ${late?.n ?? "?"} sessions`,
	);
	return {
		moves,
		finalWinners,
		blocked,
		dragged,
		seniors,
		keys,
		nextTier,
	};
}

/** Squared distance (m2) between two points on a flat map of Spain, the longitude scaled at 40 N. */
function squaredMetres(
	a: { lat: number; lon: number },
	b: { lat: number; lon: number },
): number {
	const degree = 111_195;
	const y = (a.lat - b.lat) * degree;
	const x = (a.lon - b.lon) * degree * Math.cos((40 * Math.PI) / 180);
	return Math.round(x * x + y * y);
}

/** Season 2 in Spain against checkSpanishSeason: tiers, reserve teams, regional groups, the summary. */
async function checkSpanishTransition(
	db: DbOrTx,
	check: Check,
	gameId: number,
	spain: SpanishSeason,
	summary: SeasonTransition,
) {
	const after = (await loadMembership(db, gameId, 2)).filter((m) =>
		isSpanish(m.leagueApiId),
	);
	const tierAfter = new Map(
		after.map((m) => [m.clubId, careerLeagueOf(m.leagueApiId).tier as number]),
	);
	const wrong = [...spain.nextTier].filter(
		([id, tier]) => tierAfter.get(id) !== tier,
	);
	check(
		wrong.length === 0 && after.length === spain.nextTier.size,
		`Spain's tiers of season 2 match its tables, play-offs and reserve rules: ${spain.moves.size} of ${after.length} clubs moved${wrong.length > 0 ? `; wrong: ${wrong.map(([id, tier]) => `${spain.keys.get(id)} in ${tierAfter.get(id)}, expected ${tier}`).join(", ")}` : ""}`,
	);
	const before = new Map(
		(await loadMembership(db, gameId, 1)).map((m) => [
			m.clubId,
			careerLeagueOf(m.leagueApiId).tier as number,
		]),
	);
	const exchange = SPAIN_EXCHANGE.map((_, i) => {
		const between = (from: number, to: number) =>
			after.filter(
				(m) => before.get(m.clubId) === from && tierAfter.get(m.clubId) === to,
			).length;
		return [between(i + 1, i + 2), between(i + 2, i + 1)];
	});
	check(
		exchange.every(([down, up], i) => {
			const n = SPAIN_EXCHANGE[i];
			return down === n && up === n;
		}),
		`Spain's clubs down/up between its tiers: ${exchange.map((x) => x.join("/")).join(", ")} (expected ${SPAIN_EXCHANGE.join(", ")} each way)`,
	);
	const beside = [...spain.seniors].filter(([id, senior]) => {
		const tier = tierAfter.get(id) ?? 0;
		return tier < 5 && (tierAfter.get(senior) ?? 9) >= tier;
	});
	check(
		beside.length === 0,
		`no reserve team on or above the tier of its senior team (tiers 1-4): ${beside.length} of ${spain.seniors.size}${beside.length > 0 ? ` (${beside.map(([id]) => spain.keys.get(id)).join(", ")})` : ""}`,
	);
	// The groups: no swap of two clubs brings them closer to the centres.
	const at = new Map(
		after.map((m) => {
			const point = spanishClubLocation(spain.keys.get(m.clubId) ?? "");
			if (!point) throw new Error(`no location of club ${m.clubId}`);
			return [m.clubId, point];
		}),
	);
	const to = (clubId: number, league: number) => {
		const centre = SPANISH_GROUP_CENTRES[league];
		const point = at.get(clubId);
		if (!centre || !point) throw new Error(`no centre of league ${league}`);
		return squaredMetres(point, centre);
	};
	let better = 0;
	let pairs = 0;
	for (const a of after) {
		for (const b of after) {
			const [la, lb] = [a.leagueApiId, b.leagueApiId];
			const tier = careerLeagueOf(la).tier;
			if (tier < 3 || la >= lb || careerLeagueOf(lb).tier !== tier) continue;
			pairs++;
			const now = to(a.clubId, la) + to(b.clubId, lb);
			if (to(a.clubId, lb) + to(b.clubId, la) < now) better++;
		}
	}
	check(
		pairs > 0 && better === 0,
		`Spain's regional groups: ${better} of ${pairs} swaps of two clubs would bring them closer`,
	);
	// The summary of the season: the moves by kind and the reserve teams.
	const kinds = summary.moves.filter((m) => isSpanish(m.from));
	const other = kinds.filter((m) => spain.moves.get(m.clubId) !== m.kind);
	const same = (list: { clubId: number }[], ids: Set<number>) =>
		list.length === ids.size && list.every((x) => ids.has(x.clubId));
	check(
		kinds.length === spain.moves.size &&
			other.length === 0 &&
			same(summary.blocked, spain.blocked) &&
			same(summary.dragged, spain.dragged),
		`season summary of Spain: ${kinds.length} moves, ${other.length} of another kind, ${summary.blocked.length} reserve teams held back (expected ${spain.blocked.size}), ${summary.dragged.length} sent down (expected ${spain.dragged.size})`,
	);
}

/** Creates the play-offs of a finished season once more (rolled back): nothing may be added. */
async function checkRepeatedPlayoffs(
	db: Db,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const count = async (tx: DbOrTx) => {
		const [r] = await tx.execute<{ competitions: number; fixtures: number }>(
			sql`select count(distinct gc.competition_season_id)::int as competitions,
					count(f.id)::int as fixtures
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'playoff'`,
		);
		return `${r?.competitions ?? "?"} competitions, ${r?.fixtures ?? "?"} matches`;
	};
	const before = await count(db);
	let again = "";
	try {
		await db.transaction(async (tx) => {
			for (const country of MARKET_COUNTRIES) {
				await createPlayoffSemis(tx, gameId, seasonNo, country);
				await createPlayoffFinals(tx, gameId, seasonNo, country);
			}
			again = await count(tx);
			throw new Rollback();
		});
	} catch (e) {
		if (!(e instanceof Rollback)) throw e;
	}
	check(
		again === before,
		`play-offs of season ${seasonNo} created again: ${again} (before ${before})`,
	);
}

/** The players of the clubs in Spain's leagues of a season. */
async function spanishPlayers(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Set<number>> {
	const leagues = await loadClubLeagues(db, gameId, seasonNo);
	const clubs = [...leagues].flatMap(([id, l]) =>
		l.country === "Spain" ? [id] : [],
	);
	const rows = await db.execute<{ player_id: number }>(
		sql`select player_id from dugout_game_player_attributes
			where game_id = ${gameId} and club_id = any(${`{${clubs.join(",")}}`}::int[])`,
	);
	return new Set(rows.map((r) => r.player_id));
}

/** Players with a yellow count, by the country of their club. */
async function cardsPerCountry(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Record<CareerCountry, number>> {
	const rows = await db.execute<{ club_id: number; n: number }>(
		sql`select a.club_id, count(*)::int as n
			from dugout_game_player_state s
			join dugout_game_player_attributes a
				on a.game_id = s.game_id and a.player_id = s.player_id
			where s.game_id = ${gameId} and s.yellow_count <> 0
			group by a.club_id`,
	);
	const leagues = await loadClubLeagues(db, gameId, seasonNo);
	const counts = Object.fromEntries(
		CAREER_COUNTRIES.map((c) => [c, 0]),
	) as Record<CareerCountry, number>;
	for (const r of rows) {
		const country = leagues.get(r.club_id)?.country;
		if (!country) throw new Error(`club ${r.club_id} in no league`);
		counts[country] += r.n;
	}
	return counts;
}

/**
 * After the position in which England ends its league and Spain plays its first play-off matches:
 * Spain's yellow cards are those of these matches only (England's reset does not touch them).
 */
async function checkSpanishCards(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const rows = await db.execute<{ player_id: number; n: number; y: number }>(
		sql`with booked as (
				select pm.player_id, count(*) filter (where pm.yellow and pm.red is distinct from 'second-yellow')::int as y
				from dugout_game_player_match pm
				join dugout_fixture f on f.id = pm.fixture_id
				join dugout_game_competition gc on gc.game_id = pm.game_id
					and gc.season_no = pm.season_no and gc.competition_season_id = f.competition_season_id
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where pm.game_id = ${gameId} and pm.season_no = ${seasonNo}
					and gc.stage = 'playoff' and cs.country = 'Spain'
				group by pm.player_id)
			select s.player_id, s.yellow_count as n, b.y
			from booked b
			join dugout_game_player_state s
				on s.game_id = ${gameId} and s.player_id = b.player_id`,
	);
	const booked = rows.filter((r) => r.y > 0).length;
	const wrong = rows.filter((r) => r.n !== r.y).length;
	const { Spain: counted } = await cardsPerCountry(db, gameId, seasonNo);
	check(
		booked > 0 && wrong === 0 && counted === booked,
		`yellow cards of Spain after its first play-off matches: ${counted} players with cards, ${booked} booked in them, ${wrong} with another count`,
	);
}

/** The cups of the countries with leagues in the game's current season, in the order of CALENDAR.cups; no super cups with --no-super-cups. */
async function loadCareerCups(db: DbOrTx, gameId: number): Promise<CupId[]> {
	const countries = await loadCareerCountries(db, gameId);
	return CALENDAR.cups.filter(
		(cup) =>
			countries.includes(CUP_DEFS[cup].country) &&
			(superCups || !SUPER_CUP_IDS.includes(cup)),
	);
}

/** League tier of every club of the season's leagues of `tiers` (default 1-4), only of `country` when given. */
async function loadCupTiers(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	tiers: readonly number[] = [1, 2, 3, 4],
	country?: CareerCountry,
): Promise<Map<number, number>> {
	const rows = await db.execute<{
		club_id: number;
		tier: number;
		league_api_id: number;
	}>(
		sql`select distinct x.club_id, gc.tier, cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			cross join lateral (values (f.home_club_id), (f.away_club_id)) as x(club_id)
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and gc.tier in (${sql.join(
					tiers.map((t) => sql`${t}`),
					sql`, `,
				)})`,
	);
	return new Map(
		rows
			.filter(
				(r) =>
					country === undefined ||
					careerLeagueOf(r.league_api_id).country === country,
			)
			.map((r) => [Number(r.club_id), Number(r.tier)]),
	);
}

/**
 * Cup `cup` of a season after its final: its round sizes halved per round (League Cup 28, 32,
 * 16, 8, 4, 2, 1), the winners of a round (goals, else the shootout) are exactly the clubs of the
 * next round that played it (every club of a round that keeps the halving played the round
 * before), a shootout only after a level match and every level match with one, extra time only in
 * the rounds whose kind allows it. Of a two-legged tie the first leg has no winner and no shootout and
 * the second one counts both legs. League Cup: every club of tiers 1-4 enters once (round 1, or
 * round 2 without having played round 1). Prints the share of the matches between tiers won by
 * the lower-tier club.
 */
async function checkCup(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	cup: CupId,
) {
	const def = CUP_DEFS[cup];
	const name = `${def.name} (${cup})`;
	const rows = await db.execute<{
		fixture_id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select f.id as fixture_id, f.round, f.home_club_id, f.away_club_id, r.home_goals,
				r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
				and cs.league_api_id = ${cup}
			order by f.round, f.id`,
	);
	type CupRow = (typeof rows)[number];
	const byRound = new Map<number, CupRow[]>();
	for (const r of rows) {
		const list = byRound.get(r.round) ?? [];
		list.push(r);
		byRound.set(r.round, list);
	}
	const counts = Array.from(
		{ length: def.rounds },
		(_, i) => byRound.get(i + 1)?.length ?? 0,
	);
	const expected = Array.from(
		{ length: def.rounds },
		(_, i) => def.roundSize(i + 1) / 2,
	);
	check(
		counts.join(",") === expected.join(","),
		`season ${seasonNo} ${name} fixtures per round: ${counts.join(", ")} (expected ${expected.join(", ")})`,
	);
	/** Whether round `round` of the cup may go to extra time. */
	const extraAllowed = (round: number) =>
		def.kind(round).extraTime !== false && def.kind(round).decides !== false;
	/** Goals of this match's clubs in the first leg of a second one. */
	const firstLegOf = (r: CupRow) => {
		if (def.legOf(r.round) !== 2) return undefined;
		const first = rows.find(
			(x) =>
				x.round === r.round - 1 &&
				x.home_club_id === r.away_club_id &&
				x.away_club_id === r.home_club_id,
		);
		return { home: first?.away_goals ?? 0, away: first?.home_goals ?? 0 };
	};
	const unplayed = rows.filter(
		(r) => r.home_goals === null || r.away_goals === null,
	).length;
	const badShootout = rows.filter((r) => {
		if (r.home_goals === null || r.away_goals === null) return false;
		const first = firstLegOf(r);
		const level =
			def.legOf(r.round) !== 1 &&
			r.home_goals + (first?.home ?? 0) === r.away_goals + (first?.away ?? 0);
		const pens = r.home_pens !== null && r.away_pens !== null;
		return level !== pens || (pens && r.home_pens === r.away_pens);
	}).length;
	const extraNotAllowed = rows.filter(
		(r) => r.extra_time === true && !extraAllowed(r.round),
	).length;
	const extra = rows.filter((r) => r.extra_time === true).length;
	check(
		unplayed === 0 && badShootout === 0 && extraNotAllowed === 0,
		`season ${seasonNo} ${name} results: ${unplayed} unplayed, ${badShootout} with a shootout not matching a level score, ${extraNotAllowed} with extra time in a round without it (aet: ${extra})`,
	);
	if (unplayed > 0) return;
	const winnerOf = (r: CupRow) =>
		cupWinner({
			home: r.home_club_id,
			away: r.away_club_id,
			homeGoals: r.home_goals ?? 0,
			awayGoals: r.away_goals ?? 0,
			firstLeg: firstLegOf(r),
			...(r.home_pens !== null && r.away_pens !== null
				? { penalties: { home: r.home_pens, away: r.away_pens } }
				: {}),
		});
	const clubsOf = (round: number) =>
		(byRound.get(round) ?? []).flatMap((r) => [r.home_club_id, r.away_club_id]);
	/** The clubs that go on after round `round`: all of a first leg, else the winners. */
	const winnersOf = (round: number) =>
		def.legOf(round) === 1
			? clubsOf(round)
			: (byRound.get(round) ?? []).map(winnerOf);
	const tiers = await loadCupTiers(
		db,
		gameId,
		seasonNo,
		def.tiers,
		def.country,
	);
	if (cup === LEAGUE_CUP_ID) {
		const r1 = new Set(clubsOf(1));
		const r2 = clubsOf(2);
		const winners1 = new Set(winnersOf(1));
		const entered = [...r1, ...r2.filter((c) => !winners1.has(c))];
		const all = [...tiers.keys()];
		const enteredOnce =
			entered.length === all.length &&
			new Set(entered).size === all.length &&
			all.every((c) => entered.includes(c)) &&
			r2.filter((c) => r1.has(c)).every((c) => winners1.has(c)) &&
			[...winners1].every((c) => r2.includes(c));
		const tierCounts = [1, 2, 3, 4].map(
			(t) => all.filter((c) => tiers.get(c) === t).length,
		);
		check(
			enteredOnce &&
				tierCounts.join(",") === Object.values(CUP_TIER_SIZES).join(","),
			`season ${seasonNo} ${name} entrants: ${entered.length} clubs entered (tiers ${tierCounts.join("/")}), each of tiers 1-4 in exactly one of rounds 1-2 (round 1: ${r1.size}, round 2 newcomers: ${r2.length - winners1.size})`,
		);
	}
	if (cup === FA_CUP_ID) {
		await checkFaCup(db, check, gameId, seasonNo, rows, tiers, winnerOf);
	}
	if (cup === COPA_DEL_REY_ID) {
		await checkCopa(db, check, gameId, seasonNo, rows, tiers);
	}
	const wrongAdvance: string[] = [];
	for (let round = 2; round <= def.rounds; round++) {
		const winners = new Set(winnersOf(round - 1));
		const next = clubsOf(round);
		const played = new Set(clubsOf(round - 1));
		// A round that keeps the halving has no newcomers: all its clubs played the round before.
		const halving = def.roundSize(round) * 2 === def.roundSize(round - 1);
		const fromPrevious = halving
			? [...next]
			: next.filter((c) => played.has(c));
		const ok =
			fromPrevious.length === winners.size &&
			fromPrevious.every((c) => winners.has(c));
		if (!ok) wrongAdvance.push(`round ${round}`);
	}
	const final = byRound.get(def.rounds)?.[0];
	check(
		wrongAdvance.length === 0 && final !== undefined,
		`season ${seasonNo} ${name} winners advance round by round${wrongAdvance.length > 0 ? ` (wrong: ${wrongAdvance.join(", ")})` : ""}; winner club ${final ? winnerOf(final) : "?"} (tier ${final ? tiers.get(winnerOf(final)) : "?"})`,
	);
	let between = 0;
	let lowerWins = 0;
	for (const r of rows) {
		if (def.legOf(r.round) === 1) continue;
		const home = tiers.get(r.home_club_id);
		const away = tiers.get(r.away_club_id);
		if (home === undefined || away === undefined || home === away) continue;
		between++;
		const winner = winnerOf(r);
		const lower = home > away ? r.home_club_id : r.away_club_id;
		if (winner === lower) lowerWins++;
	}
	console.log(
		`season ${seasonNo} ${name}: lower-tier club won ${lowerWins} of ${between} matches between tiers (${between === 0 ? "-" : ((100 * lowerWins) / between).toFixed(1)}%)`,
	);
}

/** FA Cup fixtures per round (Q, R1-R5, QF, SF, F), written out as the format says. */
const FA_CUP_FIXTURES = [16, 40, 20, 32, 16, 8, 4, 2, 1] as const;
/** FA Cup round (1-based) in which tiers 3-4 enter (R1) and tiers 1-2 (R3). */
const FA_LOWER_ENTRY = 2;
const FA_UPPER_ENTRY = 4;

/**
 * The FA Cup format of a season after its final (checkCup has the generic checks): fixtures per
 * round 16/40/20/32/16/8/4/2/1; no club twice in a round; every pool club (tier 5) exactly once in
 * the qualifying round or among the 16 byes entering in R1; tiers 3-4 enter in R1 and tiers 1-2 in
 * R3, each club exactly once and in no earlier round; every round plays extra time when level
 * after 90' (from the goal minutes) and a shootout only after a level extra time; the kind of the
 * rounds (SF and F neutral, extra time everywhere, yellows never counted; the neutral pitch is not
 * stored, so this checks the rules the step write plays them with).
 */
async function checkFaCup(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	rows: readonly {
		fixture_id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}[],
	tiers: ReadonlyMap<number, number>,
	winnerOf: (r: (typeof rows)[number]) => number,
) {
	const name = `${CUP_DEFS[FA_CUP_ID].name} (${FA_CUP_ID})`;
	const def = CUP_DEFS[FA_CUP_ID];
	const roundRows = (round: number) => rows.filter((r) => r.round === round);
	const clubsOf = (round: number) =>
		roundRows(round).flatMap((r) => [r.home_club_id, r.away_club_id]);
	const counts = FA_CUP_FIXTURES.map((_, i) => roundRows(i + 1).length);
	const twice = FA_CUP_FIXTURES.map((_, i) => i + 1).filter(
		(round) => new Set(clubsOf(round)).size !== clubsOf(round).length,
	);
	check(
		def.rounds === FA_CUP_FIXTURES.length &&
			counts.join(",") === FA_CUP_FIXTURES.join(",") &&
			twice.length === 0,
		`season ${seasonNo} ${name} format: fixtures per round ${counts.join("/")} (expected ${FA_CUP_FIXTURES.join("/")}), rounds with a club twice: ${twice.length === 0 ? "none" : twice.join(",")}`,
	);
	const ofTier = (...ts: number[]) =>
		[...tiers].filter(([, t]) => ts.includes(t)).map(([c]) => c);
	const pool = ofTier(5);
	const lower = ofTier(3, 4);
	const upper = ofTier(1, 2);
	const q = clubsOf(1);
	const qWinners = new Set(roundRows(1).map(winnerOf));
	const r1 = clubsOf(FA_LOWER_ENTRY);
	const byes = r1.filter((c) => tiers.get(c) === 5 && !qWinners.has(c));
	const poolEntries = [...q, ...byes];
	const poolOnce =
		pool.length === 48 &&
		q.length === 32 &&
		q.every((c) => tiers.get(c) === 5) &&
		byes.length === 16 &&
		poolEntries.length === pool.length &&
		new Set(poolEntries).size === pool.length &&
		pool.every((c) => poolEntries.includes(c)) &&
		r1.filter((c) => tiers.get(c) === 5).length === byes.length + qWinners.size;
	check(
		poolOnce,
		`season ${seasonNo} ${name} pool: ${pool.length} pool clubs, ${q.length} in Q (all pool: ${q.every((c) => tiers.get(c) === 5)}), ${byes.length} byes into R1, each pool club exactly once in Q or a bye`,
	);
	/** Rounds (1-based) in which `club` plays. */
	const roundsOf = (club: number) =>
		rows
			.filter((r) => r.home_club_id === club || r.away_club_id === club)
			.map((r) => r.round);
	const firstRound = (club: number) => Math.min(...roundsOf(club));
	const lowerBad = lower.filter(
		(c) =>
			firstRound(c) !== FA_LOWER_ENTRY ||
			clubsOf(FA_LOWER_ENTRY).filter((x) => x === c).length !== 1,
	);
	const upperBad = upper.filter(
		(c) =>
			firstRound(c) !== FA_UPPER_ENTRY ||
			clubsOf(FA_UPPER_ENTRY).filter((x) => x === c).length !== 1,
	);
	check(
		lower.length === 48 &&
			upper.length === 44 &&
			lowerBad.length === 0 &&
			upperBad.length === 0,
		`season ${seasonNo} ${name} entry rounds: ${lower.length} clubs of tiers 3-4 enter in R1 (${lowerBad.length} wrong), ${upper.length} of tiers 1-2 in R3 (${upperBad.length} wrong)`,
	);
	// Extra time exactly when level after 90'; a shootout only after a level extra time.
	const goals = await db.execute<{
		fixture_id: number;
		home90: number;
		away90: number;
		home: number;
		away: number;
	}>(
		sql`select g.fixture_id,
				count(*) filter (where g.side = 'home' and g.minute <= 90)::int as home90,
				count(*) filter (where g.side = 'away' and g.minute <= 90)::int as away90,
				count(*) filter (where g.side = 'home')::int as home,
				count(*) filter (where g.side = 'away')::int as away
			from dugout_game_goal g
			where g.game_id = ${gameId} and g.season_no = ${seasonNo}
				and g.fixture_id in (${sql.join(
					rows.map((r) => sql`${r.fixture_id}`),
					sql`, `,
				)})
			group by g.fixture_id`,
	);
	const goalsOf = new Map(goals.map((g) => [g.fixture_id, g]));
	let goalMismatch = 0;
	let extraWrong = 0;
	let shootoutWrong = 0;
	let extra = 0;
	let shootouts = 0;
	for (const r of rows) {
		const g = goalsOf.get(r.fixture_id) ?? {
			home90: 0,
			away90: 0,
			home: 0,
			away: 0,
		};
		if (g.home !== r.home_goals || g.away !== r.away_goals) goalMismatch++;
		const level90 = g.home90 === g.away90;
		if ((r.extra_time === true) !== level90) extraWrong++;
		if (r.extra_time) extra++;
		const pens = r.home_pens !== null && r.away_pens !== null;
		if (pens) shootouts++;
		if (pens && !(r.extra_time === true && r.home_goals === r.away_goals)) {
			shootoutWrong++;
		}
	}
	check(
		goalMismatch === 0 && extraWrong === 0 && shootoutWrong === 0,
		`season ${seasonNo} ${name} extra time and shootouts: ${extra} aet, ${shootouts} shootouts; ${extraWrong} with extra time not matching a level 90', ${shootoutWrong} shootouts without a level extra time, ${goalMismatch} with goals != score`,
	);
	const kinds = FA_CUP_FIXTURES.map((_, i) => def.kind(i + 1));
	const neutral = kinds.flatMap((k, i) => (k.neutral ? [i + 1] : []));
	check(
		neutral.join(",") === `${def.rounds - 1},${def.rounds}` &&
			kinds.every((k) => k.extraTime !== false && k.countYellows === false),
		`season ${seasonNo} ${name} match kinds: neutral in rounds ${neutral.join(",")} (SF, F), extra time and uncounted yellows in every round`,
	);
}

/** Copa del Rey fixtures per round (preliminary, R1-R3, R16, QF, SF legs, F), as the format says. */
const COPA_FIXTURES = [10, 56, 28, 16, 8, 4, 2, 2, 1] as const;
const COPA_RULES = {
	clubs: 126,
	/** Round (1-based) in which the four best clubs of La Liga of the season before enter. */
	topFour: 4,
	/** Rounds 1..6: the club of the lower league at home. */
	lowerAtHome: 6,
	firstLeg: 7,
	secondLeg: 8,
	/** The trophy in stakes of the winner's tier (owner's decision). */
	stakes: 7,
} as const;

/**
 * The Copa del Rey format of a season after its final, by the rules written here (checkCup has the
 * generic checks): fixtures per round; 126 clubs, all of tier 1 and every first team of tier 2, no
 * reserve team and no pool club, a club of tier 4 only when every first team of tier 3 plays; 20 clubs
 * open the cup, the other 102 enter in round 2 and exactly four, of tier 1, in round 4 (in season 1
 * the top four of the real table of the season before); the club of the lower league at home up to the
 * quarter-final; the second leg has the pairs of the first one the other way round and its winner on
 * aggregate plays the final; extra time exactly when level (on aggregate) after 90', none in the first
 * leg.
 */
async function checkCopa(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	rows: readonly {
		fixture_id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}[],
	tiers: ReadonlyMap<number, number>,
) {
	const name = `season ${seasonNo} Copa del Rey (${COPA_DEL_REY_ID})`;
	const roundRows = (round: number) => rows.filter((r) => r.round === round);
	const clubsOf = (round: number) =>
		roundRows(round).flatMap((r) => [r.home_club_id, r.away_club_id]);
	const counts = COPA_FIXTURES.map((_, i) => roundRows(i + 1).length);
	const twice = COPA_FIXTURES.map((_, i) => i + 1).filter(
		(round) => new Set(clubsOf(round)).size !== clubsOf(round).length,
	);
	check(
		counts.join() === COPA_FIXTURES.join() && twice.length === 0,
		`${name} format: fixtures per round ${counts.join("/")} (expected ${COPA_FIXTURES.join("/")}), rounds with a club twice: ${twice.join(",") || "none"}`,
	);
	const keys = await db.execute<{ id: number; source_key: string | null }>(
		sql`select id, source_key from dugout_club
			where id in (${sql.join(
				[...tiers.keys()].map((c) => sql`${c}`),
				sql`, `,
			)})`,
	);
	const reserves = new Set(
		keys
			.filter((k) => seniorClubKeyOf(k.source_key ?? "") !== undefined)
			.map((k) => k.id),
	);
	const entered = new Set(
		rows.flatMap((r) => [r.home_club_id, r.away_club_id]),
	);
	const firstTeams = (tier: number) =>
		[...tiers].flatMap(([c, t]) => (t === tier && !reserves.has(c) ? [c] : []));
	const out = (tier: number) =>
		firstTeams(tier).filter((c) => !entered.has(c)).length;
	const strangers = [...entered].filter(
		(c) => reserves.has(c) || !tiers.has(c),
	).length;
	const tier4 = [...entered].filter((c) => tiers.get(c) === 4).length;
	check(
		entered.size === COPA_RULES.clubs &&
			strangers === 0 &&
			reserves.size > 0 &&
			out(1) === 0 &&
			out(2) === 0 &&
			(tier4 === 0 || out(3) === 0),
		`${name} entrants: ${entered.size} clubs (expected ${COPA_RULES.clubs}), ${strangers} reserve teams (of ${reserves.size} in the leagues) or pool clubs; first teams left out per tier ${[1, 2, 3, 4].map(out).join("/")}`,
	);
	const firstRound = (club: number) =>
		Math.min(
			...rows
				.filter((r) => r.home_club_id === club || r.away_club_id === club)
				.map((r) => r.round),
		);
	const entering = COPA_FIXTURES.map(
		(_, i) => [...entered].filter((c) => firstRound(c) === i + 1).length,
	);
	const late = [...entered]
		.filter((c) => firstRound(c) === COPA_RULES.topFour)
		.sort((a, b) => a - b);
	const top =
		seasonNo === 1
			? await db.execute<{ club_id: number }>(
					sql`select x.club_id from dugout_game_competition gc
						join dugout_competition_season cs on cs.id = gc.competition_season_id
							and cs.league_api_id = 140
						join dugout_fixture f on f.competition_season_id = cs.id
						cross join lateral (values
							(f.home_club_id, f.home_goals, f.away_goals),
							(f.away_club_id, f.away_goals, f.home_goals)) as x(club_id, own, other)
						where gc.game_id = ${gameId} and gc.season_no = 1
						group by x.club_id
						order by sum(case when own > other then 3 when own = other then 1 else 0 end) desc,
							sum(own - other) desc, sum(own) desc
						limit 4`,
				)
			: null;
	const topIds = top?.map((r) => r.club_id).sort((a, b) => a - b);
	check(
		entering.join() === "20,102,0,4,0,0,0,0,0" &&
			late.every((c) => tiers.get(c) === 1) &&
			(topIds === undefined || topIds.join() === late.join()),
		`${name} entry rounds: ${entering.join("/")} clubs enter (expected 20/102/0/4), in round ${COPA_RULES.topFour} clubs ${late.join(",")}${topIds ? ` (top four of the season before: ${topIds.join(",")})` : ""}`,
	);
	const wrongHost = rows.filter(
		(r) =>
			r.round <= COPA_RULES.lowerAtHome &&
			(tiers.get(r.home_club_id) ?? 0) < (tiers.get(r.away_club_id) ?? 0),
	).length;
	const legs = roundRows(COPA_RULES.firstLeg);
	const second = roundRows(COPA_RULES.secondLeg);
	const firstOf = (r: (typeof rows)[number]) =>
		legs.find(
			(x) =>
				x.home_club_id === r.away_club_id && x.away_club_id === r.home_club_id,
		);
	const through = second.map((r) => {
		const first = firstOf(r);
		const home = (r.home_goals ?? 0) + (first?.away_goals ?? 0);
		const away = (r.away_goals ?? 0) + (first?.home_goals ?? 0);
		const lead = home - away || (r.home_pens ?? 0) - (r.away_pens ?? 0);
		return lead > 0 ? r.home_club_id : r.away_club_id;
	});
	const finalists = clubsOf(COPA_FIXTURES.length);
	check(
		wrongHost === 0 &&
			second.every((r) => firstOf(r) !== undefined) &&
			through.length === 2 &&
			finalists.every((c) => through.includes(c)),
		`${name} pairs: ${wrongHost} hosts from the higher league, ${second.filter(firstOf).length} of ${second.length} second legs reversed, finalists ${finalists.join(",")} = winners on aggregate ${through.join(",")}`,
	);
	const goals = await db.execute<{
		fixture_id: number;
		home90: number;
		away90: number;
	}>(
		sql`select g.fixture_id,
				count(*) filter (where g.side = 'home' and g.minute <= 90)::int as home90,
				count(*) filter (where g.side = 'away' and g.minute <= 90)::int as away90
			from dugout_game_goal g
			where g.game_id = ${gameId} and g.season_no = ${seasonNo}
				and g.fixture_id in (${sql.join(
					rows.map((r) => sql`${r.fixture_id}`),
					sql`, `,
				)})
			group by g.fixture_id`,
	);
	const goalsOf = new Map(goals.map((g) => [g.fixture_id, g]));
	const extraWrong = rows.filter((r) => {
		const g = goalsOf.get(r.fixture_id);
		const first = r.round === COPA_RULES.secondLeg ? firstOf(r) : undefined;
		const lead =
			(g?.home90 ?? 0) +
			(first?.away_goals ?? 0) -
			(g?.away90 ?? 0) -
			(first?.home_goals ?? 0);
		const expected = r.round !== COPA_RULES.firstLeg && lead === 0;
		return (r.extra_time === true) !== expected;
	}).length;
	const legPens = legs.filter((r) => r.home_pens !== null).length;
	check(
		extraWrong === 0 && legPens === 0,
		`${name} extra time: ${rows.filter((r) => r.extra_time).length} aet, ${rows.filter((r) => r.home_pens !== null).length} shootouts; ${extraWrong} not matching a level score after 90', ${legPens} shootouts in a first leg`,
	);
}

/**
 * The clubs of the Copa del Rey of season `seasonNo` by the tables of the season before, in the order
 * written here: today's tier, then tier, place, points, goal difference and goals of the season before,
 * then the club id; the first teams only. The last 20 of the first 126 play round 1, the first four
 * enter in round 4. Called with the game at `position`: round 1 must be there from its draw position on,
 * round 4 after round 3 is played.
 */
async function checkCopaOrder(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	position: number,
) {
	const tiers = await loadCupTiers(db, gameId, seasonNo, [1, 2, 3, 4], ABROAD);
	const keys = await db.execute<{ id: number; source_key: string | null }>(
		sql`select id, source_key from dugout_club
			where id in (${sql.join(
				[...tiers.keys()].map((c) => sql`${c}`),
				sql`, `,
			)})`,
	);
	const before = new Map(
		[...(await loadRecords(db, gameId, seasonNo - 1))].flatMap(
			([league, table]) =>
				table.map(
					(r, i) =>
						[
							r.clubId,
							[
								careerLeagueOf(league).tier,
								i + 1,
								-r.points,
								-r.diff,
								-r.scored,
								r.clubId,
							],
						] as const,
				),
		),
	);
	const order = keys
		.filter((k) => seniorClubKeyOf(k.source_key ?? "") === undefined)
		.map(({ id }) => ({
			id,
			key: [tiers.get(id) ?? 0, ...(before.get(id) ?? [])],
		}))
		.sort((a, b) => {
			const i = a.key.findIndex((x, n) => x !== b.key[n]);
			return i < 0 ? 0 : (a.key[i] ?? 0) - (b.key[i] ?? 0);
		})
		.slice(0, COPA_RULES.clubs)
		.map((c) => c.id);
	const rows = await loadCupMatches(db, gameId, seasonNo, COPA_DEL_REY_ID);
	const clubsOf = (round: number) =>
		rows
			.filter((r) => r.round === round)
			.flatMap((r) => [r.homeClubId, r.awayClubId]);
	const list = (clubs: readonly number[]) =>
		[...clubs].sort((a, b) => a - b).join(",");
	const compare = (round: number, entering: number[], expected: number[]) => {
		const drawn =
			round === 1
				? position >= CALENDAR.cupDrawPosition(COPA_DEL_REY_ID, 1)
				: position > CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, round - 1);
		if (!drawn) {
			console.log(
				`skipped the entrants of Copa del Rey round ${round} of season ${seasonNo}: not drawn before position ${position}`,
			);
			return;
		}
		check(
			before.size > 0 && list(entering) === list(expected),
			`season ${seasonNo} Copa del Rey round ${round} by the tables of season ${seasonNo - 1}: ${entering.length} clubs enter, ${entering.filter((c) => !expected.includes(c)).length} others than the ${expected.length} expected (${list(expected.slice(0, 4))}${expected.length > 4 ? ",..." : ""})`,
		);
	};
	compare(1, clubsOf(1), order.slice(-20));
	const earlier = new Set([1, 2, 3].flatMap(clubsOf));
	compare(
		COPA_RULES.topFour,
		clubsOf(COPA_RULES.topFour).filter((c) => !earlier.has(c)),
		order.slice(0, 4),
	);
}

/**
 * The super cups as their rules say, written here apart from the game: the league and the cup whose
 * champion, runner-up and finalists of the season before play, the matches per round with the position they are
 * played at and the one their pair is known from, the real pairs of 2024/25 played in season 1
 * (club source keys, the order of the pairs is that of the final) and the stakes of the trophy.
 */
const SUPER_CUP_RULES = [
	{
		id: COMMUNITY_SHIELD_ID,
		name: "Community Shield",
		country: "England",
		league: 39,
		cup: FA_CUP_ID,
		rounds: [{ matches: 1, position: 0, knownAt: 0 }],
		/** Level after 90 minutes: penalties at once. */
		extraTime: false,
		firstPairs: [["of:manchester-city-fc", "of:manchester-united-fc"]],
		stakes: 1,
	},
	{
		id: SUPERCOPA_ID,
		name: "Supercopa de España",
		country: "Spain",
		league: 140,
		cup: COPA_DEL_REY_ID,
		rounds: [
			{ matches: 2, position: 20, knownAt: 19 },
			{ matches: 1, position: 27, knownAt: 21 },
		],
		extraTime: true,
		firstPairs: [
			["of:real-madrid-cf", "of:rcd-mallorca"],
			["of:athletic-club", "of:fc-barcelona"],
		],
		stakes: 2,
	},
] as const;
const SUPER_CUP_IDS: readonly CupId[] = SUPER_CUP_RULES.map((r) => r.id);
/** The ids as an SQL list. */
const superCupIds = sql.join(
	SUPER_CUP_IDS.map((id) => sql`${id}::int`),
	sql`, `,
);

/**
 * The first pairs of a super cup by the season before: `table` = its league, champion first, `final` =
 * the winner and the loser of its cup. The Shield: champion against the cup winner, who gives way to
 * the runner-up when he is the champion. The Supercopa: champion against the losing finalist, runner-up
 * against the cup winner; a finalist among the first two leaves a place, filled (the winner's place
 * first) by the next club of the table that has none.
 */
function superCupPairsByRules(
	cup: CupId,
	table: readonly number[],
	final: readonly [winner: number, loser: number],
): string[] {
	const [first, second] = table;
	if (cup === COMMUNITY_SHIELD_ID) {
		return [`${first}-${final[0] === first ? second : final[0]}`];
	}
	const top = [first, second];
	const outsiders = final.filter((c) => !top.includes(c));
	const reserves = table.filter(
		(c) => !top.includes(c) && !outsiders.includes(c),
	);
	const winnerPlace = top.includes(final[0]) ? reserves.shift() : final[0];
	const loserPlace = top.includes(final[1]) ? reserves.shift() : final[1];
	return [`${first}-${loserPlace}`, `${second}-${winnerPlace}`];
}

/**
 * The super cups of season `seasonNo` with the game at `position`, by SUPER_CUP_RULES: only those of the career's
 * countries; the matches stored from the position their pair is known at and played at their own; the
 * pairs of the first round (season 1: the real ones, later by the final table and the cup final of the
 * season before) and of the final (the winners in the order of the pairs); extra time and penalties; the
 * neutral pitch and the uncounted yellow cards are not stored, so for them the rules the step write
 * plays with; the Shield kicks off before the leagues; no cupDraw message. With --no-super-cups: none.
 */
async function checkSuperCups(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	position: number,
) {
	const rows = await db.execute<{
		cup: number;
		fixture_id: number | null;
		round: number;
		home: number;
		away: number;
		kickoff: string;
		home_goals: number | null;
		away_goals: number;
		extra_time: boolean;
		home_pens: number | null;
		away_pens: number | null;
		home90: number;
		away90: number;
		step: number | null;
	}>(
		sql`select cs.league_api_id as cup, f.id as fixture_id, f.round, f.home_club_id as home,
				f.away_club_id as away, f.kickoff_at::text as kickoff, r.home_goals, r.away_goals,
				r.extra_time, r.home_pens, r.away_pens,
				(select count(*) from dugout_game_goal g where g.game_id = gc.game_id
					and g.season_no = gc.season_no and g.fixture_id = f.id and g.side = 'home'
					and g.minute <= 90)::int as home90,
				(select count(*) from dugout_game_goal g where g.game_id = gc.game_id
					and g.season_no = gc.season_no and g.fixture_id = f.id and g.side = 'away'
					and g.minute <= 90)::int as away90,
				(select min(m.step) from dugout_game_coach_match m where m.game_id = gc.game_id
					and m.season_no = gc.season_no and m.fixture_id = f.id)::int as step
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			left join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			left join dugout_game_result r on r.game_id = gc.game_id and r.season_no = gc.season_no
				and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
				and cs.league_api_id in (${superCupIds})
			order by f.round, f.id`,
	);
	if (!superCups) {
		check(
			rows.length === 0,
			`season ${seasonNo} --no-super-cups: ${rows.length} rows of super cups`,
		);
		return;
	}
	const [draws] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_message
			where game_id = ${gameId} and season_no = ${seasonNo} and kind = 'cupDraw'
				and (params->>'cup')::int in (${superCupIds})`,
	);
	check(
		draws?.n === 0,
		`season ${seasonNo} super cups: ${draws?.n ?? "?"} cupDraw messages`,
	);
	type Row = (typeof rows)[number];
	const winnerOf = (m: Row) =>
		(m.home_goals ?? 0) - m.away_goals ||
		(m.home_pens ?? 0) - (m.away_pens ?? 0);
	const countries = await loadCareerCountries(db, gameId);
	const before =
		seasonNo > 1 ? await loadRecords(db, gameId, seasonNo - 1) : null;
	for (const R of SUPER_CUP_RULES) {
		const name = `season ${seasonNo} ${R.name} (${R.id})`;
		const mine = rows.filter((r) => r.cup === R.id);
		if (!countries.includes(R.country)) {
			check(
				mine.length === 0,
				`${name}: none in a career without ${R.country}`,
			);
			continue;
		}
		const roundRows = (i: number) => mine.filter((m) => m.round === i + 1);
		const wrongRounds = R.rounds.filter((round, i) => {
			const stored = roundRows(i);
			const played = stored.filter((m) => m.home_goals !== null);
			return (
				stored.length !== (position >= round.knownAt ? round.matches : 0) ||
				played.length !== (position > round.position ? round.matches : 0) ||
				played.some((m) => m.step !== round.position)
			);
		}).length;
		const [league] = await db.execute<{ first: string }>(
			sql`select min(f.kickoff_at)::text as first from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
					and cs.league_api_id = ${R.league}`,
		);
		const early =
			(mine[0]?.kickoff ?? "") !== "" &&
			(mine[0]?.kickoff ?? "") < (league?.first ?? "");
		check(
			mine.length <= R.rounds.reduce((n, x) => n + x.matches, 0) &&
				wrongRounds === 0 &&
				(mine.length === 0 || early === (R.rounds[0].position === 0)),
			`${name}: ${mine.length} matches stored, ${mine.filter((m) => m.home_goals !== null).length} played at positions ${[...new Set(mine.flatMap((m) => (m.step === null ? [] : [m.step])))].join(",") || "-"} with the game at ${position}, ${wrongRounds} rounds other than the rules; first kickoff ${mine[0]?.kickoff.slice(0, 10) ?? "-"}, the league from ${league?.first.slice(0, 10) ?? "?"}`,
		);
		let expected: string[];
		let from: string;
		if (before === null) {
			const clubs = await db.execute<{ id: number; source_key: string }>(
				sql`select id, source_key from dugout_club where source_key in (${sql.join(
					R.firstPairs.flat().map((k) => sql`${k}`),
					sql`, `,
				)})`,
			);
			const idOf = new Map(clubs.map((c) => [c.source_key, c.id]));
			expected = R.firstPairs.map((p) => p.map((k) => idOf.get(k)).join("-"));
			from = "the real pairs of 2024/25";
		} else {
			const table = (before.get(R.league) ?? []).map((r) => r.clubId);
			const [final] = await db.execute<{ winner: number; loser: number }>(
				sql`select case when x.d > 0 then x.home else x.away end as winner,
						case when x.d > 0 then x.away else x.home end as loser
					from (select f.home_club_id as home, f.away_club_id as away,
							coalesce(nullif(r.home_goals - r.away_goals, 0), r.home_pens - r.away_pens) as d
						from dugout_game_competition gc
						join dugout_competition_season cs on cs.id = gc.competition_season_id
						join dugout_fixture f on f.competition_season_id = gc.competition_season_id
						join dugout_game_result r on r.game_id = gc.game_id
							and r.season_no = gc.season_no and r.fixture_id = f.id
						where gc.game_id = ${gameId} and gc.season_no = ${seasonNo - 1}
							and gc.stage = 'cup' and cs.league_api_id = ${R.cup}
						order by f.round desc limit 1) x`,
			);
			if (!final) throw new Error(`no final of cup ${R.cup}`);
			expected = superCupPairsByRules(R.id, table, [final.winner, final.loser]);
			from = `table ${table.slice(0, 5).join(",")}, cup final won by ${final.winner} against ${final.loser}`;
		}
		const pairOf = (m: Row) => `${m.home}-${m.away}`;
		if (position >= R.rounds[0].knownAt) {
			const got = roundRows(0).map(pairOf);
			check(
				got.join() === expected.join(),
				`${name} pairs: ${got.join(", ")} (expected ${expected.join(", ")}; ${from})`,
			);
		} else {
			console.log(`skipped the pairs of ${name}: not known at ${position}`);
		}
		const final = roundRows(1)[0];
		if (final) {
			const through = roundRows(0)
				.map((m) => (winnerOf(m) > 0 ? m.home : m.away))
				.join("-");
			check(
				pairOf(final) === through,
				`${name} final: ${pairOf(final)} (winners in the order of the pairs ${through})`,
			);
		}
		const played = mine.filter((m) => m.home_goals !== null);
		const wrong = played.filter(
			(m) =>
				m.extra_time !== (R.extraTime && m.home90 === m.away90) ||
				(m.home_pens !== null) !== (m.home_goals === m.away_goals) ||
				winnerOf(m) === 0,
		).length;
		const kinds = R.rounds.map((_, i) => CUP_DEFS[R.id].kind(i + 1));
		check(
			wrong === 0 &&
				kinds.every((k) => k.neutral === true && k.countYellows === false),
			`${name} results: ${played.map((m) => `${m.home_goals}:${m.away_goals}${m.extra_time ? " aet" : ""}${m.home_pens === null ? "" : ` pens ${m.home_pens}:${m.away_pens}`}`).join(", ") || "-"}; ${wrong} with extra time or a shootout other than the rules; every round neutral without counted yellows`,
		);
	}
}

/**
 * The coaches with a cup upset for a coach window, counted from the stored matches: who led the loser of
 * a cup tie against a club of a lower league, in the window's part of the ledger season (up to the
 * winter window or after it), and held that club when the window ran at `at`. A Copa del Rey semi-final
 * counts once, at its second leg, by the goals of both legs and then the shootout. Read before the user
 * decides on his offers. A super cup never counts.
 */
async function cupUpsetCoaches(
	db: DbOrTx,
	gameId: number,
	window: CoachWindow,
	at: { seasonNo: number; position: number },
): Promise<number[]> {
	const season = window === "winter" ? at.seasonNo : at.seasonNo - 1;
	const winterEnd = CALENDAR.positionOfLeagueStep(
		WINTER_WINDOW_AFTER_LEAGUE_STEP,
	);
	const rows = await db.execute<{ coach_id: number }>(
		sql`with tier as (
				select distinct f.home_club_id as club_id, gc.tier
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${season} and gc.stage = 'league'
			), tie as (
				select f.id, f.home_club_id, f.away_club_id,
					r.home_goals + coalesce(first.away_goals, 0) as home,
					r.away_goals + coalesce(first.home_goals, 0) as away,
					coalesce(r.home_pens, 0) - coalesce(r.away_pens, 0) as pens
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				join dugout_game_result r on r.game_id = gc.game_id and r.season_no = gc.season_no
					and r.fixture_id = f.id
				left join lateral (
					select r1.home_goals, r1.away_goals
					from dugout_fixture f1
					join dugout_game_result r1 on r1.game_id = gc.game_id
						and r1.season_no = gc.season_no and r1.fixture_id = f1.id
					where cs.league_api_id = ${COPA_DEL_REY_ID} and f.round = ${COPA_RULES.secondLeg}
						and f1.competition_season_id = f.competition_season_id
						and f1.round = ${COPA_RULES.firstLeg}
						and f1.home_club_id = f.away_club_id and f1.away_club_id = f.home_club_id
				) first on true
				where gc.game_id = ${gameId} and gc.season_no = ${season} and gc.stage = 'cup'
					and not (cs.league_api_id = ${COPA_DEL_REY_ID} and f.round = ${COPA_RULES.firstLeg})
					and cs.league_api_id not in (${superCupIds})
			), lost as (
				select id,
					case when home < away or (home = away and pens < 0) then home_club_id else away_club_id end as loser,
					case when home < away or (home = away and pens < 0) then away_club_id else home_club_id end as winner
				from tie
			)
			select distinct m.coach_id
			from lost
			join tier l on l.club_id = lost.loser
			join tier w on w.club_id = lost.winner and w.tier > l.tier
			join dugout_game_coach_match m on m.game_id = ${gameId} and m.season_no = ${season}
				and m.fixture_id = lost.id and m.club_id = lost.loser
				and ${window === "winter" ? sql`m.step <= ${winterEnd}` : sql`m.step > ${winterEnd}`}
			join dugout_game_coach_spell s on s.game_id = m.game_id and s.coach_id = m.coach_id
				and s.club_id = m.club_id
				and (s.from_season, s.from_position) < (${at.seasonNo}::int, ${at.position}::int)
				and (s.to_season is null
					or (s.to_season, s.to_position) >= (${at.seasonNo}::int, ${at.position}::int))`,
	);
	return rows.map((r) => r.coach_id);
}

/** The cup upsets the window of `at` saw against cupUpsetCoaches. */
async function checkCupUpsets(
	db: DbOrTx,
	check: Check,
	gameId: number,
	window: CoachWindow,
	at: { seasonNo: number; position: number },
	seen: number,
) {
	const coaches = await cupUpsetCoaches(db, gameId, window, at);
	check(
		seen === coaches.length,
		`season ${at.seasonNo} ${window} window: ${seen} coaches with a cup upset, ${coaches.length} counted from the matches`,
	);
}

/**
 * The summer window with both Copa del Rey semi-finals of season `seasonNo` played against clubs of the
 * pool (rolled back; a semi-final between two leagues is too rare to wait for): the first favourite loses
 * the first leg 0-1 and wins the tie 3-1, which is no upset, the other one loses it 0-2 and goes out
 * although he wins the second leg 1-0, which is one.
 */
async function checkSemiFinalUpsets(
	db: Db,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const legs = (
		await loadCupMatches(db, gameId, seasonNo, COPA_DEL_REY_ID)
	).filter(
		(r) => r.round === COPA_RULES.firstLeg || r.round === COPA_RULES.secondLeg,
	);
	const ties = legs
		.filter((r) => r.round === COPA_RULES.firstLeg)
		.map((first) => ({
			first,
			second: legs.find(
				(r) =>
					r.round === COPA_RULES.secondLeg && r.awayClubId === first.homeClubId,
			),
		}));
	const pool = await loadCupTiers(db, gameId, seasonNo, [5], ABROAD);
	/** Goals of the favourite and of his opponent per leg. */
	const courses = [
		{ first: [0, 1], second: [3, 0], upset: false },
		{ first: [0, 2], second: [1, 0], upset: true },
	] as const;
	let text = "no semi-finals";
	let right = false;
	const next = { seasonNo: seasonNo + 1, position: SEASON_START };
	try {
		await db.transaction(async (tx) => {
			const favourites: { coachId: number; upset: boolean }[] = [];
			for (const [i, course] of courses.entries()) {
				const tie = ties[i];
				const outsider = [...pool.keys()][i];
				if (!tie?.second || outsider === undefined) return;
				const club = tie.first.homeClubId;
				const [coach] = await tx.execute<{ id: number }>(
					sql`select id from dugout_game_coach
						where game_id = ${gameId} and club_id = ${club}`,
				);
				if (!coach) return;
				favourites.push({ coachId: coach.id, upset: course.upset });
				for (const { fixtureId, atHome, goals } of [
					{
						fixtureId: tie.first.fixtureId,
						atHome: true,
						goals: course.first,
					},
					{
						fixtureId: tie.second.fixtureId,
						atHome: false,
						goals: course.second,
					},
				]) {
					const [own, other] = goals;
					await tx.execute(
						sql`update dugout_fixture
							set home_club_id = ${atHome ? club : outsider}, away_club_id = ${atHome ? outsider : club}
							where id = ${fixtureId}`,
					);
					await tx.execute(
						sql`update dugout_game_result
							set home_goals = ${atHome ? own : other}, away_goals = ${atHome ? other : own},
								extra_time = false, home_pens = null, away_pens = null
							where game_id = ${gameId} and season_no = ${seasonNo} and fixture_id = ${fixtureId}`,
					);
					await tx.execute(
						sql`delete from dugout_game_coach_match
							where game_id = ${gameId} and season_no = ${seasonNo}
								and fixture_id = ${fixtureId} and club_id <> ${club}`,
					);
					await tx.execute(
						sql`update dugout_game_coach_match
							set coach_id = ${coach.id}, score = ${own > other ? 1 : 0}
							where game_id = ${gameId} and season_no = ${seasonNo} and fixture_id = ${fixtureId}`,
					);
				}
			}
			const { coachWindow } = await startSeasonInTx(
				tx,
				gameId,
				seasonNo,
				SUPER_CUP_HOOK,
			);
			const counted = await cupUpsetCoaches(tx, gameId, "summer", next);
			right =
				coachWindow.atRisk.cupUpset === counted.length &&
				favourites.every((f) => counted.includes(f.coachId) === f.upset);
			text = `${coachWindow.atRisk.cupUpset} coaches with a cup upset in the window, ${counted.length} counted from the matches`;
			throw new Rollback();
		});
	} catch (e) {
		if (!(e instanceof Rollback)) throw e;
	}
	check(
		right,
		`semi-finals of the Copa del Rey judged by both legs (forced against the pool, rolled back): ${text}`,
	);
}

/**
 * The drawn cup rounds the user has to have a message about (`season|cup|round`), with the club it is
 * about (-1 = he had none), written here apart from the game. A round is told when it is drawn (a
 * later round in the write of the round before, round 1 in the write that reaches its draw position)
 * and told again for every club he takes before he has been shown it; the last one counts. Nothing
 * for a second leg and a super cup (they are not drawn) and for a cup of another country than that of his club, without one of his last club.
 */
async function cupDrawReaders(
	db: DbOrTx,
	gameId: number,
	drawn: readonly { season_no: number; cup: number; round: number }[],
): Promise<Map<string, number>> {
	const spells = await db.execute<{
		club_id: number;
		from_season: number;
		from_position: number;
		to_season: number | null;
		to_position: number | null;
	}>(
		sql`select s.club_id, s.from_season, s.from_position, s.to_season, s.to_position
			from dugout_game_coach_spell s
			join dugout_game_coach h on h.id = s.coach_id and h.is_human
			where s.game_id = ${gameId}
			order by s.from_season, s.from_position`,
	);
	const upTo = (season: number, position: number, s: number, p: number) =>
		s < season || (s === season && p <= position);
	/** His last club at a position and whether he still held it. */
	const clubAt = (season: number, position: number) => {
		const spell = spells
			.filter((s) => upTo(season, position, s.from_season, s.from_position))
			.at(-1);
		if (!spell) throw new Error("no spell of the human");
		const { to_season: end, to_position: at } = spell;
		return {
			clubId: spell.club_id,
			held: end === null || at === null || !upTo(season, position, end, at),
		};
	};
	const rounds = new Map<string, number>();
	const leagues = new Map<number, Map<number, CareerLeague>>();
	for (const season of new Set(drawn.map((r) => r.season_no))) {
		leagues.set(season, await loadClubLeagues(db, gameId, season));
		const rows = await db.execute<{ club_id: number; rounds: number }>(
			sql`select f.home_club_id as club_id, max(l.rounds)::int as rounds
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				join lateral (select max(x.round) as rounds from dugout_fixture x
					where x.competition_season_id = gc.competition_season_id) l on true
				where gc.game_id = ${gameId} and gc.season_no = ${season} and gc.stage = 'league'
					and f.home_club_id in (select s.club_id from dugout_game_coach_spell s
						join dugout_game_coach h on h.id = s.coach_id and h.is_human
						where s.game_id = ${gameId})
				group by f.home_club_id`,
		);
		for (const r of rows) rounds.set(`${season}|${r.club_id}`, r.rounds);
	}
	const readers = new Map<string, number>();
	for (const r of drawn) {
		const cup = r.cup as CupId;
		const season = r.season_no;
		if (cup === COPA_DEL_REY_ID && r.round === COPA_RULES.secondLeg) continue;
		if (SUPER_CUP_IDS.includes(cup)) continue;
		const countryOf = (clubId: number) =>
			leagues.get(season)?.get(clubId)?.country;
		const drawAt = CALENDAR.cupDrawPosition(cup, r.round);
		const drawnAt =
			r.round > 1
				? CALENDAR.positionOfCupRound(cup, r.round - 1)
				: Math.max(1, drawAt - 1);
		let reader = clubAt(season, drawnAt);
		for (const s of spells) {
			const at = s.from_position;
			if (s.from_season !== season || at <= drawnAt) continue;
			// What the club he leaves has shown him: the draws up to its next league match.
			const old = clubAt(season, at - 1);
			const country = countryOf(old.clubId);
			const total = rounds.get(`${season}|${old.clubId}`);
			const shownUpTo =
				old.held &&
				country !== undefined &&
				total !== undefined &&
				CALENDAR.isLeaguePosition(at, country)
					? CALENDAR.nextOwnPosition(at, total, country)
					: at;
			if (drawAt > shownUpTo) reader = clubAt(season, at);
		}
		if (countryOf(reader.clubId) !== CUP_DEFS[cup].country) continue;
		readers.set(
			`${season}|${cup}|${r.round}`,
			reader.held ? reader.clubId : -1,
		);
	}
	return readers;
}

/**
 * The inbox of a game after the events of seasons 1..`finished` (`started`: season `finished + 1`
 * has started too): cupDraw exactly for the drawn rounds of the cups of the user's country
 * (cupDrawReaders; with his opponent of that round, userIn false when he has no fixture there), coachWindow exactly
 * for the (season, window) pairs with coach moves (counts as in the moves), one seasonEnd per
 * finished season when the user's season row is evaluated, transfers exactly for the windows with
 * ledger rows between AI coaches (count as in the ledger; the user's own trades send none), one worldMoves per started transition with the promotions
 * and relegations of the rules, one generations message per summer with the ledger rows of the club
 * the user held when the season before ended; every params passes parseParams, the key is the one of its kind and
 * params, keys are unique per season, nothing is read.
 */
async function checkInbox(
	db: DbOrTx,
	check: Check,
	gameId: number,
	label: string,
	finished: number,
	started: boolean,
) {
	const rows = await db.execute<{
		season_no: number;
		position: number;
		kind: string;
		key: string;
		params: unknown;
		read_at: Date | null;
	}>(
		sql`select season_no, position, kind, key, params, read_at from dugout_game_message
			where game_id = ${gameId} order by id`,
	);
	const parsed = rows.map((r) => ({
		...r,
		p: parseParams(r.kind, r.params),
	}));
	const bad = parsed.filter((r) => r.p === null);
	check(
		bad.length === 0,
		`${label} inbox: ${rows.length} messages, ${bad.length} with params that fail parseParams`,
	);
	const keyed = new Set(rows.map((r) => `${r.season_no}|${r.key}`));
	const wrongKey = parsed.filter(
		(r) =>
			r.p !== null &&
			messageKey({ kind: r.kind, params: r.p } as Parameters<
				typeof messageKey
			>[0]) !== r.key,
	);
	check(
		keyed.size === rows.length && wrongKey.length === 0,
		`${label} inbox: keys unique per season (${keyed.size}/${rows.length}), ${wrongKey.length} differ from messageKey`,
	);
	check(
		rows.every((r) => r.read_at === null),
		`${label} inbox: nothing read yet`,
	);
	// cupDraw: the rounds of every cup of every finished season, plus those of a started season.
	const cupRounds = await db.execute<{
		season_no: number;
		cup: number;
		round: number;
	}>(
		sql`select distinct gc.season_no, cs.league_api_id as cup, f.round
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.stage = 'cup'`,
	);
	const draws = parsed.filter((r) => r.kind === "cupDraw");
	const drawKey = (s: number, cup: number, round: number) =>
		`${s}|${cup}|${round}`;
	const readers = await cupDrawReaders(db, gameId, cupRounds);
	const haveDraws = new Set(
		draws.map((r) => {
			const p = r.p as { cup: number; round: number } | null;
			return drawKey(r.season_no, p?.cup ?? -1, p?.round ?? -1);
		}),
	);
	check(
		draws.length === readers.size &&
			[...readers.keys()].every((k) => haveDraws.has(k)),
		`${label} inbox: cupDraw messages ${draws.length} = drawn cup rounds of the user's country ${readers.size} of ${cupRounds.length} (season 1: ${draws.filter((r) => r.season_no === 1).length})`,
	);
	// Delivery: loadInbox shows exactly the messages at or before the game's position; a draw of a
	// cup round (stored at its round's position, a later round written right after the round
	// before) is delivered from its draw position against the reveal position (isDelivered).
	const [game] = await db.execute<{ season_no: number; current_round: number }>(
		sql`select season_no, current_round from dugout_game where id = ${gameId}`,
	);
	const reveal = await loadRevealPosition(db, gameId);
	const reached = (r: { kind: string; season_no: number; position: number }) =>
		game !== undefined &&
		reveal !== null &&
		isDelivered(r.kind as InboxKind, r.season_no, r.position, {
			seasonNo: game.season_no,
			currentRound: game.current_round,
			revealPosition: reveal.position,
		});
	const shown = await loadInbox(db, gameId);
	const unread = await countUnread(db, gameId);
	const due = rows.filter(reached).length;
	check(
		shown.length === due &&
			unread === due &&
			shown.every((m) =>
				reached({ kind: m.kind, season_no: m.seasonNo, position: m.position }),
			),
		`${label} inbox: shown ${shown.length} = unread ${unread} = messages reached by the game ${due} (${rows.length - due} wait for their position; reveal position ${reveal?.position ?? "?"}, game position ${game?.current_round ?? "?"})`,
	);
	const cupPositionOff = draws.filter((d) => {
		const p = d.p as { cup: CupId; round: number } | null;
		return !p || d.position !== CALENDAR.positionOfCupRound(p.cup, p.round);
	});
	check(
		cupPositionOff.length === 0,
		`${label} inbox: cupDraw position = calendar position of its cup round (${cupPositionOff.length} differ)`,
	);
	let opponentMismatch = 0;
	for (const d of draws) {
		const p = d.p as {
			cup: CupId;
			round: number;
			userIn: boolean;
			opponentClubId: number | null;
		} | null;
		if (!p) continue;
		const human = {
			club_id: readers.get(drawKey(d.season_no, p.cup, p.round)) ?? -1,
		};
		const [mine] = await db.execute<{ home: number; away: number }>(
			sql`select f.home_club_id as home, f.away_club_id as away
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${d.season_no}
					and gc.stage = 'cup' and cs.league_api_id = ${p.cup} and f.round = ${p.round}
					and (f.home_club_id = ${human.club_id} or f.away_club_id = ${human.club_id})`,
		);
		const opponent = mine
			? mine.home === human.club_id
				? mine.away
				: mine.home
			: null;
		if (p.userIn !== (mine !== undefined) || p.opponentClubId !== opponent) {
			opponentMismatch++;
		}
	}
	check(
		opponentMismatch === 0,
		`${label} inbox: cupDraw opponent matches the user's cup fixture of the round (${opponentMismatch} differ)`,
	);
	// coachWindow: exactly the (season, window) pairs with sackings at the window's run, its
	// sackings as in the moves (a coach displaced at the human's decision, reason `replaced`, comes
	// later), its hires at most the moves' (the decision's chain hires later).
	const windows = await db.execute<{
		season_no: number;
		window: string;
		sacked: number;
		hired: number;
	}>(
		sql`select season_no, "window" as window,
				count(*) filter (where kind = 'sacked' and reason is distinct from 'replaced')::int
					as sacked,
				count(*) filter (where kind = 'hired')::int as hired
			from dugout_game_coach_move where game_id = ${gameId}
			group by season_no, "window"
			having count(*) filter (where kind = 'sacked' and reason is distinct from 'replaced') > 0`,
	);
	const windowMessages = parsed.filter((r) => r.kind === "coachWindow");
	const windowsMatch =
		windowMessages.length === windows.length &&
		windows.every((w) =>
			windowMessages.some((m) => {
				const p = m.p as {
					window: string;
					sacked: number;
					hired: number;
				} | null;
				return (
					m.season_no === w.season_no &&
					p?.window === w.window &&
					p.sacked === w.sacked &&
					p.hired <= w.hired
				);
			}),
		);
	check(
		windowsMatch,
		`${label} inbox: coachWindow messages ${windowMessages.length} = windows with sackings ${windows.length} (${windows.map((w) => `s${w.season_no} ${w.window} -${w.sacked}/+${w.hired}`).join(", ") || "-"})`,
	);
	// coachOffers: one per (season, window) with offers of the human, its count = the offers.
	const offered = await db.execute<{
		season_no: number;
		window: string;
		n: number;
	}>(
		sql`select season_no, "window" as window, count(*)::int as n
			from dugout_game_coach_offer where game_id = ${gameId}
			group by season_no, "window"`,
	);
	const offerMessages = parsed.filter((r) => r.kind === "coachOffers");
	check(
		offerMessages.length === offered.length &&
			offered.every((o) =>
				offerMessages.some((m) => {
					const p = m.p as { window: string; count: number } | null;
					return (
						m.season_no === o.season_no &&
						p?.window === o.window &&
						p.count === o.n
					);
				}),
			),
		`${label} inbox: coachOffers messages ${offerMessages.length} = windows with offers ${offered.length} (${offered.map((o) => `s${o.season_no} ${o.window} ${o.n}`).join(", ") || "-"})`,
	);
	// transfers: one per (season, window) with moves of players, its count = the
	// ledger rows between AI coaches.
	const traded = await db.execute<{
		season_no: number;
		window: string;
		position: number;
		n: number;
	}>(
		sql`select season_no, "window" as window, min(position)::int as position, count(*)::int as n
			from dugout_game_transfer x
			where game_id = ${gameId} and not exists (
				select 1 from dugout_game_coach h
				where h.id in (x.buyer_coach_id, x.seller_coach_id) and h.is_human)
			group by season_no, "window"`,
	);
	const transferMessages = parsed.filter((r) => r.kind === "transfers");
	check(
		transferMessages.length === traded.length &&
			traded.every((t) =>
				transferMessages.some((m) => {
					const p = m.p as { window: string; count: number } | null;
					return (
						m.season_no === t.season_no &&
						m.position === t.position &&
						p?.window === t.window &&
						p.count === t.n
					);
				}),
			),
		`${label} inbox: transfers messages ${transferMessages.length} = windows with transfers of AI clubs ${traded.length} (${traded.map((t) => `s${t.season_no} ${t.window} ${t.n}`).join(", ") || "-"})`,
	);
	// seasonEnd: one per finished season with an evaluated row of the user.
	const [evaluated] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n
			from dugout_game_coach h
			join dugout_game_coach_season s on s.game_id = h.game_id and s.coach_id = h.id
			where h.game_id = ${gameId} and h.is_human and s.season_no <= ${finished}
				and s.left_position is null and s.outcome is not null`,
	);
	const ends = parsed.filter((r) => r.kind === "seasonEnd");
	check(
		ends.length === (evaluated?.n ?? 0) &&
			ends.every((r) => r.position === CALENDAR.SEASON_END_POSITION),
		`${label} inbox: seasonEnd messages ${ends.length} = evaluated seasons of the user ${evaluated?.n ?? "?"}`,
	);
	// worldMoves: one per started transition, the counts of the rules.
	const present = await loadLeagueIds(db, gameId);
	const rules = present
		.filter((l) => !isSpanish(l))
		.map((l) => CAREER_RULES[l]);
	const spanishMoves = present.some(isSpanish)
		? SPAIN_EXCHANGE.reduce((a, b) => a + b, 0)
		: 0;
	const promoted = rules.reduce(
		(n, r) => n + r.promoted + (r.playoff ? 1 : 0),
		spanishMoves,
	);
	const relegated = rules.reduce((n, r) => n + r.relegated, spanishMoves);
	const moves = parsed.filter((r) => r.kind === "worldMoves");
	const moveParams = moves[0]?.p as {
		promoted: number;
		relegated: number;
	} | null;
	check(
		moves.length === (started ? 1 : 0) &&
			(!started ||
				(moves[0]?.season_no === finished &&
					moves[0]?.position === CALENDAR.SEASON_END_POSITION &&
					moveParams?.promoted === promoted &&
					moveParams?.relegated === relegated)),
		`${label} inbox: worldMoves messages ${moves.length} (expected ${started ? 1 : 0}), promoted ${moveParams?.promoted ?? "-"}/${promoted}, relegated ${moveParams?.relegated ?? "-"}/${relegated}`,
	);
	// generations: one per summer, at the first position of the season it opens; the lists are the
	// ledger rows of the user's club before the coach window (none while unemployed), with names.
	const summers = await db.execute<{
		season_no: number;
		club_id: number | null;
		joined: number[] | null;
		retired: number[] | null;
		world_joined: number;
		world_retired: number;
	}>(
		sql`select g.season_no, h.club_id,
				array_agg(g.player_id order by g.player_id)
					filter (where g.kind = 'joined' and g.club_id = h.club_id) as joined,
				array_agg(g.player_id order by g.player_id)
					filter (where g.kind = 'retired' and g.club_id = h.club_id) as retired,
				count(*) filter (where g.kind = 'joined')::int as world_joined,
				count(*) filter (where g.kind = 'retired')::int as world_retired
			from dugout_game_generation g
			left join lateral (
				select s.club_id from dugout_game_coach_spell s
				join dugout_game_coach c on c.id = s.coach_id and c.is_human
				where s.game_id = g.game_id
					and (s.from_season, s.from_position) < (g.season_no, ${SEASON_START}::int)
					and (s.to_season is null or (s.to_season, s.to_position) >= (g.season_no, ${SEASON_START}::int))
			) h on true
			where g.game_id = ${gameId}
			group by g.season_no, h.club_id`,
	);
	const generations = shown.flatMap((m) =>
		m.kind === "generations" && "worldJoined" in m.params
			? [{ ...m, params: m.params }]
			: [],
	);
	const ids = (xs: readonly number[] | null) =>
		[...(xs ?? [])].sort((a, b) => a - b).join();
	check(
		summers.length === (started ? 1 : 0) &&
			generations.length === summers.length &&
			summers.every((s) =>
				generations.some(
					({ seasonNo, position, params: p, playerNames }) =>
						seasonNo === s.season_no &&
						position === SEASON_START &&
						p.clubId === s.club_id &&
						ids(p.joined) === ids(s.joined) &&
						ids(p.retired) === ids(s.retired) &&
						p.worldJoined === s.world_joined &&
						p.worldRetired === s.world_retired &&
						[...p.joined, ...p.retired].every((id) => playerNames[id]),
				),
			),
		`${label} inbox: generations messages ${generations.length} = summers ${summers.length} (expected ${started ? 1 : 0})${summers.map((s) => `; s${s.season_no}: club ${s.club_id ?? "none"} +${s.joined?.length ?? 0}/-${s.retired?.length ?? 0}, world +${s.world_joined}/-${s.world_retired}`).join("")}`,
	);
}

/** The human's club at the end of a season: the one he held, else (sacked in it) the last one he left. */
async function lastClubOf(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<number> {
	const [r] = await db.execute<{ club_id: number }>(
		sql`select s.club_id from dugout_game_coach_spell s
			join dugout_game_coach h on h.id = s.coach_id and h.is_human
			where s.game_id = ${gameId} and (s.from_season, s.from_position) < (${seasonNo + 1}::int, ${SEASON_START}::int)
			order by s.from_season desc, s.from_position desc limit 1`,
	);
	if (!r) throw new Error("no spell of the human");
	return r.club_id;
}

/**
 * Season 1 in the history of the API once season 2 has started: the league, place and record of the
 * club the human finished the season with (`clubId`, lastClubOf), his own goal and outcome there and the
 * club's move, which must agree with the tiers of the two seasons (also when he was sacked and
 * another coach finished the season with it). After one season the all-time table of every league is
 * its final table, with one title for the first club.
 */
async function checkHistory(
	db: DbOrTx,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
	clubId: number,
	tables: Map<number, number[]>,
) {
	const { seasons, allTime } = await api.game.history({ gameId });
	const shown = seasons.find((x) => x.seasonNo === 1);
	const before = (await loadClubLeagues(db, gameId, 1)).get(clubId);
	const after = (await loadClubLeagues(db, gameId, 2)).get(clubId);
	const rows = await db.execute<{
		is_human: boolean;
		goal: string;
		outcome: string | null;
		move: string | null;
		left_position: number | null;
	}>(
		sql`select h.is_human, s.goal, s.outcome, s.move, s.left_position
			from dugout_game_coach_season s
			join dugout_game_coach h on h.id = s.coach_id
			where s.game_id = ${gameId} and s.season_no = 1 and s.club_id = ${clubId}`,
	);
	const own = rows.find((r) => r.is_human);
	const final = rows.find((r) => r.left_position === null);
	const place =
		(tables.get(before?.leagueApiId ?? -1) ?? []).indexOf(clubId) + 1;
	const by = (before?.tier ?? 0) - (after?.tier ?? 0);
	const direction =
		shown?.move === "promoted" || shown?.move === "playoff"
			? 1
			: shown?.move === "relegated"
				? -1
				: 0;
	check(
		shown !== undefined &&
			before !== undefined &&
			after !== undefined &&
			own !== undefined &&
			shown.leagueApiId === before.leagueApiId &&
			shown.position === place &&
			shown.goal === own.goal &&
			shown.outcome === own.outcome &&
			shown.move === (final?.move ?? "stayed") &&
			direction === by,
		`history of season 1: club ${clubId} of ${before?.country ?? "?"}, league ${shown?.leagueApiId ?? "?"}, place ${shown?.position ?? "?"} (table ${place}), goal ${shown?.goal ?? "-"} ${shown?.outcome ?? "not evaluated"} (his row: ${own?.goal ?? "none"} ${own?.outcome ?? "not evaluated"}), move ${shown?.move ?? "-"} (tier ${before?.tier ?? "?"} -> ${after?.tier ?? "?"})`,
	);
	const wrong = [...tables].filter(([leagueApiId, clubs]) => {
		const rows = allTime.find((t) => t.leagueApiId === leagueApiId)?.rows;
		return (
			rows?.length !== clubs.length ||
			rows.some(
				(r, i) =>
					r.clubId !== clubs[i] ||
					r.seasons !== 1 ||
					r.titles !== (i === 0 ? 1 : 0),
			)
		);
	});
	check(
		tables.size > 0 && allTime.length === tables.size && wrong.length === 0,
		`all-time tables after season 1: ${allTime.length} of ${tables.size} leagues, ${wrong.length} different from the final table`,
	);
}

/**
 * The leagues of the cup finalists of every season (loadCupFinals) = those of the same fixture in
 * loadCupMatches of its season, both known.
 */
async function checkCupFinalLeagues(db: DbOrTx, check: Check, gameId: number) {
	const finals = await loadCupFinals(db, gameId);
	const bad: string[] = [];
	for (const seasonNo of new Set(finals.map((f) => f.seasonNo))) {
		const matches = await loadCupMatches(db, gameId, seasonNo);
		for (const f of finals.filter((x) => x.seasonNo === seasonNo)) {
			const m = matches.find((x) => x.fixtureId === f.fixtureId);
			if (
				f.homeLeagueApiId === null ||
				f.awayLeagueApiId === null ||
				m?.homeLeagueApiId !== f.homeLeagueApiId ||
				m.awayLeagueApiId !== f.awayLeagueApiId
			) {
				bad.push(
					`season ${seasonNo} cup ${f.cup}: ${f.homeLeagueApiId}-${f.awayLeagueApiId} vs ${m?.homeLeagueApiId}-${m?.awayLeagueApiId}`,
				);
			}
		}
	}
	check(
		bad.length === 0,
		`leagues of the cup finalists = those of the season's cup matches: ${finals.length} finals (seasons ${[...new Set(finals.map((f) => f.seasonNo))].join(", ") || "none"})${bad.length > 0 ? `; wrong: ${bad.join("; ")}` : ""}`,
	);
}

/**
 * The cup trophy bonuses of a season after its finals: for every cup with a played final, the
 * season row of the coach who led the winner club in it (the super cups end before the winter window,
 * so he may have left since) with that club gets cupBonus(tier of the club's
 * league in that season, the cup); cup_delta of each row = the sum of its bonuses (a coach winning
 * both cups gets both), every other season row 0.
 */
async function checkCupBonus(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const finals = await loadCupFinals(db, gameId, seasonNo);
	const cups = await loadCareerCups(db, gameId);
	const expected = new Map<string, number>();
	const parts: string[] = [];
	let missing = 0;
	for (const final of finals) {
		const winner = cupFinalWinner(final);
		const [seat] = await db.execute<{ coach_id: number; tier: number | null }>(
			sql`select m.coach_id, (
						select gc.tier from dugout_game_competition gc
						join dugout_fixture f on f.competition_season_id = gc.competition_season_id
						where gc.game_id = m.game_id and gc.season_no = ${seasonNo}
							and gc.stage = 'league'
							and (f.home_club_id = m.club_id or f.away_club_id = m.club_id)
						limit 1
					) as tier
				from dugout_game_coach_match m
				where m.game_id = ${gameId} and m.season_no = ${seasonNo}
					and m.fixture_id = ${final.fixtureId} and m.club_id = ${winner ?? -1}`,
		);
		if (!seat || seat.tier === null || winner === null) {
			missing++;
			parts.push(`${final.cup}: winner ${winner ?? "?"} without a seat`);
			continue;
		}
		const key = `${seat.coach_id}:${winner}`;
		const bonus = cupBonus(seat.tier, final.cup);
		// The trophy in stakes of the winner's tier: League Cup 3, FA Cup 4, Copa del Rey 7, Community
		// Shield 1, Supercopa 2 (owner's decisions).
		const stakes = {
			[LEAGUE_CUP_ID]: 3,
			[FA_CUP_ID]: 4,
			[COPA_DEL_REY_ID]: COPA_RULES.stakes,
			[COMMUNITY_SHIELD_ID]: SUPER_CUP_RULES[0].stakes,
			[SUPERCOPA_ID]: SUPER_CUP_RULES[1].stakes,
		}[final.cup];
		if (Math.abs(bonus - stakes * bonusStake(seat.tier)) >= 1e-9) {
			missing++;
			parts.push(`${final.cup}: cupBonus ${bonus} is not ${stakes} stakes`);
		}
		expected.set(key, (expected.get(key) ?? 0) + bonus);
		parts.push(
			`${final.cup}: winner club ${winner} (coach ${seat.coach_id}, tier ${seat.tier}) cupBonus ${bonus}`,
		);
	}
	const rows = await db.execute<{
		coach_id: number;
		club_id: number;
		cup_delta: number;
	}>(
		sql`select coach_id, club_id, cup_delta::float8 as cup_delta from dugout_game_coach_season
			where game_id = ${gameId} and season_no = ${seasonNo}`,
	);
	const wrong = rows.filter(
		(r) =>
			Math.abs(
				Number(r.cup_delta) - (expected.get(`${r.coach_id}:${r.club_id}`) ?? 0),
			) >= 1e-9,
	).length;
	const found = [...expected.keys()].filter((k) =>
		rows.some((r) => `${r.coach_id}:${r.club_id}` === k),
	).length;
	check(
		finals.length === cups.length &&
			missing === 0 &&
			wrong === 0 &&
			found === expected.size,
		`season ${seasonNo} cup trophy bonus: ${finals.length} finals of ${cups.length} cups (${parts.join("; ")}); ${wrong} of ${rows.length} season rows with cup_delta != the sum of their bonuses`,
	);
}

/**
 * The top-5 scorers bonus of a season after its last step, recomputed from the raw goals: per league
 * competition (its tier) and per cup but the super cups (tier 1) the goals per player over all his clubs (one row, his
 * club the one of his latest goal by round), competition ranks, scorerAwards; each club's points go to the coach with a whole-season
 * spell at it. Compared with scorer_delta of every season row (0 for rows without a whole-season seat).
 */
async function checkScorerBonus(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const perPlayer = await db.execute<{
		competition_season_id: number;
		tier: number;
		stage: string;
		player_id: number;
		club_id: number;
		goals: number;
	}>(
		sql`select gc.competition_season_id, gc.tier, gc.stage, g.player_id,
				(array_agg(case when g.side = 'home' then f.home_club_id else f.away_club_id end
					order by f.round desc, f.id desc))[1] as club_id,
				count(*)::int as goals
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_goal g on g.fixture_id = f.id
				and g.game_id = gc.game_id and g.season_no = gc.season_no
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
				and gc.stage in ('league', 'cup') and g.player_id is not null
				and not (gc.stage = 'cup' and cs.league_api_id in (${superCupIds}))
			group by 1, 2, 3, 4`,
	);
	const byComp = new Map<number, (typeof perPlayer)[number][]>();
	for (const r of perPlayer) {
		const list = byComp.get(r.competition_season_id) ?? [];
		list.push(r);
		byComp.set(r.competition_season_id, list);
	}
	const clubPoints = new Map<number, number>();
	for (const list of byComp.values()) {
		const first = list[0];
		if (!first) continue;
		const tier = first.stage === "cup" ? 1 : Number(first.tier);
		const ranked = list.map((r) => ({
			playerId: r.player_id,
			clubId: r.club_id,
			rank: 1 + list.filter((o) => Number(o.goals) > Number(r.goals)).length,
		}));
		for (const a of scorerAwards(ranked, tier)) {
			clubPoints.set(a.clubId, (clubPoints.get(a.clubId) ?? 0) + a.points);
		}
	}
	const seats = await db.execute<{ coach_id: number; club_id: number }>(
		sql`select distinct coach_id, club_id from dugout_game_coach_spell
			where game_id = ${gameId}
				and (from_season < ${seasonNo} or (from_season = ${seasonNo} and from_position = ${SEASON_START}))
				and (to_season is null or to_season > ${seasonNo})`,
	);
	const expected = new Map<string, number>();
	for (const s of seats) {
		expected.set(`${s.coach_id}:${s.club_id}`, clubPoints.get(s.club_id) ?? 0);
	}
	const rows = await db.execute<{
		coach_id: number;
		club_id: number;
		name: string;
		scorer_delta: number;
		left_position: number | null;
	}>(
		sql`select s.coach_id, s.club_id, c.name, s.scorer_delta::float8 as scorer_delta,
				s.left_position
			from dugout_game_coach_season s
			join dugout_game_coach c on c.id = s.coach_id
			where s.game_id = ${gameId} and s.season_no = ${seasonNo}`,
	);
	let wrong = 0;
	let awarded = 0;
	let sum = 0;
	let top: { name: string; pts: number } | null = null;
	for (const r of rows) {
		const want =
			r.left_position === null
				? (expected.get(`${r.coach_id}:${r.club_id}`) ?? 0)
				: 0;
		const got = Number(r.scorer_delta);
		if (Math.abs(got - want) >= 1e-9) wrong++;
		if (got > 0) {
			awarded++;
			sum += got;
			if (!top || got > top.pts) top = { name: r.name, pts: got };
		}
	}
	const awardedClubs = [...clubPoints.values()].filter((v) => v > 0).length;
	check(
		wrong === 0 && rows.length > 0 && awardedClubs > 0,
		`scorer bonus: ${awarded} coaches awarded, ${sum.toFixed(2)} pts, top ${top?.name ?? "?"} ${top ? top.pts.toFixed(2) : "?"}${wrong > 0 ? ` (${wrong} rows differ from the recomputation)` : ""}`,
	);
}

/**
 * The goal view of the board panel carries the stored bonuses: for every season row held at the
 * end of the season with a scorer_delta (and the human seat), loadPlayerGoal gives extra.scorerDelta
 * as stored, the awarded players' points summing to it, and extra.cupDelta as stored.
 */
async function checkBonusView(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const rows = await db.execute<{
		coach_id: number;
		cup_delta: number;
		scorer_delta: number;
	}>(
		sql`select s.coach_id, s.cup_delta::float8 as cup_delta,
				s.scorer_delta::float8 as scorer_delta
			from dugout_game_coach_season s
			join dugout_game_coach c on c.id = s.coach_id
			where s.game_id = ${gameId} and s.season_no = ${seasonNo} and s.left_position is null
				and (s.scorer_delta <> 0 or c.is_human)`,
	);
	let wrong = 0;
	let withPlayers = 0;
	for (const r of rows) {
		const view = await loadPlayerGoal(db, gameId, seasonNo, r.coach_id);
		const sum = view?.extra.scorers.reduce((n, p) => n + p.points, 0) ?? 0;
		if (
			!view ||
			Math.abs(view.extra.scorerDelta - Number(r.scorer_delta)) >= 1e-9 ||
			Math.abs(sum - Number(r.scorer_delta)) >= 1e-9 ||
			Math.abs(view.extra.cupDelta - Number(r.cup_delta)) >= 1e-9
		) {
			wrong++;
		}
		if (view && view.extra.scorers.length > 0) withPlayers++;
	}
	check(
		wrong === 0 && rows.length > 0,
		`bonus view: ${rows.length} rows checked, ${withPlayers} with scorers${wrong > 0 ? ` (${wrong} rows differ from the stored bonuses)` : ""}`,
	);
}

/** Cup draw timing at the game's position (cup-draw-earlier), per cup. */
type CupDrawTiming = {
	/** Positions checked. */
	checked: number;
	/** Positions where a due round was missing, a round was stored too early or the competition differs. */
	violations: string[];
	/** First checked position with round 1 stored; null before. */
	firstRoundOneAt: number | null;
};

/**
 * Checks at the game's current position (= the next position of the last step write) that every
 * round of each cup whose draw position is at most that position is stored, that no round is
 * stored before its draw (round 1 before its draw position, a later round before the round
 * before is played), and that a cup whose round 1 draw position lies ahead has no competition.
 */
async function cupDrawTimingAt(
	db: DbOrTx,
	gameId: number,
	timing: Map<CupId, CupDrawTiming>,
): Promise<void> {
	const [g] = await db.execute<{ season_no: number; current_round: number }>(
		sql`select season_no, current_round from dugout_game where id = ${gameId}`,
	);
	if (!g || g.current_round >= CALENDAR.SEASON_END_POSITION) return;
	const position = g.current_round;
	const rows = await db.execute<{ league_api_id: number; round: number }>(
		sql`select distinct cs.league_api_id, f.round
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${g.season_no} and gc.stage = 'cup'`,
	);
	for (const cup of await loadCareerCups(db, gameId)) {
		const t = timing.get(cup) ?? {
			checked: 0,
			violations: [],
			firstRoundOneAt: null,
		};
		timing.set(cup, t);
		t.checked++;
		const stored = new Set(
			rows.filter((r) => r.league_api_id === cup).map((r) => r.round),
		);
		const competition = await loadCupCompetitionId(
			db,
			gameId,
			g.season_no,
			cup,
		);
		const rounds = CALENDAR.cupRounds(cup);
		const missing: number[] = [];
		const early: number[] = [];
		for (let r = 1; r <= rounds; r++) {
			const due = CALENDAR.cupDrawPosition(cup, r) <= position;
			const allowed =
				r === 1 ? due : CALENDAR.positionOfCupRound(cup, r - 1) < position;
			if (due && !stored.has(r)) missing.push(r);
			if (stored.has(r) && !allowed) early.push(r);
		}
		const competitionDue = CALENDAR.cupDrawPosition(cup, 1) <= position;
		if (
			missing.length > 0 ||
			early.length > 0 ||
			(competition !== null) !== competitionDue
		) {
			t.violations.push(
				`season ${g.season_no} position ${position}: missing [${missing.join(",")}], early [${early.join(",")}], competition ${competition === null ? "none" : "exists"} (due ${competitionDue})`,
			);
		}
		if (t.firstRoundOneAt === null && stored.has(1)) {
			t.firstRoundOneAt = position;
		}
	}
}

/**
 * The write of a played cup position once more (its finish, from the finished live row): the
 * position guard gives `roundMoved` and rolls it back; then the creation of the next round of every
 * cup played there again
 * (inside a rolled-back transaction) adds no fixture. Cup fixtures and results are unchanged.
 */
async function checkRepeatedCupWrite(
	db: Db,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const [row] = await db
		.select()
		.from(schema.gameLiveMatch)
		.where(eq(schema.gameLiveMatch.gameId, gameId));
	const played = row
		? await loadCupsPlayedAt(db, gameId, seasonNo, row.round)
		: [];
	if (!row || played.length === 0) throw new Error("no finished cup row");
	const finish = finishRound({ ...row, status: row.status as LiveStatus });
	if (!finish.ok) throw new Error(finish.error.code);
	const count = async (tx: DbOrTx) => {
		const [r] = await tx.execute<{
			fixtures: number;
			results: number;
			training: string;
		}>(
			sql`select count(f.id)::int as fixtures, count(r.fixture_id)::int as results,
					${trainingDigest(gameId)} as training
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				left join dugout_game_result r
					on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'`,
		);
		return `${r?.fixtures ?? "?"} fixtures, ${r?.results ?? "?"} results, ${r?.training ?? "-"}`;
	};
	const before = await count(db);
	let again = "no error";
	try {
		await db.transaction((tx) =>
			writeRoundFinish(tx, gameId, finish, SUPER_CUP_HOOK),
		);
	} catch (e) {
		if (!isAppError(e, "roundMoved")) throw e;
		again = e.code;
	}
	let recreated = "";
	try {
		await db.transaction(async (tx) => {
			for (const { cup, round } of played) {
				if (round < CUP_DEFS[cup].rounds) {
					await createCupRound(tx, gameId, seasonNo, cup, round + 1);
				}
			}
			// Round 1 of every cup already drawn (its competition exists: drawn in the write that
			// reached its draw position); a cup whose round 1 lies ahead is not drawn yet.
			for (const c of CALENDAR.cups) {
				if ((await loadCupCompetitionId(tx, gameId, seasonNo, c)) === null) {
					continue;
				}
				await createCupRound(tx, gameId, seasonNo, c, 1);
			}
			recreated = await count(tx);
			throw new Rollback();
		});
	} catch (e) {
		if (!(e instanceof Rollback)) throw e;
	}
	const after = await count(db);
	check(
		again === "roundMoved" && before === after && recreated === before,
		`repeated write of cup round ${played.map((p) => `${p.cup}/${p.round}`).join(", ")}: ${again}; cup ${after} (before ${before}, rounds created again: ${recreated})`,
	);
}

/** Season 2 against the final tables and play-off winners of season 1. */
async function checkTransition(
	db: DbOrTx,
	check: Check,
	gameId: number,
	tables: Map<number, number[]>,
	winners: Map<number, number>,
	spain: SpanishSeason | null,
) {
	const before = await loadMembership(db, gameId, 1);
	const after = await loadMembership(db, gameId, 2);
	const leagueAfter = new Map(after.map((m) => [m.clubId, m.leagueApiId]));
	const leagueIds = await loadLeagueIds(db, gameId);
	const sizes = leagueIds.map(
		(id) => after.filter((m) => m.leagueApiId === id).length,
	);
	check(
		sizes.every((n, i) => n === CAREER_LEAGUE_SIZES[leagueIds[i] ?? 39]),
		`league sizes of season 2 (${leagueIds.join("/")}): ${sizes.join("/")}`,
	);
	check(
		leagueAfter.size === after.length &&
			after.length === before.length &&
			before.every((m) => leagueAfter.has(m.clubId)),
		`every club in exactly one league: ${leagueAfter.size} clubs in ${after.length} places (season 1: ${before.length})`,
	);
	const wrong: string[] = [];
	const moved = { up: 0, down: 0 };
	const toPool: number[] = [];
	for (const leagueApiId of leagueIds) {
		// Spain by its own rules below.
		if (isSpanish(leagueApiId)) continue;
		const table = tables.get(leagueApiId) ?? [];
		const { promoted, relegated } = CAREER_RULES[leagueApiId];
		table.forEach((clubId, i) => {
			const up = i < promoted || winners.get(leagueApiId) === clubId;
			const down = i >= table.length - relegated;
			const allowed = up
				? (ABOVE[leagueApiId] ?? [])
				: down
					? (BELOW[leagueApiId] ?? [])
					: [leagueApiId];
			const actual = leagueAfter.get(clubId) ?? 0;
			if (up) moved.up++;
			if (down) moved.down++;
			if (down && leagueApiId === 42) toPool.push(actual);
			if (!allowed.includes(actual)) {
				wrong.push(
					`club ${clubId} of ${leagueApiId} (place ${i + 1}) -> ${actual}`,
				);
			}
		});
	}
	check(
		wrong.length === 0,
		`moves match the tables and play-off winners: ${moved.up} up, ${moved.down} down${wrong.length > 0 ? `; wrong: ${wrong.join(", ")}` : ""}`,
	);
	check(
		toPool.sort().join() === "900001,900002",
		`one relegated League Two club per pool group: ${toPool.join(", ")}`,
	);
	const summary = seasonTransition(
		await loadSeasonOutcome(db, gameId, 1),
		transitionSeed(gameId, 1),
	);
	const differing = summary.moves.filter(
		(m) => leagueAfter.get(m.clubId) !== m.to,
	).length;
	const spanishMoves = spain?.moves.size ?? 0;
	check(
		summary.moves.length === moved.up + moved.down + spanishMoves &&
			differing === 0,
		`season summary recomputes the same moves: ${summary.moves.length} (${spanishMoves} in Spain), ${differing} different`,
	);
	// Also the clubs that changed only their regional group: the overview names the new league.
	const elsewhere = before.filter(
		(m) =>
			seasonOverview(summary, m.clubId, m.leagueApiId).next?.leagueApiId !==
			leagueAfter.get(m.clubId),
	).length;
	check(
		elsewhere === 0 &&
			Object.values(summary.nextLeagues).flat().length === after.length,
		`the season overview gives every club its league of season 2: ${elsewhere} of ${before.length} another one`,
	);
	if (spain) await checkSpanishTransition(db, check, gameId, spain, summary);
	const schedules = await db.execute<{
		league_api_id: number;
		fixtures: number;
		pairs: number;
		year: number;
	}>(
		sql`select cs.league_api_id, count(*)::int as fixtures,
				count(distinct (f.home_club_id, f.away_club_id))::int as pairs,
				min(extract(year from f.kickoff_at))::int as year
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 2 and gc.stage = 'league'
			group by cs.league_api_id`,
	);
	const total = schedules.reduce((n, r) => n + r.fixtures, 0);
	check(
		schedules.length === leagueIds.length &&
			schedules.every((r) => {
				const n = CAREER_LEAGUE_SIZES[r.league_api_id as CareerLeagueId];
				return r.fixtures === n * (n - 1) && r.pairs === r.fixtures;
			}),
		`schedules of season 2: ${total} fixtures, every pair twice, openings in ${[...new Set(schedules.map((r) => r.year))].join(", ")}`,
	);
}

/**
 * The goals of one season: one row per coaching seat, in the league of the seat's club, expected
 * places 1..N per league, and the goals the league's ladder gives for them (after an evaluated
 * season before, with it). A goal belongs to the club: the season before is the one of the coach who
 * held the club when the goals were set (`setFor`, club -> coach; missing = the current coaches). A
 * club held by an offer had none then, and a coach who takes a club at the human's decision takes
 * its goal over as it is.
 */
async function checkGoals(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	setFor?: ReadonlyMap<number, number>,
) {
	// One open season row (no left_position) per employed coach, with his current club.
	const [seats] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_coach
			where game_id = ${gameId} and club_id is not null`,
	);
	const rows = await db.execute<{
		coach_id: number;
		club_id: number;
		current_club_id: number | null;
		league_api_id: number;
		expected_place: number;
		goal: GoalId;
		extra_goal: GoalId;
	}>(
		sql`select s.coach_id, s.club_id, h.club_id as current_club_id, s.league_api_id,
				s.expected_place, s.goal, s.extra_goal
			from dugout_game_coach_season s
			join dugout_game_coach h on h.id = s.coach_id and h.game_id = s.game_id
			where s.game_id = ${gameId} and s.season_no = ${seasonNo}
				and s.left_position is null`,
	);
	const before = await db.execute<{
		coach_id: number;
		league_api_id: number;
		goal: GoalId;
		outcome: GoalOutcome;
	}>(
		sql`select coach_id, league_api_id, goal, outcome from dugout_game_coach_season
			where game_id = ${gameId} and season_no = ${seasonNo - 1}
				and left_position is null and outcome is not null`,
	);
	const previousOf = new Map(
		before.map((p) => [
			p.coach_id,
			{ leagueApiId: p.league_api_id, goal: p.goal, outcome: p.outcome },
		]),
	);
	const notCurrent = rows.filter((r) => r.club_id !== r.current_club_id).length;
	const clubs = new Set(rows.map((r) => r.club_id)).size;
	check(
		seats !== undefined &&
			seats.n > 0 &&
			rows.length === seats.n &&
			clubs === rows.length &&
			notCurrent === 0,
		`season ${seasonNo} goals: ${rows.length} open rows for ${seats?.n ?? "?"} employed coaches, ${clubs} clubs, ${notCurrent} not with the coach's current club`,
	);
	const leagueOf = new Map(
		(await loadMembership(db, gameId, seasonNo)).map((m) => [
			m.clubId,
			m.leagueApiId,
		]),
	);
	const elsewhere = rows.filter(
		(r) => leagueOf.get(r.club_id) !== r.league_api_id,
	).length;
	const unordered = (await loadLeagueIds(db, gameId)).filter((id) => {
		const places = rows
			.filter((r) => r.league_api_id === id)
			.map((r) => r.expected_place)
			.sort((a, b) => a - b);
		return (
			places.length !== CAREER_LEAGUE_SIZES[id] ||
			places.some((place, i) => place !== i + 1)
		);
	});
	check(
		elsewhere === 0 && unordered.length === 0,
		`season ${seasonNo} goals: ${elsewhere} rows outside the club's league, expected places not 1..N in ${unordered.length > 0 ? unordered.join(", ") : "no league"}`,
	);
	type GoalRow = (typeof rows)[number];
	/** Whether the row has the ladder's goal after the season before of `coachId` (none: null). */
	const fits = (r: GoalRow, coachId: number | null) => {
		const expected = goalFor({
			leagueApiId: r.league_api_id,
			expectedPlace: r.expected_place,
			previous: coachId === null ? undefined : previousOf.get(coachId),
		});
		return r.goal === expected.goal && r.extra_goal === expected.extraGoal;
	};
	const setBy = (r: GoalRow) =>
		setFor === undefined ? r.coach_id : (setFor.get(r.club_id) ?? null);
	const wrong = rows.filter((r) => !fits(r, setBy(r)));
	const handed = rows.filter((r) => setBy(r) !== r.coach_id);
	check(
		wrong.length === 0,
		`season ${seasonNo} goals match the ladder of their league: ${wrong.length} wrong${wrong.length > 0 ? ` (clubs ${wrong.map((r) => r.club_id).join(", ")})` : ""}; ${handed.length} taken over with the club at the human's decision${handed.length > 0 ? ` (clubs ${handed.map((r) => r.club_id).join(", ")}), ${handed.filter((r) => !fits(r, r.coach_id)).length} of them another goal than the new coach's own season before gives` : ""}`,
	);
}

/**
 * SQL of the net points of a coach's transfers (`coach` = an SQL column with his id): income of the
 * players he sold minus the price of those he bought minus what he paid to keep players who asked to
 * leave, over the rows `x` (season_no, position) that fit `where`.
 */
const transferNet = (
	gameId: number,
	coach: ReturnType<typeof sql>,
	where: ReturnType<typeof sql> = sql``,
) =>
	sql`coalesce((select sum(x.delta) from (
			select buyer_coach_id as coach_id, season_no, position, -price as delta
			from dugout_game_transfer where game_id = ${gameId}
			union all
			select seller_coach_id, season_no, position, income
			from dugout_game_transfer where game_id = ${gameId}
			union all
			select coach_id, season_no, position, -cost
			from dugout_game_leave_request where game_id = ${gameId} and decision = 'kept'
		) x
		where x.coach_id = ${coach} ${where}), 0)`;

/**
 * Every seat's points = seed_points + the ledger + the bonuses (goal, move and League Cup trophy) -
 * the cost of the paid training sessions - the price of the players bought + the income from the
 * players sold - the cost of the players kept (to a float's rounding), that sum
 * not below zero beyond the same rounding, and no stored points below zero.
 */
async function checkPoints(db: DbOrTx, check: Check, gameId: number) {
	const [sums] = await db.execute<{
		seats: number;
		wrong: number;
		below: number;
		min: number;
	}>(
		sql`select count(*)::int as seats,
				count(*) filter (where x.raw < -1e-6
					or abs(h.points - greatest(0, x.raw)) > 1e-6)::int as wrong,
				count(*) filter (where h.points < 0)::int as below,
				min(h.points)::float8 as min
			from dugout_game_coach h
			left join (
				select coach_id, sum(delta) as delta from dugout_game_coach_match
				where game_id = ${gameId} group by coach_id
			) m on m.coach_id = h.id
			left join (
				select coach_id, sum(goal_delta + move_delta + cup_delta + scorer_delta) as delta
				from dugout_game_coach_season
				where game_id = ${gameId} group by coach_id
			) b on b.coach_id = h.id
			left join (
				select coach_id, sum(cost) as cost from dugout_game_training_session
				where game_id = ${gameId} group by coach_id
			) t on t.coach_id = h.id
			cross join lateral (
				select h.seed_points + coalesce(m.delta, 0) + coalesce(b.delta, 0)
					- coalesce(t.cost, 0) + ${transferNet(gameId, sql`h.id`)} as raw
			) x
			where h.game_id = ${gameId}`,
	);
	check(
		sums !== undefined && sums.seats > 0 && sums.wrong === 0,
		`points = seed_points + sum of deltas + bonuses (goal, move, cup, scorer) - paid training + net of the transfers and paid requests: ${sums?.wrong ?? "?"} wrong of ${sums?.seats ?? 0} seats`,
	);
	check(
		sums?.below === 0,
		`no coach below zero: ${sums?.below ?? "?"} below, lowest ${Number(sums?.min).toFixed(3)}`,
	);
}

/**
 * The leagues whose coaches have points but no place in the ranking, with their clubs; written out on
 * purpose instead of read from the registry: a change of the background leagues must be made here too.
 */
const BACKGROUND_LEAGUES: Readonly<Record<number, number>> = {
	135: 20,
	78: 18,
	61: 18,
	88: 18,
	94: 18,
};

/** The coaches of the clubs of BACKGROUND_LEAGUES, a subquery of ids (their clubs never change league). */
const backgroundCoaches = (gameId: number) => sql`(
	select h.id from dugout_game_coach h
	where h.game_id = ${gameId} and h.club_id in (
		select f.home_club_id from dugout_game_competition gc
		join dugout_competition_season cs on cs.id = gc.competition_season_id
		join dugout_fixture f on f.competition_season_id = gc.competition_season_id
		where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'
			and cs.league_api_id = any(${`{${Object.keys(BACKGROUND_LEAGUES).join(",")}}`}::int[])
	)
)`;

/**
 * Every club of the world (`clubs`, by count) has exactly one coach with one open spell at that club, an
 * unemployed coach has none; and the ranking: the coaches of the market (with a club or without) have
 * places 1..N without gaps, by points; those of BACKGROUND_LEAGUES have start points and points that
 * move with their matches (`played`), but no place, previous or best place; the ranking of the API and
 * its tiers list exactly the market, and the round screen counts only it.
 */
async function checkRanks(
	db: DbOrTx,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
	clubs: number,
	label: string,
	played = true,
) {
	const [c] = await db.execute<{
		coaches: number;
		employed: number;
		distinct_clubs: number;
		bad_spells: number;
	}>(
		sql`select count(*)::int as coaches,
				count(h.club_id)::int as employed,
				count(distinct h.club_id)::int as distinct_clubs,
				count(*) filter (where (
					select count(*) from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id and s.to_season is null
						and s.club_id = h.club_id
				) <> (case when h.club_id is null then 0 else 1 end)
					or (
					select count(*) from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id and s.to_season is null
				) <> (case when h.club_id is null then 0 else 1 end))::int as bad_spells
			from dugout_game_coach h where h.game_id = ${gameId}`,
	);
	check(
		c !== undefined &&
			c.employed === clubs &&
			c.distinct_clubs === clubs &&
			c.bad_spells === 0,
		`${label}: every club has exactly one coach: ${c?.distinct_clubs ?? "?"} clubs with ${c?.employed ?? "?"} coaches of ${clubs} clubs (${c?.coaches ?? "?"} coaches in the game), ${c?.bad_spells ?? "?"} without exactly one open spell at their club`,
	);
	const coaches = await db.execute<{
		id: number;
		rank: number | null;
		prev_rank: number | null;
		best_rank: number | null;
		best_rank_season: number | null;
		points: number;
		seed_points: number;
		matches: number;
		background: boolean;
	}>(
		sql`select h.id, h.rank, h.prev_rank, h.best_rank, h.best_rank_season, h.points, h.seed_points,
				(select count(*) from dugout_game_coach_match m
					where m.game_id = h.game_id and m.coach_id = h.id)::int as matches,
				h.id in ${backgroundCoaches(gameId)} as background
			from dugout_game_coach h where h.game_id = ${gameId} order by h.rank, h.id`,
	);
	const market = coaches.filter((h) => !h.background);
	const background = coaches.filter((h) => h.background);
	const backgroundClubs = Object.entries(BACKGROUND_LEAGUES).reduce(
		(n, [league, size]) =>
			n + (expectedLeagues.includes(Number(league)) ? size : 0),
		0,
	);
	const misplaced = market.filter(
		(h, i) =>
			h.rank !== i + 1 ||
			Number(h.points) > Number(market[i - 1]?.points ?? Infinity),
	);
	check(
		coaches.length === c?.coaches &&
			market.length >= clubs - backgroundClubs &&
			misplaced.length === 0,
		`${label}: places 1..${market.length} by points over the market coaches: ${misplaced.length} misplaced, last ${market.at(-1)?.rank ?? "-"}`,
	);
	const placed = background.filter(
		(h) =>
			h.rank !== null ||
			h.prev_rank !== null ||
			h.best_rank !== null ||
			h.best_rank_season !== null,
	);
	const pointless = background.filter(
		(h) =>
			Number(h.seed_points) <= 0 ||
			(played
				? h.matches === 0 || Number(h.points) === Number(h.seed_points)
				: Number(h.points) !== Number(h.seed_points)),
	);
	check(
		background.length === backgroundClubs &&
			placed.length === 0 &&
			pointless.length === 0,
		`${label}: ${background.length} coaches of background leagues (expected ${backgroundClubs}): ${placed.length} with a place or a best place, ${pointless.length} without their points`,
	);
	const all = await api.game.ranking({ gameId });
	const tiers = await Promise.all(
		[0, 1, 2, 3, 4, 5].map((tier) => api.game.ranking({ gameId, tier })),
	);
	const { ranking } = await api.game.roundScreen({ gameId });
	const marketIds = market.map((h) => h.id).join();
	check(
		all.map((r) => r.coachId).join() === marketIds &&
			tiers
				.flat()
				.sort((a, b) => a.rank - b.rank)
				.map((r) => r.coachId)
				.join() === marketIds &&
			ranking?.total === market.length,
		`${label}: the ranking lists ${all.length} coaches, its tiers ${tiers.map((t) => t.length).join("/")} (0-5), the round screen counts ${ranking?.total ?? "-"}: the ${market.length} of the market`,
	);
}

/**
 * The coach profile of a fresh career (season 1): the human seat keeps the entered nationality and
 * its dashboard shows the entered age; every AI seat has a nationality that maps to a flag code.
 */
async function checkCoachProfile(
	db: DbOrTx,
	check: Check,
	gameId: number,
	expected: { nationality: string; age: number },
) {
	const seats = await db.execute<{
		id: number;
		is_human: boolean;
		nationality: string | null;
	}>(
		sql`select id, is_human, nationality from dugout_game_coach where game_id = ${gameId}`,
	);
	const human = seats.find((s) => s.is_human);
	check(
		human?.nationality === expected.nationality,
		`human seat nationality ${human?.nationality ?? "-"} (expected ${expected.nationality})`,
	);
	if (human) {
		const d = await loadCoachDashboard(db, gameId, human.id);
		check(
			d?.status.age === expected.age &&
				d.status.nationality === expected.nationality,
			`human coach dashboard, season 1: age ${d?.status.age ?? "-"} (expected ${expected.age}), nationality ${d?.status.nationality ?? "-"}`,
		);
	}
	const ai = seats.filter((s) => !s.is_human);
	const unmapped = ai.filter((s) => nationalityCode(s.nationality) === null);
	check(
		unmapped.length === 0,
		`${ai.length} AI seats with a mapped nationality: ${unmapped.length} without one (${[...new Set(unmapped.map((s) => s.nationality ?? "null"))].slice(0, 5).join(", ")})`,
	);
}

/**
 * The evaluation of a finished season against its tables and play-off winners: every row evaluated,
 * its final place, move and outcome. Prints the outcomes and the bonuses per tier and the world's
 * points.
 */
async function checkEvaluation(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	tables: Map<number, number[]>,
	winners: Map<number, number>,
	spain: SpanishSeason | null,
) {
	const rows = await db.execute<{
		club_id: number;
		league_api_id: number;
		goal: GoalId;
		extra_goal: GoalId;
		final_place: number | null;
		outcome: GoalOutcome | null;
		move: string | null;
		goal_delta: number;
		move_delta: number;
	}>(
		// Rows of a club the coach left during the season are never evaluated.
		sql`select s.club_id, s.league_api_id, s.goal, s.extra_goal, s.final_place, s.outcome,
				s.move, s.goal_delta, s.move_delta
			from dugout_game_coach_season s
			where s.game_id = ${gameId} and s.season_no = ${seasonNo}
				and s.left_position is null`,
	);
	const open = rows.filter(
		(r) => r.outcome === null || r.final_place === null,
	).length;
	check(
		rows.length > 0 && open === 0,
		`season ${seasonNo} evaluation: ${open} of ${rows.length} rows without an outcome`,
	);
	const wrongMoves: string[] = [];
	let wrongOutcomes = 0;
	/** Reserve teams sent down from a safe place, and those of them (or others) charged wrongly. */
	let unblamed = 0;
	const wronglyCharged: number[] = [];
	for (const r of rows) {
		const rules = CAREER_RULES[r.league_api_id as CareerLeagueId];
		const table = tables.get(r.league_api_id) ?? [];
		const place = table.indexOf(r.club_id) + 1;
		const spanishMove = spain?.moves.get(r.club_id) ?? null;
		// In Spain any promotion counts like a won play-off (a place below the direct ones can go up).
		const won = isSpanish(r.league_api_id)
			? (spain?.finalWinners.has(r.club_id) ?? false) ||
				spanishMove === "promoted" ||
				spanishMove === "playoff"
			: winners.get(r.league_api_id) === r.club_id;
		const move = isSpanish(r.league_api_id)
			? spanishMove
			: place <= rules.promoted
				? "promoted"
				: won
					? "playoff"
					: place > table.length - rules.relegated
						? "relegated"
						: null;
		if (r.final_place !== place || r.move !== move) {
			wrongMoves.push(
				`club ${r.club_id} of ${r.league_api_id}: place ${r.final_place} ${r.move ?? "stayed"}, expected ${place} ${move ?? "stayed"}`,
			);
		}
		const outcome = evaluateGoal({
			leagueApiId: r.league_api_id,
			goal: r.goal,
			extraGoal: r.extra_goal,
			position: place,
			wonPlayoff: won,
		});
		if (r.outcome !== outcome) wrongOutcomes++;
		if (move === "relegated") {
			const free =
				(spain?.dragged.has(r.club_id) ?? false) &&
				place <= table.length - rules.relegated;
			if (free) unblamed++;
			// A coach without points pays nothing either, so only a charge can be wrong there.
			if (free ? Number(r.move_delta) !== 0 : Number(r.move_delta) > 0)
				wronglyCharged.push(r.club_id);
		}
	}
	check(
		wronglyCharged.length === 0,
		`season ${seasonNo} relegation penalties: ${unblamed} coaches of reserve teams sent down from a safe place pay nothing; wrong: ${wronglyCharged.join(", ") || "-"}`,
	);
	check(
		wrongMoves.length === 0,
		`season ${seasonNo} final places and moves match the tables and play-off winners: ${rows.filter((r) => r.move !== null).length} moves${wrongMoves.length > 0 ? `; wrong: ${wrongMoves.join(", ")}` : ""}`,
	);
	check(
		wrongOutcomes === 0,
		`season ${seasonNo} outcomes match the goals and places: ${wrongOutcomes} wrong`,
	);
	const tiers = [
		...new Set(rows.map((r) => careerTierOf(r.league_api_id))),
	].sort((a, b) => a - b);
	for (const tier of tiers) {
		const own = rows.filter((r) => careerTierOf(r.league_api_id) === tier);
		const count = (outcome: GoalOutcome) =>
			own.filter((r) => r.outcome === outcome).length;
		const goal = own.reduce((n, r) => n + Number(r.goal_delta), 0);
		const move = own.reduce((n, r) => n + Number(r.move_delta), 0);
		console.log(
			`season ${seasonNo} tier ${tier}: failed ${count("failed")}, met ${count("met")}, exceeded ${count("exceeded")}; bonuses: goal ${goal.toFixed(1)}, move ${move.toFixed(1)}, total ${(goal + move).toFixed(1)}`,
		);
	}
	const [world] = await db.execute<{ points: number }>(
		sql`select sum(points)::float8 as points from dugout_game_coach where game_id = ${gameId}`,
	);
	console.log(
		`world points after season ${seasonNo}: ${Number(world?.points).toFixed(1)}`,
	);
}

async function countAppearances(db: DbOrTx, gameId: number): Promise<number> {
	const [r] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_player_match where game_id = ${gameId}`,
	);
	return r?.n ?? 0;
}

/**
 * Digest of the game's attributes, development history and paid training ledger (a repeat must not
 * change it). What a summer changes is left out: the players' clubs (see playerClubs,
 * transferDigest), the academy players who joined in it and the season of a retirement.
 */
async function developmentDigest(db: DbOrTx, gameId: number): Promise<string> {
	const [r] = await db.execute<{
		attrs: string | null;
		history: string | null;
		n: number;
		training: string;
	}>(
		sql`select
				(select md5(string_agg((to_jsonb(a) - 'club_id' - 'retired_season')::text, '|'
						order by a.player_id))
					from dugout_game_player_attributes a where a.game_id = ${gameId} and not exists (
						select 1 from dugout_game_generation g where g.game_id = a.game_id
							and g.player_id = a.player_id and g.kind = 'joined')) as attrs,
				(select md5(string_agg(d::text, '|' order by d.season_no, d.player_id))
					from dugout_game_player_development d where d.game_id = ${gameId}) as history,
				(select count(*) from dugout_game_player_development d where d.game_id = ${gameId})::int as n,
				${trainingDigest(gameId)} as training`,
	);
	return `${r?.n ?? 0} history rows, attributes ${r?.attrs?.slice(0, 8) ?? "-"}, history ${r?.history?.slice(0, 8) ?? "-"}, ${r?.training ?? "-"}`;
}

/**
 * Sum of the changes (tenths) per player over every season of the game: the development deltas and
 * the gains of the paid training sessions; plus the number of sessions and of their gains.
 */
async function loadAttributeDeltas(
	db: DbOrTx,
	gameId: number,
): Promise<{
	deltas: Map<number, Record<string, number>>;
	sessions: number;
	gains: number;
}> {
	const rows = await db.execute<{
		player_id: number;
		deltas: Record<string, number>;
	}>(
		sql`select player_id, deltas from dugout_game_player_development where game_id = ${gameId}`,
	);
	const byPlayer = new Map<number, Record<string, number>[]>();
	for (const r of rows) {
		const list = byPlayer.get(Number(r.player_id));
		if (list) list.push(r.deltas);
		else byPlayer.set(Number(r.player_id), [r.deltas]);
	}
	const sessions = await db
		.select({ gains: schema.gameTrainingSession.gains })
		.from(schema.gameTrainingSession)
		.where(eq(schema.gameTrainingSession.gameId, gameId));
	const gains = sessions.flatMap((s) => s.gains);
	for (const g of gains) {
		const delta = { [g.attribute]: g.tenths };
		const list = byPlayer.get(g.playerId);
		if (list) list.push(delta);
		else byPlayer.set(g.playerId, [delta]);
	}
	return {
		deltas: new Map(
			[...byPlayer].map(([playerId, list]) => [playerId, sumTenths(list)]),
		),
		sessions: sessions.length,
		gains: gains.length,
	};
}

/**
 * The development of season `seasonNo` after its last step: a history row per world player,
 * deltas within the limit, injury proneness and class untouched (stored = recomputed for both),
 * young players faster and older players slower than before (pace).
 */
async function checkDevelopment(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const [rows] = await db.execute<{
		players: number;
		history: number;
		missing: number;
		over: number;
		injury: number;
	}>(
		sql`select
				(select count(*) from dugout_game_player_attributes where game_id = ${gameId})::int as players,
				(select count(*) from dugout_game_player_development
					where game_id = ${gameId} and season_no = ${seasonNo})::int as history,
				(select count(*) from dugout_game_player_attributes a
					where a.game_id = ${gameId} and not exists (
						select 1 from dugout_game_player_development d
						where d.game_id = a.game_id and d.season_no = ${seasonNo}
							and d.player_id = a.player_id and d.club_id = a.club_id))::int as missing,
				(select count(*) from dugout_game_player_development d, jsonb_each_text(d.deltas) e
					where d.game_id = ${gameId} and d.season_no = ${seasonNo}
						and abs(e.value::int) > 40)::int as over,
				(select count(*) from dugout_game_player_development d
					where d.game_id = ${gameId} and d.season_no = ${seasonNo}
						and coalesce((d.deltas->>'injuryProneness')::int, 0) <> 0)::int as injury`,
	);
	check(
		rows !== undefined &&
			rows.players > 0 &&
			rows.history === rows.players &&
			rows.missing === 0,
		`development of season ${seasonNo}: ${rows?.history ?? 0} history rows for ${rows?.players ?? 0} world players, ${rows?.missing ?? "?"} without a row`,
	);
	check(
		rows?.over === 0 && rows.injury === 0,
		`development deltas within ±4.0: ${rows?.over ?? "?"} over, ${rows?.injury ?? "?"} with an injury proneness delta`,
	);
	const stored = [...(await loadGameSquads(db, gameId)).values()].flat();
	const recomputed = new Map(
		(await computeWorldAttributes(db, gameId)).map((p) => [p.playerId, p]),
	);
	const tenths = (x: number) => Math.round(x * 10);
	const touched = stored.filter((p) => {
		const c = recomputed.get(p.playerId);
		return (
			!c ||
			tenths(p.values.injuryProneness) !== tenths(c.values.injuryProneness) ||
			tenths(p.values.class) !== tenths(c.values.class)
		);
	}).length;
	check(
		touched === 0,
		`injury proneness and class unchanged by the development: ${touched} players differ`,
	);
	const [pace] = await db.execute<{
		young: number | null;
		young_n: number;
		old: number | null;
		old_n: number;
		mid: number | null;
	}>(
		sql`select
				(avg((deltas->>'pace')::int) filter (where age <= 23))::float8 as young,
				(count(*) filter (where age <= 23))::int as young_n,
				(avg((deltas->>'pace')::int) filter (where age >= 30))::float8 as old,
				(count(*) filter (where age >= 30))::int as old_n,
				(avg((deltas->>'pace')::int) filter (where age between 24 and 29 or age is null))::float8 as mid
			from dugout_game_player_development
			where game_id = ${gameId} and season_no = ${seasonNo}`,
	);
	const fmt = (x: number | null | undefined) =>
		x === null || x === undefined ? "-" : (Number(x) / 10).toFixed(2);
	check(
		pace !== undefined &&
			pace.young !== null &&
			Number(pace.young) > 0 &&
			pace.old !== null &&
			Number(pace.old) < 0,
		`mean pace delta: age <= 23 ${fmt(pace?.young)} (${pace?.young_n ?? 0}), 24-29/unknown ${fmt(pace?.mid)}, >= 30 ${fmt(pace?.old)} (${pace?.old_n ?? 0})`,
	);
}

/** Mid-ranks (1 = smallest, ties share their mean) of `xs`, in the order of `xs`. */
function midRanks(xs: number[]): number[] {
	const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
	const ranks = new Array<number>(xs.length).fill(0);
	let i = 0;
	while (i < order.length) {
		let j = i;
		while (j + 1 < order.length && order[j + 1]?.x === order[i]?.x) j++;
		for (let k = i; k <= j; k++) {
			const o = order[k];
			if (o) ranks[o.i] = (i + j) / 2 + 1;
		}
		i = j + 1;
	}
	return ranks;
}

/** Spearman's rho (Pearson on mid-ranks); 0 when either side is constant or n < 2. */
function spearman(xs: number[], ys: number[]): number {
	const rx = midRanks(xs);
	const ry = midRanks(ys);
	const n = rx.length;
	if (n < 2) return 0;
	const mx = rx.reduce((a, b) => a + b, 0) / n;
	const my = ry.reduce((a, b) => a + b, 0) / n;
	let sxy = 0;
	let sxx = 0;
	let syy = 0;
	for (let i = 0; i < n; i++) {
		const dx = (rx[i] ?? 0) - mx;
		const dy = (ry[i] ?? 0) - my;
		sxy += dx * dy;
		sxx += dx * dx;
		syy += dy * dy;
	}
	return sxx === 0 || syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
}

/** Gate of the weighted Spearman correlation of the development offset with strength. */
const OFFSET_CORRELATION_MAX = 0.25;

/**
 * The development coach offset of season `seasonNo`: one stored value per club, equal to an
 * independent SQL recomputation (points before every step by window sums over the ledger minus the
 * paid training sessions and plus the net of the transfers up to that step, a session or a transfer
 * of step p being paid before its matches; Elo and
 * squad part of the expected score, mid-rank of the season result in the league), mean 0 per
 * league, and no systematic link with the coach's points at the start of the season nor with the
 * squad's mean overall (weighted Spearman per league, |sum n rho / sum n| <= 0.25).
 */
async function checkCoachOffsets(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const weight = sql.raw(
		`case l.tier ${Object.entries(COACH_POINTS.tierWeights)
			.map(([t, w]) => `when ${Number(t)} then ${Number(w)}::float8`)
			.join(" ")} end`,
	);
	const rs = COACH_POINTS.rankShare;
	const scale = COACH_POINTS.seedScale * COACH_POINTS.countryWeight;
	const coachMax = DEVELOPMENT_MODEL.coachMax;
	const computed = await db.execute<{
		coach_id: number;
		club_id: number;
		is_human: boolean;
		league: number;
		p0: number;
		r: number;
		rnk: number;
		n: number;
		offset: number;
	}>(
		sql`with start as (
				select h.id as coach_id, h.club_id, h.is_human,
					greatest(0, h.seed_points
						+ coalesce((select sum(m.delta) from dugout_game_coach_match m
							where m.game_id = h.game_id and m.coach_id = h.id
								and m.season_no < ${seasonNo}), 0)
						+ coalesce((select sum(b.goal_delta + b.move_delta + b.cup_delta + b.scorer_delta)
							from dugout_game_coach_season b
							where b.game_id = h.game_id and b.coach_id = h.id
								and b.season_no < ${seasonNo}), 0)
						- coalesce((select sum(t.cost) from dugout_game_training_session t
							where t.game_id = h.game_id and t.coach_id = h.id
								and t.season_no < ${seasonNo}), 0)
						+ ${transferNet(gameId, sql`h.id`, sql`and x.season_no < ${seasonNo}`)})::float8 as p0
				from dugout_game_coach h where h.game_id = ${gameId}
			), league as (
				select distinct f.home_club_id as club_id, gc.competition_season_id as league, gc.tier
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
			), ledger as (
				select m.fixture_id, m.coach_id, m.club_id, m.step, m.expected::float8 as expected,
					m.score::float8 as score,
					greatest(0, st.p0 + coalesce(sum(m.delta) over (
						partition by m.coach_id order by m.step
						rows between unbounded preceding and 1 preceding), 0)
						- coalesce((select sum(t.cost) from dugout_game_training_session t
							where t.game_id = m.game_id and t.season_no = m.season_no
								and t.coach_id = m.coach_id and t.step <= m.step), 0)
						+ ${transferNet(gameId, sql`m.coach_id`, sql`and x.season_no = m.season_no and x.position <= m.step`)})::float8 as before
				from dugout_game_coach_match m
				join start st on st.coach_id = m.coach_id
				where m.game_id = ${gameId} and m.season_no = ${seasonNo}
			), result as (
				-- Per club: the league rows played for it, by whichever coach.
				select a.club_id,
					sum(a.score - (a.expected - ${rs}::float8 / (1 + power(10::float8,
						-(a.before - o.before) / (${scale}::float8 * ${weight}))))
						/ (1 - ${rs}::float8)) as r
				from ledger a
				join ledger o on o.fixture_id = a.fixture_id and o.coach_id <> a.coach_id
				join league l on l.club_id = a.club_id
				-- By the competition: Spain plays off at a position where England has its last league match.
				join dugout_fixture lf on lf.id = a.fixture_id and lf.competition_season_id = l.league
				group by a.club_id
			), seat as (
				-- Every club of a league with its current coach.
				select st.coach_id, l.club_id, st.is_human, st.p0, l.league,
					coalesce(r.r, 0)::float8 as r
				from league l
				join start st on st.club_id = l.club_id
				left join result r on r.club_id = l.club_id
			), ranked as (
				select seat.*,
					rank() over (partition by league order by r)::float8
						+ (count(*) over (partition by league, r) - 1) / 2.0 as rnk,
					count(*) over (partition by league)::int as n
				from seat
			)
			select coach_id, club_id, is_human, league, p0, r, rnk::float8 as rnk, n,
				(case when n = 1 then 0
					else ${coachMax}::float8 * (2 * (rnk - 1) / (n - 1) - 1) end)::float8 as offset
			from ranked`,
	);
	const stored = await db.execute<{
		club_id: number;
		values: number;
		offset: number;
		overall: number;
	}>(
		sql`select club_id, count(distinct coach_offset)::int as values,
				min(coach_offset)::float8 as offset, avg(overall_before)::float8 as overall
			from dugout_game_player_development
			where game_id = ${gameId} and season_no = ${seasonNo}
			group by club_id`,
	);
	const byClub = new Map(computed.map((c) => [Number(c.club_id), c]));
	let multi = 0;
	let worst = 0;
	let worstClub: number | null = null;
	for (const st of stored) {
		if (Number(st.values) !== 1) multi++;
		const want = Number(byClub.get(Number(st.club_id))?.offset ?? 0);
		const diff = Math.abs(Number(st.offset) - want);
		if (diff > worst) {
			worst = diff;
			worstClub = Number(st.club_id);
		}
	}
	check(
		stored.length > 0 && multi === 0 && worst <= 1e-5,
		`coach_offset of season ${seasonNo} = SQL recomputation: ${stored.length} clubs, ${multi} with more than one value, max |diff| ${worst.toExponential(2)}${worstClub === null ? "" : ` (club ${worstClub})`}`,
	);

	const storedOf = new Map(stored.map((st) => [Number(st.club_id), st]));
	const leagues = new Map<number, (typeof computed)[number][]>();
	for (const c of computed) {
		const list = leagues.get(Number(c.league)) ?? [];
		list.push(c);
		leagues.set(Number(c.league), list);
	}
	let worstMean = 0;
	let sumN = 0;
	let sumPoints = 0;
	let sumOverall = 0;
	const perLeague: string[] = [];
	for (const [league, list] of [...leagues].sort((a, b) => a[0] - b[0])) {
		const rows = list.flatMap((c) => {
			const st = storedOf.get(Number(c.club_id));
			return st
				? [
						{
							offset: Number(st.offset),
							p0: Number(c.p0),
							overall: Number(st.overall),
						},
					]
				: [];
		});
		const n = rows.length;
		if (n === 0) continue;
		const mean = rows.reduce((a, r) => a + r.offset, 0) / n;
		worstMean = Math.max(worstMean, Math.abs(mean));
		const rhoPoints = spearman(
			rows.map((r) => r.offset),
			rows.map((r) => r.p0),
		);
		const rhoOverall = spearman(
			rows.map((r) => r.offset),
			rows.map((r) => r.overall),
		);
		sumN += n;
		sumPoints += n * rhoPoints;
		sumOverall += n * rhoOverall;
		perLeague.push(
			`${league}: n ${n}, rho points ${rhoPoints.toFixed(3)}, overall ${rhoOverall.toFixed(3)}`,
		);
	}
	check(
		leagues.size > 0 && worstMean <= 1e-5,
		`mean coach_offset per league ~ 0: ${leagues.size} leagues, max |mean| ${worstMean.toExponential(2)}`,
	);
	for (const line of perLeague) console.log(`     rho per league ${line}`);
	const wPoints = sumN === 0 ? 0 : sumPoints / sumN;
	const wOverall = sumN === 0 ? 0 : sumOverall / sumN;
	check(
		sumN > 0 &&
			Math.abs(wPoints) <= OFFSET_CORRELATION_MAX &&
			Math.abs(wOverall) <= OFFSET_CORRELATION_MAX,
		`coach_offset not tied to strength (|weighted Spearman| <= ${OFFSET_CORRELATION_MAX}, ${sumN} clubs): start points ${wPoints.toFixed(3)}, squad overall ${wOverall.toFixed(3)}`,
	);
	const human = computed.find((c) => c.is_human);
	console.log(
		human
			? `     user's coach: offset ${Number(storedOf.get(Number(human.club_id))?.offset ?? Number.NaN).toFixed(3)}, rank ${Number(human.rnk)} of ${human.n} in league ${human.league}, season result r ${Number(human.r).toFixed(3)}, start points ${Number(human.p0).toFixed(2)}`
			: "     user's coach: no league seat",
	);
}

/**
 * After steps of season 2: the start points of season 2 (loadSeasonStartPoints) = points minus the
 * season-2 deltas and bonuses (a cup won in season 2) plus the season-2 paid training costs minus the net of the season-2 transfers of
 * every coach (the earlier-seasons branch: season-1 deltas, bonuses, costs and transfers), and the squad part of the user's last match recovered from
 * the ledger (squadExpected with the points before its step, trophies won before it, sessions and transfers up to that step counted) = P(win) + 0.5 P(draw) of outcomeProbabilities on the kickoff ratings of
 * its setup (the path of pointsInputOf).
 */
async function checkSeasonTwoPoints(db: DbOrTx, check: Check, gameId: number) {
	const seasonNo = 2;
	const start = await loadSeasonStartPoints(db, gameId, seasonNo);
	const now = await db.execute<{ coach_id: number; points: number; d: number }>(
		sql`select h.id as coach_id, h.points::float8 as points,
				coalesce((select sum(m.delta) from dugout_game_coach_match m
					where m.game_id = h.game_id and m.coach_id = h.id
						and m.season_no = ${seasonNo}), 0)::float8
				+ coalesce((select sum(b.goal_delta + b.move_delta + b.cup_delta + b.scorer_delta)
					from dugout_game_coach_season b
					where b.game_id = h.game_id and b.coach_id = h.id
						and b.season_no = ${seasonNo}), 0)::float8
				- coalesce((select sum(t.cost) from dugout_game_training_session t
					where t.game_id = h.game_id and t.coach_id = h.id
						and t.season_no = ${seasonNo}), 0)::float8
				+ ${transferNet(gameId, sql`h.id`, sql`and x.season_no = ${seasonNo}`)}::float8 as d
			from dugout_game_coach h where h.game_id = ${gameId}`,
	);
	let worst = 0;
	let missing = 0;
	for (const r of now) {
		const s = start.get(Number(r.coach_id));
		if (s === undefined) {
			missing++;
			continue;
		}
		worst = Math.max(worst, Math.abs(Number(r.points) - Number(r.d) - s));
	}
	check(
		now.length > 0 && missing === 0 && worst <= 1e-9,
		`start points of season 2 = points - season-2 deltas and bonuses + season-2 training costs - net of the season-2 transfers: ${now.length} coaches, ${missing} missing, max |diff| ${worst.toExponential(2)}`,
	);

	const [idle] = await db.execute<{ club_id: number | null; matches: number }>(
		sql`select h.club_id, (select count(*) from dugout_game_coach_match m
				where m.game_id = h.game_id and m.coach_id = h.id
					and m.season_no = ${seasonNo})::int as matches
			from dugout_game_coach h where h.game_id = ${gameId} and h.is_human`,
	);
	if (idle?.club_id === null && idle.matches === 0) {
		console.log(
			"skipped squadExpected of the user's last match of season 2: sacked in the summer, no match",
		);
		return;
	}
	const [live] = await db
		.select()
		.from(schema.gameLiveMatch)
		.where(eq(schema.gameLiveMatch.gameId, gameId));
	if (!live || live.seasonNo !== seasonNo || live.status !== "finished") {
		check(false, "user's last match of season 2: no finished live row");
		return;
	}
	const rows = await db.execute<{
		coach_id: number;
		is_human: boolean;
		step: number;
		expected: number;
	}>(
		sql`select m.coach_id, h.is_human, m.step, m.expected::float8 as expected
			from dugout_game_coach_match m
			join dugout_game_coach h on h.id = m.coach_id
			where m.game_id = ${gameId} and m.season_no = ${seasonNo}
				and m.fixture_id = ${live.fixtureId}`,
	);
	const own = rows.find((r) => r.is_human);
	const other = rows.find((r) => !r.is_human);
	// The tier the match was weighted with: its competition's, for a cup match the higher tier of
	// the two clubs' leagues.
	const [tierRow] = await db.execute<{ tier: number }>(
		sql`select case when gc.stage = 'cup' then (
					select min(l.tier) from dugout_game_competition l
					join dugout_fixture lf on lf.competition_season_id = l.competition_season_id
					where l.game_id = gc.game_id and l.season_no = gc.season_no and l.stage = 'league'
						and (lf.home_club_id in (f.home_club_id, f.away_club_id)
							or lf.away_club_id in (f.home_club_id, f.away_club_id))
				) else gc.tier end as tier
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and f.id = ${live.fixtureId}`,
	);
	const model = live.setup.matchModel;
	if (!own || !other || !tierRow || !model || !live.setup.userSide) {
		check(
			false,
			`user's last match of season 2 (fixture ${live.fixtureId}): ledger rows ${rows.length}, tier ${tierRow?.tier ?? "-"}, model ${model ? "yes" : "no"}`,
		);
		return;
	}
	const finals = (await loadCupFinals(db, gameId, seasonNo)).filter(
		(f) => cupFinalWinner(f) !== null,
	);
	/** The trophy bonuses of the finals he won before that match: paid in the write of the final. */
	const trophiesBefore = async (coachId: number) => {
		let sum = 0;
		for (const f of finals) {
			const [led] = await db.execute<{ tier: number }>(
				sql`select (select gc.tier from dugout_game_competition gc
						join dugout_fixture lf on lf.competition_season_id = gc.competition_season_id
						where gc.game_id = m.game_id and gc.season_no = m.season_no
							and gc.stage = 'league' and lf.home_club_id = m.club_id limit 1) as tier
					from dugout_game_coach_match m
					where m.game_id = ${gameId} and m.season_no = ${seasonNo}
						and m.fixture_id = ${f.fixtureId} and m.coach_id = ${coachId}
						and m.club_id = ${cupFinalWinner(f)} and m.step < ${Number(own.step)}`,
			);
			if (led) sum += cupBonus(led.tier, f.cup);
		}
		return sum;
	};
	const before = async (coachId: number) => {
		const [r] = await db.execute<{ d: number }>(
			sql`select coalesce((select sum(delta) from dugout_game_coach_match
					where game_id = ${gameId} and season_no = ${seasonNo} and coach_id = ${coachId}
						and step < ${Number(own.step)}), 0)::float8
				- coalesce((select sum(cost) from dugout_game_training_session
					where game_id = ${gameId} and season_no = ${seasonNo} and coach_id = ${coachId}
						and step <= ${Number(own.step)}), 0)::float8
				+ ${transferNet(gameId, sql`${coachId}::int`, sql`and x.season_no = ${seasonNo} and x.position <= ${Number(own.step)}`)}::float8 as d`,
		);
		return Math.max(
			0,
			(start.get(coachId) ?? 0) +
				Number(r?.d ?? 0) +
				(await trophiesBefore(coachId)),
		);
	};
	const recovered = squadExpected({
		expected: Number(own.expected),
		points: await before(Number(own.coach_id)),
		opponentPoints: await before(Number(other.coach_id)),
		tier: Number(tierRow.tier),
	});
	const ratings = kickoffRatings(live.setup);
	const p = outcomeProbabilities(ratings.home, ratings.away, model);
	const direct =
		live.setup.userSide === "home"
			? p.home + 0.5 * p.draw
			: p.away + 0.5 * p.draw;
	const diff = Math.abs(recovered - direct);
	check(
		diff <= 1e-9,
		`squadExpected of the user's last match of season 2 (fixture ${live.fixtureId}, step ${own.step}) = outcomeProbabilities on the kickoff ratings: ${recovered.toFixed(6)} vs ${direct.toFixed(6)}, |diff| ${diff.toExponential(2)}`,
	);
}

/**
 * Plays the play-off final (CALENDAR.PLAYOFF_POSITIONS.final) once more after the game moved to
 * the season end: playStageInDb expecting the final and, when the user played the final, finishInTx on his finished row put back to live (through
 * writeStep, whose position guard throws). Both must give `roundMoved` and change neither the
 * attributes, the development history, the transfers nor the players' clubs.
 */
async function checkRepeatedSeasonEnd(
	db: Db,
	check: Check,
	gameId: number,
	seasonNo: number,
	seed: number,
) {
	const digest = async () =>
		`${await developmentDigest(db, gameId)}, ${await transfersAndClubs(db, gameId)}`;
	const before = await digest();
	const outcomes: string[] = [];
	try {
		await playStageInDb(
			db,
			gameId,
			seed,
			{ seasonNo, round: CALENDAR.PLAYOFF_POSITIONS.final },
			RUN_HOOKS,
		);
		outcomes.push("stage: no error");
	} catch (e) {
		if (!(e instanceof AppError)) throw e;
		outcomes.push(`stage: ${e.code}`);
	}
	const [row] = await db
		.select({ round: schema.gameLiveMatch.round })
		.from(schema.gameLiveMatch)
		.where(
			sql`${schema.gameLiveMatch.gameId} = ${gameId}
				and ${schema.gameLiveMatch.seasonNo} = ${seasonNo}
				and ${schema.gameLiveMatch.status} = 'finished'`,
		);
	if (row?.round === CALENDAR.PLAYOFF_POSITIONS.final) {
		try {
			await db.transaction(async (tx) => {
				await tx
					.update(schema.gameLiveMatch)
					.set({ status: "live" })
					.where(eq(schema.gameLiveMatch.gameId, gameId));
				await finishInTx(tx, gameId, RUN_HOOKS);
			});
			outcomes.push("finish: no error");
		} catch (e) {
			if (!(e instanceof AppError)) throw e;
			outcomes.push(`finish: ${e.code}`);
		}
	}
	const after = await digest();
	check(
		outcomes.every((o) => o.endsWith(": roundMoved")) && before === after,
		`repeated write of step ${CALENDAR.PLAYOFF_POSITIONS.final}: ${outcomes.join(", ")}; ${after}${before === after ? "" : ` (before: ${before})`}`,
	);
}

/**
 * The human's half season abroad, at the end of season 1 (--abroad): his club is in ABROAD, every
 * match of its league and all its own matches since the winter are played and in his ledger, his season row is
 * evaluated, he bought training there, and the inbox shows him the draws of the cup there and none of
 * England of the time after he left.
 */
async function checkAbroad(
	db: DbOrTx,
	check: Check,
	gameId: number,
	training: TrainingLog,
) {
	const [r] = await db.execute<{
		club_id: number;
		league_api_id: number;
		from_position: number;
		outcome: GoalOutcome | null;
		final_place: number | null;
		open: number;
		own: number;
		coached: number;
		last_step: number | null;
	}>(
		sql`with human as (
				select h.id, h.club_id, s.from_position, cs.league_api_id, cs.id as competition
				from dugout_game_coach h
				join dugout_game_coach_spell s on s.coach_id = h.id and s.to_season is null
				join dugout_game_competition gc on gc.game_id = h.game_id and gc.season_no = 1
					and gc.stage = 'league'
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where h.game_id = ${gameId} and h.is_human and exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = cs.id and f.home_club_id = h.club_id)
			), played as (
				select distinct m.fixture_id, m.step from dugout_game_coach_match m, human
				where m.game_id = ${gameId} and m.season_no = 1 and m.club_id = human.club_id
					and m.step >= human.from_position
			)
			select human.club_id, human.league_api_id, human.from_position, cs.outcome, cs.final_place,
				(select count(*) from dugout_fixture f
					where f.competition_season_id = human.competition and not exists (
						select 1 from dugout_game_result r where r.game_id = ${gameId}
							and r.season_no = 1 and r.fixture_id = f.id))::int as open,
				(select count(*) from played)::int as own,
				(select count(*) from played join dugout_game_coach_match m
					on m.game_id = ${gameId} and m.season_no = 1 and m.fixture_id = played.fixture_id
						and m.coach_id = human.id)::int as coached,
				(select max(step) from played)::int as last_step
			from human
			left join dugout_game_coach_season cs on cs.game_id = ${gameId} and cs.season_no = 1
				and cs.coach_id = human.id and cs.club_id = human.club_id and cs.left_position is null`,
	);
	const country =
		r === undefined ? undefined : careerLeagueOf(r.league_api_id).country;
	check(
		r !== undefined &&
			country === ABROAD &&
			r.open === 0 &&
			r.own > 0 &&
			r.coached === r.own &&
			(r.last_step ?? 0) >=
				CALENDAR.positionOfLeagueStep(lastLeagueStepOf(ABROAD)) &&
			r.outcome !== null &&
			r.final_place !== null,
		`--abroad: club ${r?.club_id ?? "none"} of ${country ?? "?"} (league ${r?.league_api_id ?? "?"}) from position ${r?.from_position ?? "?"}: ${r?.open ?? "?"} league matches not played, ${r?.coached ?? "?"} of its ${r?.own ?? "?"} matches in his ledger, the last at ${r?.last_step ?? "?"}; place ${r?.final_place ?? "-"}, goal ${r?.outcome ?? "not evaluated"}`,
	);
	const sessions = training.perCountry.get(ABROAD) ?? 0;
	check(
		sessions > 0,
		`--abroad: ${sessions} paid training sessions at the club in ${ABROAD}`,
	);
	// The Copa rounds drawn since then, the second leg of the semi-finals has no draw.
	const from = r?.from_position ?? 0;
	const shown = (await loadInbox(db, gameId)).flatMap((m) => {
		if (m.kind !== "cupDraw" || m.position < from) return [];
		const { cup, round } = m.params as { cup: CupId; round: number };
		return [{ cup, round }];
	});
	const abroadRounds = shown.filter((m) => CUP_DEFS[m.cup].country === ABROAD);
	const drawn = COPA_FIXTURES.map((_, i) => i + 1).filter(
		(round) =>
			round !== COPA_RULES.secondLeg &&
			CALENDAR.cupDrawPosition(COPA_DEL_REY_ID, round) >= from,
	);
	check(
		abroadRounds.length === shown.length &&
			abroadRounds
				.map((m) => m.round)
				.sort((a, b) => a - b)
				.join() === drawn.join(),
		`--abroad: ${shown.length - abroadRounds.length} cup draws of ${START_COUNTRY} shown since he works in ${ABROAD}, Copa del Rey rounds ${abroadRounds.map((m) => m.round).join(",") || "none"} (expected ${drawn.join(",")})`,
	);
}

/** What the human's paid training did in the run (trainHuman), checked by checkTraining. */
type TrainingLog = {
	/** Sessions bought. */
	sessions: number;
	/** Sessions bought per season (the smoke's own count, to expect trainingLimit). */
	perSeason: Map<number, number>;
	/** Sessions bought per country of his club. */
	perCountry: Map<CareerCountry, number>;
	/** The human bought the season's last allowed session and tried again right after it. */
	reachedLimit: boolean;
	/** Season and league step of the last one. */
	last: string | null;
	/** Refusals by code, all of them expected. */
	refused: Map<AppErrorCode, number>;
	/** Attempts with another outcome than expected, and purchases with wrong effects. */
	wrong: string[];
	probed: boolean;
	ms: number[];
};

/** One purchase in its own transaction; the error code, or null when it was sold. */
async function payTraining(
	db: Db,
	gameId: number,
	at: GamePosition,
	choice: TrainingChoice,
) {
	try {
		const session = await db.transaction((tx) =>
			payTrainingInTx(tx, gameId, at, choice),
		);
		return { session, code: null };
	} catch (e) {
		if (!(e instanceof AppError)) throw e;
		return { session: null, code: e.code };
	}
}

/** A purchase that must be refused with `code` (the ledger count is compared in checkTraining). */
async function expectRefusal(
	db: Db,
	gameId: number,
	log: TrainingLog,
	code: AppErrorCode,
	at: GamePosition,
	choice: TrainingChoice = { kind: "team", area: "physical" },
) {
	const got = (await payTraining(db, gameId, at, choice)).code;
	if (got === code) log.refused.set(code, (log.refused.get(code) ?? 0) + 1);
	else {
		log.wrong.push(
			`season ${at.seasonNo} position ${at.round}: ${got ?? "sold"} instead of ${code}`,
		);
	}
}

/**
 * The human's paid training before the matches of position `at`: what must happen is worked out
 * here from his club, the calendar, his last session and his points (unemployed, trainingClosed,
 * trainingLimit (his own count of the season), trainingUsed, trainingTooExpensive, else a sale), then tried. A sale takes the price off his
 * points, leaves the injured out for at least the matches drawn, and a second one in the same
 * league step gives trainingUsed. Kinds alternate and areas rotate. The first sale is preceded by
 * purchases with a bad player (badTraining) and a moved position (roundMoved).
 */
async function trainHuman(
	db: Db,
	gameId: number,
	log: TrainingLog,
	at: GamePosition,
) {
	const load = async () => {
		const [h] = await db.execute<{
			club_id: number | null;
			points: number;
			league: number | null;
		}>(
			sql`select h.club_id, h.points, (
					select cs.league_api_id from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					where gc.game_id = h.game_id and gc.season_no = ${at.seasonNo}
						and gc.stage = 'league' and f.home_club_id = h.club_id
					limit 1) as league
				from dugout_game_coach h where h.game_id = ${gameId} and h.is_human`,
		);
		if (!h) throw new Error("no human coach");
		return { ...h, points: Number(h.points) };
	};
	const { club_id: clubId, points, league } = await load();
	if (clubId === null || league === null) {
		return expectRefusal(db, gameId, log, "unemployed", at);
	}
	const { tier, country } = careerLeagueOf(league);
	const leagueStep = CALENDAR.upcomingLeagueStep(at.round);
	if (leagueStep > lastLeagueStepOf(country)) {
		return expectRefusal(db, gameId, log, "trainingClosed", at);
	}
	const key = `${at.seasonNo}/${leagueStep}`;
	if (
		(log.perSeason.get(at.seasonNo) ?? 0) >= PAID_TRAINING.maxSessionsPerSeason
	) {
		return expectRefusal(db, gameId, log, "trainingLimit", at);
	}
	if (log.last === key) {
		return expectRefusal(db, gameId, log, "trainingUsed", at);
	}
	const price = sessionPrice(tier);
	if (points < price) {
		return expectRefusal(db, gameId, log, "trainingTooExpensive", at);
	}

	const squads = await loadGameSquads(db, gameId);
	const squad = squads.get(clubId) ?? [];
	const states = await loadPlayerStates(
		db,
		gameId,
		squad.map((p) => p.playerId),
	);
	if (!log.probed) {
		log.probed = true;
		const outfield = squad.find((p) => p.position !== "Goalkeeper");
		const foreign = [...squads].find(([club]) => club !== clubId)?.[1][0];
		if (!outfield || !foreign) throw new Error("no players to probe with");
		for (const [area, player] of [
			["goalkeeping", outfield],
			["physical", foreign],
		] as const) {
			await expectRefusal(db, gameId, log, "badTraining", at, {
				kind: "individual",
				area,
				playerId: player.playerId,
			});
		}
		await expectRefusal(db, gameId, log, "roundMoved", {
			...at,
			round: at.round + 1,
		});
	}
	const wanted = TRAINING_AREAS[log.sessions % TRAINING_AREAS.length];
	if (!wanted) throw new Error("no training area");
	// The only goalkeeper may be injured: then everybody trains.
	const area =
		trainees(squad, states, { kind: "team", area: wanted }).length > 0
			? wanted
			: "physical";
	const best = trainees(squad, states, { kind: "team", area }).sort(
		(a, b) => b.overall - a.overall || a.playerId - b.playerId,
	)[0];
	if (!best) throw new Error("nobody to train");
	const choice: TrainingChoice =
		log.sessions % 2 === 0
			? { kind: "team", area }
			: { kind: "individual", area, playerId: best.playerId };
	const t0 = performance.now();
	const { session, code } = await payTraining(db, gameId, at, choice);
	log.ms.push(performance.now() - t0);
	const label = `season ${at.seasonNo} position ${at.round}`;
	if (session === null) {
		log.wrong.push(`${label}: ${code} instead of a sale`);
		return;
	}
	log.sessions++;
	log.perCountry.set(country, (log.perCountry.get(country) ?? 0) + 1);
	log.last = key;
	const bought = (log.perSeason.get(at.seasonNo) ?? 0) + 1;
	log.perSeason.set(at.seasonNo, bought);
	const paid = points - (await load()).points;
	if (Math.abs(paid - price) > 1e-6) {
		log.wrong.push(`${label}: points fell by ${paid}, price ${price}`);
	}
	const after = await loadPlayerStates(
		db,
		gameId,
		session.injuries.map((i) => i.playerId),
	);
	for (const i of session.injuries) {
		if ((after.get(i.playerId)?.injuredFor ?? 0) < i.matches) {
			log.wrong.push(`${label}: injury of player ${i.playerId} not stored`);
		}
	}
	// The repeat in the same league step: the limit comes before "already trained".
	if (bought >= PAID_TRAINING.maxSessionsPerSeason) {
		log.reachedLimit = true;
		await expectRefusal(db, gameId, log, "trainingLimit", at, choice);
	} else {
		await expectRefusal(db, gameId, log, "trainingUsed", at, choice);
	}
}

/**
 * The paid training ledger of the whole run: at most one session per coach and league step and
 * PAID_TRAINING.maxSessionsPerSeason per coach and season, every
 * cost = sessionPrice of the league tier of the session's club, the league step = the one its
 * position belongs to, no injury in an individual session; sessions of AI coaches exist, and those
 * of the human are the ones trainHuman bought (`needHuman`: at least one), every attempt ending as
 * expected. `mustRefuse` = the refusals the run has to have seen.
 */
async function checkTraining(
	db: DbOrTx,
	check: Check,
	gameId: number,
	log: TrainingLog,
	needHuman: boolean,
	mustRefuse: AppErrorCode[],
) {
	const rows = await db.execute<{
		season_no: number;
		league_step: number;
		step: number;
		coach_id: number;
		is_human: boolean;
		kind: string;
		cost: number;
		injuries: number;
		gains: number;
		tier: number | null;
	}>(
		sql`select t.season_no, t.league_step, t.step, t.coach_id, h.is_human, t.kind, t.cost,
				jsonb_array_length(t.injuries) as injuries, jsonb_array_length(t.gains) as gains,
				(select gc.tier from dugout_game_competition gc
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					where gc.game_id = t.game_id and gc.season_no = t.season_no
						and gc.stage = 'league' and f.home_club_id = t.club_id
					limit 1) as tier
			from dugout_game_training_session t
			join dugout_game_coach h on h.id = t.coach_id
			where t.game_id = ${gameId}`,
	);
	const keys = new Set(
		rows.map((r) => `${r.season_no}/${r.league_step}/${r.coach_id}`),
	);
	const perCoachSeason = new Map<string, number>();
	for (const r of rows) {
		const k = `${r.season_no}/${r.coach_id}`;
		perCoachSeason.set(k, (perCoachSeason.get(k) ?? 0) + 1);
	}
	const overLimit = [...perCoachSeason.values()].filter(
		(n) => n > PAID_TRAINING.maxSessionsPerSeason,
	).length;
	const mostOf = (human: boolean) =>
		Math.max(
			0,
			...rows
				.filter((r) => r.is_human === human)
				.map((r) => perCoachSeason.get(`${r.season_no}/${r.coach_id}`) ?? 0),
		);
	const badCost = rows.filter(
		(r) =>
			r.tier === null ||
			Math.abs(Number(r.cost) - sessionPrice(r.tier)) > 1e-12,
	).length;
	const badStep = rows.filter(
		(r) => CALENDAR.upcomingLeagueStep(r.step) !== r.league_step,
	).length;
	const badInjury = rows.filter(
		(r) => r.kind === "individual" && r.injuries > 0,
	).length;
	check(
		rows.length > 0 &&
			keys.size === rows.length &&
			overLimit === 0 &&
			badCost === 0 &&
			badStep === 0 &&
			badInjury === 0,
		`paid training ledger: ${rows.length} sessions, ${rows.length - keys.size} beyond one per coach and league step, ${overLimit} coach seasons over ${PAID_TRAINING.maxSessionsPerSeason} sessions (most in a season: human ${mostOf(true)}, AI ${mostOf(false)}), ${badCost} with a cost other than the price of the club's tier, ${badStep} at a position of another league step, ${badInjury} individual ones with an injury`,
	);
	const human = rows.filter((r) => r.is_human);
	const ai = rows.filter((r) => !r.is_human);
	const total = (xs: typeof human, key: "cost" | "gains" | "injuries") =>
		xs.reduce((a, r) => a + Number(r[key]), 0);
	const perTier = [1, 2, 3, 4, 5]
		.map((t) => `${t}: ${ai.filter((r) => r.tier === t).length}`)
		.join(", ");
	check(
		ai.length > 0 &&
			human.length === log.sessions &&
			(human.length > 0 || !needHuman),
		`paid sessions: human ${human.length} (bought ${log.sessions}; ${human.filter((r) => r.kind === "team").length} team, cost ${total(human, "cost").toFixed(2)}, ${total(human, "gains")} gains, ${total(human, "injuries")} injuries, max ${Math.max(0, ...log.ms).toFixed(0)} ms), AI ${ai.length} (per tier ${perTier}; ${total(ai, "gains")} gains, ${total(ai, "injuries")} injuries)`,
	);
	const missing = mustRefuse.filter((c) => !log.refused.has(c));
	check(
		log.wrong.length === 0 && missing.length === 0,
		`human purchases end as expected: ${log.wrong.length} wrong${log.wrong.length > 0 ? ` (${log.wrong.slice(0, 3).join("; ")})` : ""}; refused ${[...log.refused].map(([c, n]) => `${c} ${n}`).join(", ") || "-"}${missing.length > 0 ? `; never seen: ${missing.join(", ")}` : ""}`,
	);
}

/**
 * The rules of the transfers (FR-032) as this script checks them, written out on purpose instead of
 * read from src/engine/transfers.ts: a change of the rules must be made here too.
 */
const TRANSFER_RULES = {
	/** Points of one stake (base 200 x tier weight) by tier. */
	stake: { 1: 200, 2: 60, 3: 20, 4: 2, 5: 0.2 } as Record<number, number>,
	/** Stakes per overall point above the floor, and the lowest price in stakes. */
	perPoint: 0.3,
	minStakes: 0.5,
	/** Share of what a player up to this age still misses to his potential that counts in the price. */
	potentialShare: 0.5,
	potentialMaxAge: 23,
	/** Share of the value the seller gets. */
	sellerShare: 0.95,
	/** Purchases, and separately sales, of a club in a window. */
	limit: { summer: 3, winter: 1 },
	/** Oldest player an AI coach buys, and the stakes he keeps after paying. */
	maxAge: 31,
	reserveStakes: 3,
	/** Squad sizes and the fewest players of a position after a move. */
	squadMin: 20,
	squadMax: 60,
	positions: { Goalkeeper: 2, Defender: 6, Midfielder: 6, Attacker: 3 },
	/** The floor of a tier: this share of the overalls of the best elevens of its clubs, of every country, is below it. */
	floorShare: 0.1,
	/** What keeping a player who asks to leave costs, as a share of his value in the user's league. */
	keepShare: [0.15, 0.4],
	/** Nobody asks to leave before this season (more than 3 seasons at the club), unless forced. */
	requestsFromSeason: 4,
} as const;

type TransferLedgerRow = {
	season_no: number;
	window: "summer" | "winter";
	seq: number;
	position: number;
	player_id: number;
	from_club_id: number;
	to_club_id: number;
	seller_coach_id: number;
	buyer_coach_id: number;
	price: number;
	income: number;
	overall: number;
	potential: number | null;
	age: number | null;
	buyer_tier: number;
	seller_tier: number;
	buyer_floor: number;
	seller_floor: number;
};

/** The transfers of a game in the order they were made (summer opens a season, winter follows). */
const loadTransferLedger = (db: DbOrTx, gameId: number) =>
	db.execute<TransferLedgerRow>(
		sql`select season_no, "window" as window, seq, position, player_id, from_club_id, to_club_id,
				seller_coach_id, buyer_coach_id, price, income, overall, potential, age, buyer_tier,
				seller_tier, buyer_floor, seller_floor
			from dugout_game_transfer where game_id = ${gameId}
			order by season_no, position, seq`,
	);

/** Price and income of a ledger row, from its overall, potential, age, tiers and floors alone. */
function transferTerms(
	t: Pick<
		TransferLedgerRow,
		| "overall"
		| "potential"
		| "age"
		| "buyer_tier"
		| "seller_tier"
		| "buyer_floor"
		| "seller_floor"
	>,
): {
	price: number;
	income: number;
} {
	const R = TRANSFER_RULES;
	// Unknown age counts as 27, i.e. factor 1.
	const age = t.age ?? 27;
	const factor =
		age < 24 ? 1.2 : age < 30 ? 1 : age < 32 ? 0.75 : age < 34 ? 0.5 : 0.3;
	const missing =
		t.potential !== null && age <= R.potentialMaxAge
			? Math.max(0, t.potential - t.overall)
			: 0;
	const overall = t.overall + R.potentialShare * missing;
	const worth = (tier: number, floor: number) =>
		(R.stake[tier] ?? Number.NaN) *
		Math.max(R.minStakes, R.perPoint * factor * (overall - floor));
	const price =
		t.buyer_tier < t.seller_tier
			? worth(t.buyer_tier, t.buyer_floor)
			: worth(t.seller_tier, t.seller_floor);
	const income =
		overall > t.seller_floor
			? R.sellerShare * Math.min(price, worth(t.seller_tier, t.seller_floor))
			: 0;
	return { price, income };
}

/**
 * The floor of every tier by the rules written here, from the best elevens of its clubs of every
 * market country; `formationOf` is the stored formation of a club's coach.
 */
function tierFloors(
	leagues: ReadonlyMap<number, CareerLeague>,
	squads: ReadonlyMap<number, readonly PlayerAttributes[]>,
	formationOf: (clubId: number) => string | undefined,
): Map<number, number> {
	const overalls = new Map<number, number[]>();
	for (const [clubId, { tier, country }] of leagues) {
		if (!isMarketCountry(country)) continue;
		const { formation } = coachTactic(formationOf(clubId) ?? "");
		const list = overalls.get(tier) ?? [];
		overalls.set(tier, list);
		for (const { player } of bestElevenFor(
			[...(squads.get(clubId) ?? [])],
			formation,
		)) {
			if (player) list.push(player.overall);
		}
	}
	return new Map(
		[...overalls].map(([tier, list]) => {
			const sorted = list.sort((a, b) => a - b);
			return [
				tier,
				sorted[Math.floor(sorted.length * TRANSFER_RULES.floorShare)] ??
					Number.NaN,
			];
		}),
	);
}

/**
 * "from -> to" of the transfers between clubs of two countries, and how many of the rows have a club
 * outside the leagues of the career.
 */
function borderCrossings(
	leagues: ReadonlyMap<number, CareerLeague>,
	transfers: readonly TransferLedgerRow[],
): { crossings: string[]; unknown: number } {
	const crossings: string[] = [];
	let unknown = 0;
	for (const t of transfers) {
		const from = leagues.get(t.from_club_id)?.country;
		const to = leagues.get(t.to_club_id)?.country;
		if (from === undefined || to === undefined) unknown++;
		else if (from !== to) crossings.push(`${from} -> ${to}`);
	}
	return { crossings, unknown };
}

/** "n (a x, b y)": how many texts, and how many of each. */
const tally = (xs: readonly string[]) =>
	`${xs.length}${xs.length === 0 ? "" : ` (${[...new Set(xs)].map((x) => `${x} ${xs.filter((y) => y === x).length}`).join(", ")})`}`;

/** Whether the clubs of these leagues are of more than one country. */
const ofSeveralCountries = (leagues: ReadonlyMap<number, CareerLeague>) =>
	new Set([...leagues.values()].map((l) => l.country)).size > 1;

/** Current club of every player of the game's world. */
async function playerClubs(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, number>> {
	const rows = await db.execute<{ player_id: number; club_id: number }>(
		sql`select player_id, club_id from dugout_game_player_attributes where game_id = ${gameId}`,
	);
	return new Map(rows.map((r) => [r.player_id, r.club_id]));
}

/**
 * The academy players of the ledger as they joined: club, start values (integer tenths) and, from the
 * stored row, position.
 */
async function loadJoiners(
	db: DbOrTx,
	gameId: number,
): Promise<PlayerAttributes[]> {
	const rows = await db.execute<{
		player_id: number;
		name: string;
		club_id: number;
		position: PlayerAttributes["position"];
		start_values: Record<string, number>;
	}>(
		sql`select g.player_id, p.name, g.club_id, a.position, g.start_values
			from dugout_game_generation g
			join dugout_player p on p.id = g.player_id
			join dugout_game_player_attributes a on a.game_id = g.game_id
				and a.player_id = g.player_id
			where g.game_id = ${gameId} and g.kind = 'joined'`,
	);
	return rows.map((r) => {
		const values = Object.fromEntries(
			Object.entries(r.start_values).map(([id, tenths]) => [id, tenths / 10]),
		) as PlayerAttributeValues;
		return {
			playerId: r.player_id,
			name: r.name,
			clubId: r.club_id,
			position: r.position,
			minutes: 0,
			...aggregateAttributes(values, r.position),
			values,
			heightCm: null,
		};
	});
}

/**
 * Applies transfers in order to a player -> club map. Returns the moves whose player was not at the
 * club he left.
 */
function applyTransfers(
	clubs: Map<number, number>,
	transfers: readonly TransferLedgerRow[],
): number {
	let broken = 0;
	for (const t of transfers) {
		if (clubs.get(t.player_id) !== t.from_club_id) broken++;
		clubs.set(t.player_id, t.to_club_id);
	}
	return broken;
}

/**
 * The transfer window that has just run (before the human decides on his offers and before anything
 * else changes the world): the number of moves it reported = its ledger rows, at its position; the
 * buyer and the seller are the AI coaches who hold the two clubs, never the human; overall, age and
 * tiers of the rows = the player's stored overall, his full years on 1 July (an unknown birth date
 * counts as 1997-07-01) and the season's leagues; both clubs of a move are in a league of the
 * career, of one country or of two (counted and printed); the floors of every row = those of the
 * two clubs' tiers, worked out here from the squads of all countries before the window; nobody
 * injured or too old moved; every player is at his new club; squads within the bounds (a sale
 * leaves the least number, a purchase the most); every buyer still has the reserve, so no balance
 * fell below zero.
 */
async function checkTransferWindow(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	window: "summer" | "winter",
	position: number,
	reported: number,
): Promise<string> {
	const R = TRANSFER_RULES;
	const label = `season ${seasonNo} ${window} transfers`;
	const rows = (await loadTransferLedger(db, gameId)).filter(
		(t) => t.season_no === seasonNo && t.window === window,
	);
	const coaches = await db.execute<{
		id: number;
		club_id: number | null;
		is_human: boolean;
		points: number;
		formation: string;
	}>(
		sql`select id, club_id, is_human, points, formation from dugout_game_coach
			where game_id = ${gameId}`,
	);
	const coachOf = new Map(coaches.map((c) => [c.club_id, c]));
	const seatWrong = rows.filter((t) =>
		(
			[
				[t.from_club_id, t.seller_coach_id],
				[t.to_club_id, t.buyer_coach_id],
			] as const
		).some(([club, coach]) => {
			const seat = coachOf.get(club);
			return seat?.id !== coach || seat.is_human;
		}),
	).length;
	const year = seasonYearOf(seasonNo);
	const facts = await db.execute<{
		player_id: number;
		club_id: number;
		injured_for: number;
		age: number | null;
	}>(
		sql`select a.player_id, a.club_id, coalesce(st.injured_for, 0)::int as injured_for,
				extract(year from age(make_date(${year}::int, 7, 1),
					coalesce(p.birth_date, date '1997-07-01')))::int as age
			from dugout_game_transfer x
			join dugout_game_player_attributes a on a.game_id = x.game_id and a.player_id = x.player_id
			join dugout_player p on p.id = x.player_id
			left join dugout_game_player_state st on st.game_id = x.game_id
				and st.player_id = x.player_id
			where x.game_id = ${gameId} and x.season_no = ${seasonNo} and x."window" = ${window}`,
	);
	const factOf = new Map(facts.map((r) => [r.player_id, r]));
	const squads = await loadGameSquads(db, gameId);
	const playerOf = new Map(
		[...squads.values()].flat().map((p) => [p.playerId, p]),
	);
	const leagues = await loadClubLeagues(db, gameId, seasonNo);
	const factsWrong = rows.filter((t) => {
		const now = factOf.get(t.player_id);
		return (
			now?.club_id !== t.to_club_id ||
			now.injured_for > 0 ||
			now.age !== t.age ||
			(t.age !== null && t.age > R.maxAge) ||
			playerOf.get(t.player_id)?.overall !== t.overall ||
			leagues.get(t.to_club_id)?.tier !== t.buyer_tier ||
			leagues.get(t.from_club_id)?.tier !== t.seller_tier
		);
	}).length;
	const { crossings, unknown } = borderCrossings(leagues, rows);
	// The squads before the window: a player moves at most once in it.
	const cameFrom = new Map(rows.map((t) => [t.player_id, t.from_club_id]));
	const before = new Map<number, PlayerAttributes[]>();
	for (const p of playerOf.values()) {
		const club = cameFrom.get(p.playerId) ?? p.clubId;
		before.set(club, [...(before.get(club) ?? []), p]);
	}
	for (const squad of before.values()) squad.sort(bySquadOrder);
	const floors = tierFloors(
		leagues,
		before,
		(clubId) => coachOf.get(clubId)?.formation,
	);
	const floorOf = (clubId: number) =>
		floors.get(leagues.get(clubId)?.tier ?? Number.NaN);
	const wrongFloors = rows.filter(
		(t) =>
			floorOf(t.to_club_id) !== t.buyer_floor ||
			floorOf(t.from_club_id) !== t.seller_floor,
	).length;
	const perCountry = MARKET_COUNTRIES.map(
		(country) =>
			`${country} ${rows.filter((t) => leagues.get(t.to_club_id)?.country === country).length}`,
	).join(", ");
	check(
		rows.length === reported &&
			rows.every((t, i) => t.position === position && t.seq === i + 1) &&
			seatWrong === 0 &&
			factsWrong === 0 &&
			unknown === 0 &&
			wrongFloors === 0,
		`${label}: ${rows.length} ledger rows = ${reported} reported, at position ${position}; ${seatWrong} not between the AI coaches of the two clubs, ${factsWrong} with an overall, age, tier, injury or club other than the world's, ${unknown} with a club in no league of the career (buyers: ${perCountry}), ${wrongFloors} with a floor other than the tier's`,
	);
	const outOfBounds = rows.filter((t) => {
		const role = playerOf.get(t.player_id)?.position;
		const from = squads.get(t.from_club_id) ?? [];
		const to = squads.get(t.to_club_id) ?? [];
		return (
			role === undefined ||
			from.length < R.squadMin ||
			from.filter((p) => p.position === role).length < R.positions[role] ||
			to.length > R.squadMax
		);
	}).length;
	const belowReserve = rows.filter(
		(t) =>
			Number(coachOf.get(t.to_club_id)?.points ?? -1) <
			R.reserveStakes * (R.stake[t.buyer_tier] ?? Number.NaN) - 1e-6,
	).length;
	const lowest = Math.min(...coaches.map((c) => Number(c.points)));
	check(
		outOfBounds === 0 && belowReserve === 0 && lowest >= 0,
		`${label}: ${outOfBounds} left a squad outside ${R.squadMin}-${R.squadMax} players or the least number of a position, ${belowReserve} left the buyer below ${R.reserveStakes} stakes, lowest balance of all coaches ${lowest.toFixed(3)}`,
	);
	const ways = rows.reduce(
		(n, t) => {
			if (t.buyer_tier < t.seller_tier) n.up++;
			else if (t.buyer_tier > t.seller_tier) n.down++;
			else n.same++;
			return n;
		},
		{ up: 0, same: 0, down: 0 },
	);
	const text = `s${seasonNo} ${window} ${rows.length}`;
	console.log(
		`${label}: ${rows.length} players (up ${ways.up}, same tier ${ways.same}, down ${ways.down}), paid ${rows.reduce((n, t) => n + t.price, 0).toFixed(1)}, received ${rows.reduce((n, t) => n + t.income, 0).toFixed(1)}${ofSeveralCountries(leagues) ? `; across the border ${tally(crossings)}` : ""}`,
	);
	return text;
}

/** What the user did in the transfer windows of the run (tradeHuman), checked by checkTransferLedger
 * and checkLeaveRequests. */
type UserTradeLog = {
	/** `season/position` of the window open last (as the smoke saw it run). */
	openAt: string | null;
	/** Every transfer of the user, and of those the sales on a player's request (windowPlayer). */
	moves: Set<string>;
	requestSales: Set<string>;
	/** Players kept for a price (windowPlayer). */
	keeps: Set<string>;
	bought: number;
	sold: number;
	onRequest: number;
	kept: number;
	/** Windows with forced requests in which he held a club. */
	forcedWindows: number;
	/** Windows he could trade in. */
	tradedWindows: number;
	/** Saved lineups dropped with a sold player, and left alone by a sale of somebody else. */
	lineupsDropped: number;
	lineupsLeft: number;
	refused: Map<AppErrorCode, number>;
	/** Outcomes other than expected. */
	wrong: string[];
	/** Refusals tried outside a window: the three trades in turn. */
	probes: number;
	/** One line per window. */
	windows: string[];
};

const newTradeLog = (): UserTradeLog => ({
	openAt: null,
	moves: new Set(),
	requestSales: new Set(),
	keeps: new Set(),
	bought: 0,
	sold: 0,
	onRequest: 0,
	kept: 0,
	forcedWindows: 0,
	tradedWindows: 0,
	lineupsDropped: 0,
	lineupsLeft: 0,
	refused: new Map(),
	wrong: [],
	probes: 0,
	windows: [],
});

const windowPlayer = (r: {
	season_no: number;
	window: string;
	player_id: number;
}) => `${r.season_no}/${r.window}/${r.player_id}`;

/** One of the user's three trades, as he sends it. */
type UserTrade =
	| { kind: "buy"; playerId: number; price: number }
	| { kind: "sell"; playerId: number; clubId: number; income: number }
	| { kind: "keep"; playerId: number; cost: number };

/** Makes a trade in its own transaction; the error code, or null when it was made. */
async function tryTrade(
	db: Db,
	gameId: number,
	at: GamePosition,
	{ kind: _, ...choice }: UserTrade,
): Promise<AppErrorCode | null> {
	try {
		await db.transaction(async (tx) => {
			if ("price" in choice) await buyPlayerInTx(tx, gameId, at, choice);
			else if ("income" in choice) {
				await sellPlayerInTx(tx, gameId, at, choice);
			} else await keepPlayerInTx(tx, gameId, at, choice);
		});
		return null;
	} catch (e) {
		if (!(e instanceof AppError)) throw e;
		return e.code;
	}
}

/** A trade that must be refused with `code`. */
async function expectTradeRefusal(
	db: Db,
	gameId: number,
	log: UserTradeLog,
	code: AppErrorCode,
	at: GamePosition,
	trade: UserTrade,
) {
	const got = await tryTrade(db, gameId, at, trade);
	if (got === code) log.refused.set(code, (log.refused.get(code) ?? 0) + 1);
	else {
		log.wrong.push(
			`season ${at.seasonNo} position ${at.round} ${trade.kind}: ${got ?? "made"} instead of ${code}`,
		);
	}
}

/** The user cannot trade at all: one of the three trades (in turn) must be refused with `code`. */
async function expectBlocked(
	db: Db,
	gameId: number,
	log: UserTradeLog,
	code: AppErrorCode,
	at: GamePosition,
) {
	const trades: UserTrade[] = [
		{ kind: "buy", playerId: 1, price: 0 },
		{ kind: "sell", playerId: 1, clubId: 1, income: 0 },
		{ kind: "keep", playerId: 1, cost: 0 },
	];
	const trade = trades[log.probes++ % trades.length] as UserTrade;
	await expectTradeRefusal(db, gameId, log, code, at, trade);
}

type LeaveRequestRow = {
	season_no: number;
	window: CoachWindow;
	player_id: number;
	position: number;
	coach_id: number;
	club_id: number;
	market_value: number;
	share: number;
	cost: number;
	decision: "kept" | "sold" | "lapsed" | null;
};

const loadLeaveRequests = (db: DbOrTx, gameId: number) =>
	db.execute<LeaveRequestRow>(
		sql`select season_no, "window" as window, player_id, position, coach_id, club_id, market_value,
				share, cost, decision
			from dugout_game_leave_request where game_id = ${gameId}
			order by season_no, position, market_value desc, player_id`,
	);

const near = (a: number, b: number) =>
	Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * The world a trade of the user is judged by, read and worked out here with the rules of
 * TRANSFER_RULES: squads, tiers and countries of the clubs, coaches by club, ages, injuries, the
 * floors of the tiers (the best elevens of all countries as they are now) and the moves of the window
 * so far.
 */
async function loadTradeWorld(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
) {
	const R = TRANSFER_RULES;
	const squads = await loadGameSquads(db, gameId);
	const leagues = await loadClubLeagues(db, gameId, seasonNo);
	const coaches = await db.execute<{
		id: number;
		club_id: number;
		is_human: boolean;
		points: number;
		formation: string;
	}>(
		sql`select id, club_id, is_human, points, formation from dugout_game_coach
			where game_id = ${gameId} and club_id is not null`,
	);
	const coachOf = new Map(
		coaches.map((c) => [c.club_id, { ...c, points: Number(c.points) }]),
	);
	const human = [...coachOf.values()].find((c) => c.is_human);
	const facts = await db.execute<{
		player_id: number;
		age: number;
		injured: boolean;
	}>(
		sql`select a.player_id, coalesce(st.injured_for, 0) > 0 as injured,
				extract(year from age(make_date(${seasonYearOf(seasonNo)}::int, 7, 1),
					coalesce(p.birth_date, date '1997-07-01')))::int as age
			from dugout_game_player_attributes a
			join dugout_player p on p.id = a.player_id
			left join dugout_game_player_state st on st.game_id = a.game_id
				and st.player_id = a.player_id
			where a.game_id = ${gameId}`,
	);
	const floors = tierFloors(
		leagues,
		squads,
		(clubId) => coachOf.get(clubId)?.formation,
	);
	const moves = (await loadTransferLedger(db, gameId)).filter(
		(t) => t.season_no === seasonNo && t.window === window,
	);
	const requests = (await loadLeaveRequests(db, gameId)).filter(
		(r) => r.season_no === seasonNo && r.window === window,
	);
	const askedOut = new Set(
		requests.filter((r) => r.decision === "sold").map((r) => r.player_id),
	);
	const factOf = new Map(facts.map((f) => [f.player_id, f]));
	const playerOf = new Map(
		[...squads.values()].flat().map((p) => [p.playerId, p]),
	);
	const tierOf = (clubId: number) => leagues.get(clubId)?.tier ?? Number.NaN;
	const floorOf = (clubId: number) => floors.get(tierOf(clubId)) ?? Number.NaN;
	const countryOf = (clubId: number) => leagues.get(clubId)?.country;
	return {
		squads,
		coachOf,
		human,
		moves,
		requests,
		playerOf,
		factOf,
		tierOf,
		/** Floor of the club's tier. */
		floorOf,
		countryOf,
		/** The countries of the career with a market. */
		countries: new Set(
			[...leagues.values()].map((l) => l.country).filter(isMarketCountry),
		),
		movedIds: new Set(moves.map((t) => t.player_id)),
		/** Moves of a club that count towards its limits, the AI coach's before the user included. */
		bought: (clubId: number) =>
			moves.filter((t) => t.to_club_id === clubId).length,
		sold: (clubId: number) =>
			moves.filter(
				(t) => t.from_club_id === clubId && !askedOut.has(t.player_id),
			).length,
		/** Price and income of a move of the player between the tiers of two clubs. */
		terms: (playerId: number, fromClub: number, toClub: number) => {
			const player = playerOf.get(playerId);
			return transferTerms({
				overall: player?.overall ?? Number.NaN,
				potential: player?.potential ?? null,
				age: factOf.get(playerId)?.age ?? null,
				buyer_tier: tierOf(toClub),
				seller_tier: tierOf(fromClub),
				buyer_floor: floorOf(toClub),
				seller_floor: floorOf(fromClub),
			});
		},
		/** Whether the club keeps the least squad without the player. */
		canLose: (clubId: number, playerId: number) => {
			const squad = squads.get(clubId) ?? [];
			const role = playerOf.get(playerId)?.position;
			return (
				role !== undefined &&
				squad.length > R.squadMin &&
				squad.filter((p) => p.position === role).length > R.positions[role]
			);
		},
	};
}

type TradeWorld = Awaited<ReturnType<typeof loadTradeWorld>>;
type MarketAnswer = Awaited<
	ReturnType<ReturnType<typeof createCaller>["game"]["transferMarket"]>
>;
type MarketClubs = MarketAnswer["squad"][number]["clubs"];

/**
 * Entries of the market screen that break the rules: a price, income or limit other than the ones
 * worked out here, a player or club that cannot trade, a market country of the career without a seller while
 * he may buy, a missing own player, a request other than the stored one or out of order.
 */
function marketFaults(
	view: MarketAnswer,
	w: TradeWorld,
	window: CoachWindow,
): string[] {
	const R = TRANSFER_RULES;
	const out: string[] = [];
	const own = w.human;
	if (!own) return ["the user has no club"];
	if (view.window !== window) out.push(`window ${view.window}`);
	if (view.balance !== own.points) out.push(`balance ${view.balance}`);
	const limit = R.limit[window];
	const { purchases, sales } = view.trades ?? {};
	if (purchases?.left !== Math.max(0, limit - w.bought(own.club_id))) {
		out.push(`purchases left ${purchases?.left}`);
	}
	if (sales?.left !== Math.max(0, limit - w.sold(own.club_id))) {
		out.push(`sales left ${sales?.left}`);
	}
	const mobile = (playerId: number) =>
		!w.movedIds.has(playerId) && w.factOf.get(playerId)?.injured === false;
	for (const m of view.market) {
		const seller = w.coachOf.get(m.clubId);
		if (
			!seller ||
			seller.is_human ||
			w.playerOf.get(m.playerId)?.clubId !== m.clubId ||
			!mobile(m.playerId) ||
			m.country !== w.countryOf(m.clubId) ||
			w.sold(m.clubId) >= limit ||
			!w.canLose(m.clubId, m.playerId) ||
			!near(m.price, w.terms(m.playerId, m.clubId, own.club_id).price)
		) {
			out.push(`for sale: player ${m.playerId} of club ${m.clubId}`);
		}
	}
	// With a purchase left and room in the squad every country has somebody for sale.
	if (
		w.countries.size > 1 &&
		w.bought(own.club_id) < limit &&
		(w.squads.get(own.club_id)?.length ?? 0) < R.squadMax
	) {
		const sellers = new Set(view.market.map((m) => w.countryOf(m.clubId)));
		for (const country of w.countries) {
			if (!sellers.has(country)) out.push(`nobody for sale in ${country}`);
		}
	}
	const buyers = [
		...view.squad.map((p) => ({ playerId: p.playerId, clubs: p.clubs })),
		...view.requests.map((r) => ({
			playerId: r.player.playerId,
			clubs: r.clubs,
		})),
	];
	for (const { playerId, clubs } of buyers) {
		for (const c of clubs) {
			const buyer = w.coachOf.get(c.clubId);
			const terms = w.terms(playerId, own.club_id, c.clubId);
			const reserve = R.reserveStakes * (R.stake[c.tier] ?? Number.NaN);
			if (
				!buyer ||
				buyer.is_human ||
				c.country !== w.countryOf(c.clubId) ||
				!mobile(playerId) ||
				(w.factOf.get(playerId)?.age ?? 99) > R.maxAge ||
				w.bought(c.clubId) >= limit ||
				(w.squads.get(c.clubId)?.length ?? 99) >= R.squadMax ||
				!w.canLose(own.club_id, playerId) ||
				!(buyer.points - c.price >= reserve - 1e-6) ||
				!near(c.price, terms.price) ||
				!near(c.income, terms.income)
			) {
				out.push(`buyer ${c.clubId} of player ${playerId}`);
			}
		}
	}
	const ids = (xs: { playerId: number }[]) =>
		xs
			.map((p) => p.playerId)
			.sort((a, b) => a - b)
			.join();
	if (ids(view.squad) !== ids(w.squads.get(own.club_id) ?? [])) {
		out.push("squad other than the club's");
	}
	// In the order they are settled, without those no club can buy any more.
	const open = w.requests.filter((r) => r.decision === null);
	const listed = open.filter((r) =>
		view.requests.some((v) => v.player.playerId === r.player_id),
	);
	if (
		listed.length !== view.requests.length ||
		view.requests.some((v, i) => {
			const r = listed[i];
			return (
				r?.player_id !== v.player.playerId ||
				r.cost !== v.cost ||
				r.market_value !== v.marketValue ||
				v.affordable !== own.points >= r.cost
			);
		})
	) {
		out.push("requests other than the stored ones or out of order");
	}
	if (leaksPotential(view)) out.push("a potential key");
	return out;
}

/**
 * The user's transfers in the window that is open at `at.round`, after its AI rows were checked and
 * his offers decided. Unemployed he is refused. Otherwise: the stored requests (`forced`: the whole
 * squad was made to ask) are his players', at 15-40% of the market value worked out here; while one
 * waits, the start, a stage, a purchase and the request behind the first are refused; then each is
 * settled in turn, the first he can pay for kept, another sold, the rest kept while he can pay. After
 * them one sale and one purchase when the rules allow them, each with a club of another country when
 * one can trade with him, and the refusals of bad terms, a player nobody trades, a moved position and
 * a used up limit. Each trade is compared with the world before it: the ledger row, both balances, the
 * player's club, limits, squad bounds and the saved lineup.
 */
async function tradeHuman(
	db: Db,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
	log: UserTradeLog,
	forced: boolean,
	at: { seasonNo: number; window: CoachWindow; round: number; seed: number },
) {
	const R = TRANSFER_RULES;
	const { seasonNo, window, round } = at;
	const label = `season ${seasonNo} ${window} trades of the user`;
	const here = { seasonNo, round };
	log.openAt = `${seasonNo}/${round}`;
	const wrongBefore = log.wrong.length;
	const fault = (line: string) => log.wrong.push(`${label}: ${line}`);
	const marketMs: number[] = [];
	const tradeMs: number[] = [];
	const read = async () => {
		const t0 = performance.now();
		const view = await api.game.transferMarket({ gameId });
		marketMs.push(performance.now() - t0);
		return view;
	};
	const world = () => loadTradeWorld(db, gameId, seasonNo, window);
	const refuse = (code: AppErrorCode, trade: UserTrade, position = here) =>
		expectTradeRefusal(db, gameId, log, code, position, trade);

	const opened = await world();
	const own = opened.human;
	if (!own) {
		for (let i = 0; i < 3; i++) {
			await expectBlocked(db, gameId, log, "unemployed", here);
		}
		const view = await read();
		check(
			view.block === "unemployed" &&
				view.market.length === 0 &&
				opened.requests.length === 0 &&
				log.wrong.length === wrongBefore,
			`${label}: no club, so every trade is refused (${view.block}), ${opened.requests.length} requests to leave`,
		);
		log.windows.push(`s${seasonNo} ${window} unemployed`);
		return;
	}
	log.tradedWindows++;
	if (forced) log.forcedWindows++;
	const clubId = own.club_id;
	const tier = opened.tierOf(clubId);

	// --- the requests as stored ---
	const badRequests = opened.requests.filter((r) => {
		const player = opened.playerOf.get(r.player_id);
		// The value in the user's league is what a club of the same league would pay.
		const value = opened.terms(r.player_id, clubId, clubId).price;
		return (
			player?.clubId !== clubId ||
			r.club_id !== clubId ||
			r.coach_id !== own.id ||
			r.position !== round ||
			r.decision !== null ||
			!near(r.market_value, value) ||
			r.cost < R.keepShare[0] * value - 1e-9 ||
			r.cost > R.keepShare[1] * value + 1e-9 ||
			!near(r.cost, r.share * value)
		);
	});
	check(
		badRequests.length === 0 &&
			(forced
				? opened.requests.length > 0
				: seasonNo >= R.requestsFromSeason || opened.requests.length === 0),
		`${label}: ${opened.requests.length} requests to leave${forced ? " (the whole squad forced to ask)" : ""} of club ${clubId} (tier ${tier}), costs ${opened.requests.length === 0 ? "-" : `${Math.min(...opened.requests.map((r) => r.cost)).toFixed(2)}-${Math.max(...opened.requests.map((r) => r.cost)).toFixed(2)}, shares ${(100 * Math.min(...opened.requests.map((r) => r.share))).toFixed(0)}-${(100 * Math.max(...opened.requests.map((r) => r.share))).toFixed(0)}%`}; ${badRequests.length} with a player, value or cost other than the rules`,
	);

	/** Makes a transfer and compares what it left with the world before it. */
	const transfer = async (
		trade: Exclude<UserTrade, { kind: "keep" }>,
		otherClub: number,
		onRequest: boolean,
	) => {
		const before = await world();
		const buys = trade.kind === "buy";
		const [from, to] = buys ? [otherClub, clubId] : [clubId, otherClub];
		const terms = before.terms(trade.playerId, from, to);
		const who = `${buys ? "purchase" : "sale"} of player ${trade.playerId}`;
		// A saved lineup with the sold player, every other sale one without him.
		const holds = !buys && (log.sold + log.onRequest) % 2 === 0;
		const others = (before.squads.get(clubId) ?? [])
			.map((p) => p.playerId)
			.filter((p) => p !== trade.playerId);
		const lineup = (holds ? [trade.playerId, ...others] : others).slice(0, 18);
		// He is on the bench in every other lineup that holds him.
		if (holds && log.lineupsDropped % 2 === 1) lineup.reverse();
		const saved = {
			gameId,
			formation: "4-4-2",
			style: "balanced",
			starters: lineup.slice(0, 11),
			bench: lineup.slice(11),
		};
		await db
			.insert(schema.gameLineup)
			.values(saved)
			.onConflictDoUpdate({ target: schema.gameLineup.gameId, set: saved });
		const t0 = performance.now();
		const code = await tryTrade(db, gameId, here, trade);
		tradeMs.push(performance.now() - t0);
		if (code !== null) return fault(`${who} refused: ${code}`);
		log.moves.add(`${seasonNo}/${window}/${trade.playerId}`);
		if (buys) log.bought++;
		else if (onRequest) {
			log.onRequest++;
			log.requestSales.add(`${seasonNo}/${window}/${trade.playerId}`);
		} else log.sold++;
		const now = await world();
		const [left] = await db
			.select()
			.from(schema.gameLineup)
			.where(eq(schema.gameLineup.gameId, gameId));
		if (holds) log.lineupsDropped++;
		else if (!buys) log.lineupsLeft++;
		if ((left === undefined) !== holds) {
			fault(`${who}: the saved lineup was ${left ? "kept" : "dropped"}`);
		}
		const row = now.moves.at(-1);
		const player = before.playerOf.get(trade.playerId);
		if (
			now.moves.length !== before.moves.length + 1 ||
			row === undefined ||
			row.player_id !== trade.playerId ||
			row.seq !== now.moves.length ||
			row.position !== round ||
			row.from_club_id !== from ||
			row.to_club_id !== to ||
			row.seller_coach_id !== before.coachOf.get(from)?.id ||
			row.buyer_coach_id !== before.coachOf.get(to)?.id ||
			row.overall !== player?.overall ||
			row.potential !== (player?.potential ?? null) ||
			row.age !== before.factOf.get(trade.playerId)?.age ||
			row.seller_tier !== before.tierOf(from) ||
			row.buyer_tier !== before.tierOf(to) ||
			row.seller_floor !== before.floorOf(from) ||
			row.buyer_floor !== before.floorOf(to)
		) {
			fault(`${who}: ledger row ${JSON.stringify(row)}`);
		}
		if (
			!row ||
			!near(row.price, terms.price) ||
			!near(row.income, terms.income)
		) {
			fault(
				`${who}: price ${row?.price}, income ${row?.income}, by the rules ${terms.price} and ${terms.income}`,
			);
		}
		const pointsOf = (w: TradeWorld, club: number) =>
			w.coachOf.get(club)?.points ?? Number.NaN;
		if (
			!(
				Math.abs(pointsOf(before, to) - terms.price - pointsOf(now, to)) <= 1e-6
			) ||
			!(
				Math.abs(pointsOf(before, from) + terms.income - pointsOf(now, from)) <=
				1e-6
			) ||
			!(pointsOf(now, to) >= 0)
		) {
			fault(
				`${who}: buyer ${pointsOf(before, to)} -> ${pointsOf(now, to)}, seller ${pointsOf(before, from)} -> ${pointsOf(now, from)}`,
			);
		}
		if (now.playerOf.get(trade.playerId)?.clubId !== to) {
			fault(`${who}: not at club ${to}`);
		}
		const limit = R.limit[window];
		if (
			before.movedIds.has(trade.playerId) ||
			before.factOf.get(trade.playerId)?.injured !== false ||
			!before.canLose(from, trade.playerId) ||
			(now.squads.get(to)?.length ?? 99) > R.squadMax ||
			now.bought(to) > limit ||
			(!onRequest && now.sold(from) > limit) ||
			(onRequest && now.sold(from) !== before.sold(from))
		) {
			fault(`${who}: against the squad bounds or the limits`);
		}
		if (
			pointsOf(now, to) <
			R.reserveStakes * (R.stake[now.tierOf(to)] ?? 0) - 1e-6
		) {
			fault(`${who}: the buyer is below his reserve`);
		}
	};

	// --- the requests, one at a time ---
	const settled = { kept: 0, sold: 0, paid: 0 };
	let view = await read();
	const waiting = view.requests.length;
	while (view.requests.length > 0) {
		const w = await world();
		for (const f of marketFaults(view, w, window)) fault(f);
		const [request, next] = view.requests;
		const [buyer] = request?.clubs ?? [];
		if (!request || !buyer) throw new Error("a waiting request without a club");
		const { playerId } = request.player;
		if (view.block !== "transferRequestsPending") fault(`block ${view.block}`);
		if (settled.kept + settled.sold === 0) {
			const starts: string[] = [];
			for (const start of [
				() => startInDb(db, gameId, at.seed, RUN_HOOKS),
				() => playStageInDb(db, gameId, at.seed, undefined, RUN_HOOKS),
			]) {
				try {
					await start();
					starts.push("no error");
				} catch (e) {
					if (!(e instanceof AppError)) throw e;
					starts.push(e.code);
				}
			}
			// Another formation could take the interested clubs away and void a request for free.
			const [own] = await db.execute<{ formation: string }>(
				sql`select formation from dugout_game_coach where game_id = ${gameId} and is_human`,
			);
			const formation = own?.formation === "4-4-2" ? "4-3-3" : "4-4-2";
			let changed = "no error";
			try {
				await createCaller({
					db: db as typeof db & { $client: postgres.Sql },
					headers: new Headers(),
				}).game.saveLineup({
					gameId,
					formation,
					style: "balanced",
					starters: [],
					bench: [],
				});
			} catch (e) {
				changed = e instanceof Error ? e.message : String(e);
			}
			check(
				changed.includes("transferRequestsPending"),
				`${label}: another formation while requests wait: ${changed}`,
			);
			const panel = await loadOpenWindow(db, gameId);
			check(
				starts.every((c) => c === "transferRequestsPending") &&
					panel?.requestsLeft === waiting &&
					panel.block === "transferRequestsPending",
				`${label}: with ${waiting} requests waiting a round start and a stage give ${starts.join(", ")}; the round screen shows ${panel?.requestsLeft ?? "?"}`,
			);
			const [wanted] = view.market;
			if (wanted)
				await refuse("transferRequestsPending", { kind: "buy", ...wanted });
			await refuse("transferTermsChanged", {
				kind: "keep",
				playerId,
				cost: request.cost / 2,
			});
		}
		if (next) {
			await refuse("transferRequestsPending", {
				kind: "keep",
				playerId: next.player.playerId,
				cost: next.cost,
			});
			const [club] = next.clubs;
			if (club) {
				await refuse("transferRequestsPending", {
					kind: "sell",
					playerId: next.player.playerId,
					...club,
				});
			}
		}
		const keep: UserTrade = { kind: "keep", playerId, cost: request.cost };
		if (!request.affordable) await refuse("transferTooExpensive", keep);
		if (request.affordable && !(settled.kept > 0 && settled.sold === 0)) {
			const t0 = performance.now();
			const code = await tryTrade(db, gameId, here, keep);
			tradeMs.push(performance.now() - t0);
			const now = await world();
			const paid = (w.human?.points ?? 0) - (now.human?.points ?? 0);
			const row = now.requests.find((r) => r.player_id === playerId);
			if (
				code !== null ||
				row?.decision !== "kept" ||
				!(Math.abs(paid - request.cost) <= 1e-6) ||
				!((now.human?.points ?? -1) >= 0) ||
				now.playerOf.get(playerId)?.clubId !== clubId ||
				now.moves.length !== w.moves.length
			) {
				fault(
					`keeping player ${playerId} for ${request.cost}: ${code ?? row?.decision}, paid ${paid}`,
				);
				break;
			}
			log.kept++;
			log.keeps.add(`${seasonNo}/${window}/${playerId}`);
			settled.kept++;
			settled.paid += request.cost;
		} else {
			const failed = log.wrong.length;
			await transfer(
				{ kind: "sell", playerId, clubId: buyer.clubId, income: buyer.income },
				buyer.clubId,
				true,
			);
			if (log.wrong.length > failed) break;
			settled.sold++;
		}
		view = await read();
	}
	if (forced) {
		check(
			settled.kept > 0 && settled.sold > 0 && view.requests.length === 0,
			`${label}: ${waiting} requests settled: ${settled.kept} kept for ${settled.paid.toFixed(2)} points, ${settled.sold} sold, ${view.requests.length} left waiting`,
		);
	}

	// --- one sale and one purchase ---
	for (const f of marketFaults(view, await world(), window)) fault(f);
	if (view.block !== null) fault(`block ${view.block} without a request`);
	const forSale = view.market.length;
	const wantedOwn = view.squad.filter((p) => p.clubs.length > 0).length;
	const isAbroad = (club: { clubId: number }) =>
		opened.countryOf(club.clubId) !== opened.countryOf(clubId);
	/** The best sale of a player to one of the clubs `clubsOf` leaves: a reserve first, then by income. */
	const bestSale = (clubsOf: (clubs: MarketClubs) => MarketClubs) =>
		view.squad
			.flatMap((p) => clubsOf(p.clubs).map((club) => ({ p, club })))
			.filter(({ club }) => club.income > 0)
			.sort(
				(a, b) =>
					Number(a.p.starter) - Number(b.p.starter) ||
					b.club.income - a.club.income,
			)[0];
	// Every buyer is searched for one abroad: the first of a player is only the one with the lowest id
	// of those who pay the same.
	const saleAbroad = bestSale((clubs) => clubs.filter(isAbroad));
	const sale = saleAbroad ?? bestSale((clubs) => clubs.slice(0, 1));
	const done: string[] = [];
	if (sale) {
		const { playerId } = sale.p;
		const { clubId: buyer, income } = sale.club;
		const trade = { kind: "sell", playerId, clubId: buyer, income } as const;
		await refuse("transferTermsChanged", { ...trade, income: income + 1 });
		await refuse("transferNotPossible", { ...trade, clubId });
		await refuse("roundMoved", trade, { ...here, round: round + 1 });
		await transfer(trade, buyer, false);
		done.push(`sold ${playerId} for ${income.toFixed(2)}`);
		view = await read();
		for (const f of marketFaults(view, await world(), window)) fault(f);
	}
	const spendable =
		view.balance - R.reserveStakes * (R.stake[tier] ?? Number.NaN);
	if (!near(view.spendable, Math.max(0, spendable))) {
		fault(`spendable ${view.spendable}, expected ${spendable}`);
	}
	const [dear] = view.market.filter((m) => m.price > spendable + 1e-6);
	if (dear) await refuse("transferTooExpensive", { kind: "buy", ...dear });
	const affordable = view.market.filter((m) => m.price <= spendable - 1e-6);
	const wantedAbroad = affordable.find(isAbroad);
	const wanted = wantedAbroad ?? affordable[0];
	if (wanted) {
		const { playerId, price } = wanted;
		const trade = { kind: "buy", playerId, price } as const;
		await refuse("transferTermsChanged", { ...trade, price: price / 2 });
		const [mine] = view.squad;
		if (mine) {
			await refuse("transferNotPossible", {
				...trade,
				playerId: mine.playerId,
			});
		}
		await transfer(trade, wanted.clubId, false);
		done.push(`bought ${playerId} for ${price.toFixed(2)}`);
		view = await read();
		for (const f of marketFaults(view, await world(), window)) fault(f);
	}
	const after = await world();
	// A sale or a purchase abroad that was possible is in the ledger.
	const crossed = (coach: "seller_coach_id" | "buyer_coach_id") =>
		after.moves.some(
			(t) =>
				t[coach] === own.id &&
				!log.requestSales.has(windowPlayer(t)) &&
				after.countryOf(t.from_club_id) !== after.countryOf(t.to_club_id),
		);
	if (saleAbroad && !crossed("seller_coach_id")) fault("no sale abroad");
	if (wantedAbroad && !crossed("buyer_coach_id")) fault("no purchase abroad");
	if (after.bought(clubId) >= R.limit[window]) {
		if (view.market.length > 0) fault("players for sale over the limit");
		await refuse("transferLimit", { kind: "buy", playerId: 1, price: 0 });
	}
	if (after.sold(clubId) >= R.limit[window] && sale) {
		await refuse("transferLimit", {
			kind: "sell",
			playerId: view.squad[0]?.playerId ?? 0,
			clubId: sale.club.clubId,
			income: 0,
		});
	}
	// The next matches are played with the AI lineup.
	await db
		.delete(schema.gameLineup)
		.where(eq(schema.gameLineup.gameId, gameId));
	const lowest = Math.min(...[...after.coachOf.values()].map((c) => c.points));
	const wrong = log.wrong.slice(wrongBefore);
	check(
		wrong.length === 0 && lowest >= 0,
		`${label}: ${done.join(", ") || "no trade the rules allow"}; ${forSale} players for sale, ${wantedOwn} own players with an interested club; balance ${own.points.toFixed(2)} -> ${after.human?.points.toFixed(2) ?? "?"}, lowest of all coaches ${lowest.toFixed(3)}; market read max ${Math.max(...marketMs).toFixed(0)} ms, trade max ${Math.max(0, ...tradeMs).toFixed(0)} ms; ${wrong.length} wrong${wrong.length > 0 ? ` (${wrong.slice(0, 5).join("; ")})` : ""}`,
	);
	log.windows.push(
		`s${seasonNo} ${window} requests ${opened.requests.length} (kept ${settled.kept}, sold ${settled.sold}), ${done.join(", ") || "no other trade"}${opened.countries.size > 1 ? `, across the border: sale ${saleAbroad ? "made" : "not possible"}, purchase ${wantedAbroad ? "made" : "not possible"}` : ""}`,
	);
	await checkArrivals(db, check, gameId, `season ${seasonNo} ${window}`);
}

/**
 * The requests to leave of the whole run: every decision is the one the user made (`log`), a sold
 * player has his ledger row from the club in that window, a kept or lapsed one only when the user
 * sold him afterwards as anybody else, only
 * void requests of a window still open wait; and every refusal was the expected one, those a run
 * with a traded window has to see included.
 */
async function checkLeaveRequests(
	db: DbOrTx,
	check: Check,
	gameId: number,
	log: UserTradeLog,
) {
	const rows = await loadLeaveRequests(db, gameId);
	const [now] = await db.execute<{ season_no: number; current_round: number }>(
		sql`select season_no, current_round from dugout_game where id = ${gameId}`,
	);
	const ledger = new Map(
		(await loadTransferLedger(db, gameId)).map((t) => [windowPlayer(t), t]),
	);
	const of = (decision: LeaveRequestRow["decision"]) =>
		rows.filter((r) => r.decision === decision);
	const wrong = rows.filter((r) => {
		const key = windowPlayer(r);
		const move = ledger.get(key);
		if ((r.decision === "kept") !== log.keeps.has(key)) return true;
		if ((r.decision === "sold") !== log.requestSales.has(key)) return true;
		// Without a decision to sell he moved only when the user sold him as anybody else, later on.
		if (move === undefined) return r.decision === "sold" || log.moves.has(key);
		return (
			!log.moves.has(key) ||
			move.from_club_id !== r.club_id ||
			move.seller_coach_id !== r.coach_id
		);
	});
	const stuck = of(null).filter(
		(r) => r.season_no !== now?.season_no || r.position !== now.current_round,
	);
	check(
		wrong.length === 0 &&
			stuck.length === 0 &&
			of("sold").length === log.onRequest &&
			of("kept").length === log.kept &&
			(log.forcedWindows === 0 || (log.onRequest > 0 && log.kept > 0)),
		`requests to leave: ${rows.length} (kept ${of("kept").length} for ${of(
			"kept",
		)
			.reduce((n, r) => n + r.cost, 0)
			.toFixed(
				2,
			)} points, sold ${of("sold").length}, lapsed ${of("lapsed").length}, waiting ${of(null).length}), ${wrong.length} other than the user decided or the ledger, ${stuck.length} left open after their window`,
	);
	const mustRefuse: AppErrorCode[] = ["transferWindowClosed"];
	if (log.tradedWindows > 0) {
		mustRefuse.push("transferTermsChanged", "transferNotPossible");
	}
	if (log.forcedWindows > 0) mustRefuse.push("transferRequestsPending");
	const missing = mustRefuse.filter((c) => !log.refused.has(c));
	check(
		log.wrong.length === 0 &&
			missing.length === 0 &&
			(log.tradedWindows === 0 || log.bought + log.sold > 0),
		`the user's trades: bought ${log.bought}, sold ${log.sold}, on request ${log.onRequest}, kept ${log.kept}; saved lineups dropped with the sold player ${log.lineupsDropped}, left ${log.lineupsLeft}; ${log.wrong.length} other than expected${log.wrong.length > 0 ? ` (${log.wrong.slice(0, 3).join("; ")})` : ""}; refused ${[...log.refused].map(([c, n]) => `${c} ${n}`).join(", ")}${missing.length > 0 ? `; never seen: ${missing.join(", ")}` : ""}`,
	);
}

/** Since when players are at their clubs, as the server loads it = the latest ledger row of each. */
async function checkArrivals(
	db: DbOrTx,
	check: Check,
	gameId: number,
	label: string,
) {
	const loaded = await loadArrivals(db, gameId);
	// Half seasons: summer 2 x season, winter one more.
	const rows = await db.execute<{ player_id: number; half: number }>(
		sql`select player_id, max(half)::int as half from (
				select player_id, 2 * season_no + ("window" = 'winter')::int as half
				from dugout_game_transfer where game_id = ${gameId}
				union all
				select player_id, 2 * season_no from dugout_game_generation
				where game_id = ${gameId} and kind = 'joined'
			) x group by player_id`,
	);
	const wrong = rows.filter((r) => {
		const a = loaded.get(r.player_id);
		return (
			a === undefined ||
			2 * a.seasonNo + (a.window === "winter" ? 1 : 0) !== r.half
		);
	}).length;
	check(
		wrong === 0 && loaded.size === rows.length,
		`${label}: arrivals of ${loaded.size} players loaded = ${rows.length} with a transfer or academy row, ${wrong} at another time`,
	);
}

/**
 * The transfer ledger of the whole run: at least one move when a window ran; every price and income
 * = the rules for the row's own overall, potential, age, tiers and floors (transferTerms); the rows
 * of the human (by coach id: he may take over a club that traded in the same window) are exactly the
 * trades of `log`; at most the window's limit of purchases and of sales per club, a sale on a
 * player's request apart; every moved player is at the club of
 * his last move. In a career of several countries at least one transfer between AI coaches crossed the
 * border when a window ran, in one of a single country none did. The transfers screen lists the same
 * windows and rows, newest window first.
 */
async function checkTransferLedger(
	db: Db,
	check: Check,
	gameId: number,
	windowsRun: number,
	log: UserTradeLog,
) {
	const rows = await loadTransferLedger(db, gameId);
	const [human] = await db.execute<{ id: number }>(
		sql`select id from dugout_game_coach where game_id = ${gameId} and is_human`,
	);
	const differs = (a: number, b: number) =>
		!(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)));
	const wrong = rows.filter((t) => {
		const terms = transferTerms(t);
		return differs(t.price, terms.price) || differs(t.income, terms.income);
	});
	const ofHuman = rows.filter(
		(t) => t.buyer_coach_id === human?.id || t.seller_coach_id === human?.id,
	);
	const logged =
		ofHuman.length === log.moves.size &&
		ofHuman.every((t) => log.moves.has(windowPlayer(t)));
	const perClub = new Map<string, number>();
	for (const t of rows) {
		const sale = log.requestSales.has(windowPlayer(t))
			? []
			: [`sells ${t.from_club_id}`];
		for (const key of [`buys ${t.to_club_id}`, ...sale]) {
			const k = `${t.window} ${t.season_no} ${key}`;
			perClub.set(k, (perClub.get(k) ?? 0) + 1);
		}
	}
	const overLimit = [...perClub].filter(
		([k, n]) =>
			n > TRANSFER_RULES.limit[k.startsWith("summer") ? "summer" : "winter"],
	).length;
	const clubs = await playerClubs(db, gameId);
	const last = new Map(rows.map((t) => [t.player_id, t.to_club_id]));
	const elsewhere = [...last].filter(([p, club]) => clubs.get(p) !== club);
	const example = wrong[0];
	check(
		human !== undefined &&
			(windowsRun === 0 ? rows.length === 0 : rows.length > 0) &&
			wrong.length === 0 &&
			logged &&
			overLimit === 0 &&
			elsewhere.length === 0,
		`transfer ledger: ${rows.length} moves of ${last.size} players in ${windowsRun} windows; ${wrong.length} with a price or income other than the rules${example ? ` (season ${example.season_no} ${example.window} ${example.seq}: ${example.price}/${example.income}, expected ${transferTerms(example).price}/${transferTerms(example).income})` : ""}, ${ofHuman.length} with the human ${logged ? "=" : "other than"} his ${log.moves.size} trades, ${overLimit} clubs over the limit of a window, ${elsewhere.length} players not at the club of their last move`,
	);
	// The country of a club never changes: the leagues of season 1 give it for every season.
	const leagues = await loadClubLeagues(db, gameId, 1);
	const ofAi = rows.filter((t) => !ofHuman.includes(t));
	const { crossings } = borderCrossings(leagues, ofAi);
	const several = ofSeveralCountries(leagues);
	check(
		several
			? windowsRun === 0 || crossings.length > 0
			: borderCrossings(leagues, rows).crossings.length === 0,
		`transfer ledger: across the border ${tally(crossings)} of ${ofAi.length} transfers between AI coaches, ${tally(borderCrossings(leagues, ofHuman).crossings)} of ${ofHuman.length} of the user, in a career of ${several ? "several countries" : "one country"}`,
	);
	const screen = groupTransferWindows(await loadTransfers(db, gameId));
	const shown = screen.flatMap((w) => w.rows);
	const byKey = new Map(
		rows.map((t) => [`${t.season_no}-${t.window}-${t.seq}`, t]),
	);
	const order = screen.map(
		(w) => 2 * w.seasonNo + (w.window === "winter" ? 1 : 0),
	);
	check(
		shown.length === rows.length &&
			order.every((o, i) => i === 0 || o < (order[i - 1] ?? 0)) &&
			shown.every((r) => {
				const t = byKey.get(`${r.seasonNo}-${r.window}-${r.seq}`);
				return (
					t?.player_id === r.playerId &&
					t.from_club_id === r.fromClubId &&
					t.to_club_id === r.toClubId &&
					r.fromCountry === leagues.get(r.fromClubId)?.country &&
					r.toCountry === leagues.get(r.toClubId)?.country &&
					t.price === r.price &&
					t.income === r.income
				);
			}),
		`transfers screen: ${screen.length} windows, newest first, ${shown.length} rows = ${rows.length} of the ledger`,
	);
}

/**
 * The dashboards of a moved player, for one move of every window and one of the user's in it: his own lists all his ledger rows
 * and counts the season's appearances of all his clubs; in the season of the move the dashboard of
 * the club he left has him among the departures, that of the club he joined among the arrivals. At
 * the season end his season row has the club he moved to. The move of a player with appearances for
 * both clubs in the season is preferred.
 */
async function checkTransferDashboards(
	db: Db,
	check: Check,
	gameId: number,
	label: string,
) {
	const [cur] = await db.execute<{ season_no: number }>(
		sql`select season_no from dugout_game where id = ${gameId}`,
	);
	const picked = await db.execute<{
		season_no: number;
		window: string;
		player_id: number;
		from_club_id: number;
		to_club_id: number;
		clubs: number;
	}>(
		sql`select distinct on (x.season_no, x."window", h.n > 0) x.season_no, x."window" as window,
				x.player_id, x.from_club_id, x.to_club_id, n.clubs
			from dugout_game_transfer x
			cross join lateral (
				select count(distinct m.club_id)::int as clubs from dugout_game_player_match m
				where m.game_id = x.game_id and m.season_no = x.season_no and m.player_id = x.player_id
			) n
			cross join lateral (
				select count(*) as n from dugout_game_coach c
				where c.id in (x.buyer_coach_id, x.seller_coach_id) and c.is_human
			) h
			where x.game_id = ${gameId}
			order by x.season_no, x."window", h.n > 0, n.clubs desc, x.seq`,
	);
	const ledger = await loadTransferLedger(db, gameId);
	for (const m of picked) {
		const who = `${label}: player ${m.player_id} moved ${m.from_club_id} -> ${m.to_club_id} (season ${m.season_no} ${m.window}, ${m.clubs} clubs played for)`;
		const d = await loadPlayerDashboard(db, gameId, m.player_id);
		const own = ledger.filter((t) => t.player_id === m.player_id);
		const [apps] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from dugout_game_player_match
				where game_id = ${gameId} and player_id = ${m.player_id}
					and season_no = ${cur?.season_no ?? 0}`,
		);
		const listed = own.every((t) =>
			d?.transfers.some(
				(r) =>
					r.seasonNo === t.season_no &&
					r.window === t.window &&
					r.fromClubId === t.from_club_id &&
					r.toClubId === t.to_club_id &&
					r.price === t.price,
			),
		);
		// A season row of a finished season carries the club of the season's end.
		const [ended] = await db.execute<{ club_id: number }>(
			sql`select club_id from dugout_game_player_development
				where game_id = ${gameId} and player_id = ${m.player_id}
					and season_no = ${m.season_no}`,
		);
		const seasonRow = d?.seasons.find((s) => s.seasonNo === m.season_no);
		check(
			d !== null &&
				d.transfers.length === own.length &&
				listed &&
				d.season.apps === apps?.n &&
				(ended === undefined ||
					(ended.club_id === m.to_club_id &&
						seasonRow?.clubId === m.to_club_id)),
			`${who}: dashboard lists ${d?.transfers.length ?? "?"} of ${own.length} moves, ${d?.season.apps ?? "?"} = ${apps?.n ?? "?"} appearances of season ${cur?.season_no ?? "?"}${ended === undefined ? "" : `, season ${m.season_no} shown at club ${seasonRow?.clubId ?? "?"}`}`,
		);
		if (m.season_no !== cur?.season_no) continue;
		const left = await loadClubDashboard(db, gameId, m.from_club_id);
		const joined = await loadClubDashboard(db, gameId, m.to_club_id);
		const has = (xs?: { playerId: number }[]) =>
			xs?.some((x) => x.playerId === m.player_id) ?? false;
		// He may have moved again in the winter: only his current club has him in its squad.
		const [holder] = await db.execute<{ club_id: number }>(
			sql`select to_club_id as club_id from dugout_game_transfer
				where game_id = ${gameId} and player_id = ${m.player_id}
				order by season_no desc, position desc limit 1`,
		);
		check(
			has(left?.transfers.departures) &&
				has(left?.squad) === (holder?.club_id === m.from_club_id) &&
				has(joined?.transfers.arrivals) &&
				has(joined?.squad) === (holder?.club_id === m.to_club_id),
			`${who}: a departure of the old club and an arrival of the new one, in the squad of his current club ${holder?.club_id ?? "?"} only`,
		);
	}
	if (picked.length === 0) {
		check(false, `${label}: no transfer to check on the dashboards`);
	}
}

/**
 * The rules of the generations (FR-042) as this script checks them, written out on purpose instead of
 * read from src/engine/generations.ts: a change of the rules must be made here too. The squad bounds
 * are those of TRANSFER_RULES.
 */
const GENERATION_RULES = {
	/** Academy players of a club in a summer, unless its squad is at a bound; tier 5 is the pool. */
	perLeagueClub: [2, 3],
	perPoolClub: [1, 2],
	poolTier: 5,
	joinAges: [16, 18],
	/** Nobody younger retires; nobody of `latestAge` plays on. */
	retireFromAge: 33,
	latestAge: 40,
	/** Longest deletion of a career with its own players, ms. */
	deleteMs: 10_000,
} as const;

/**
 * The summer before season `seasonNo`, right after startSeason (before the human's decision): the
 * ledger has the reported counts, and its rows are exactly the players the game owns and the
 * players retired this season, with their club, age, overall and potential; ages of joiners and
 * retirements within GENERATION_RULES and nobody active at the latest age; every club of the world
 * got a number of players that the rules or the squad bounds explain; squads within the bounds after
 * the intake and after the transfers. The clubs before the window come from the ledger of transfers
 * (a player moves at most once in a window). `savedLineup` are the players of the user's lineup saved
 * before the summer: the lineup is gone when one of them retired (or `sacked`), else unchanged.
 */
async function checkGenerations(
	db: DbOrTx,
	check: Check,
	gameId: number,
	seasonNo: number,
	reported: { retired: number; joined: number },
	savedLineup: number[] | null,
	sacked: boolean,
) {
	const R = GENERATION_RULES;
	const label = `season ${seasonNo} generations`;
	const year = seasonYearOf(seasonNo);
	const rows = await db.execute<{
		player_id: number;
		position: PlayerAttributes["position"];
		/** Club before and after the transfer window. */
		club_before: number;
		club_id: number;
		retired_season: number | null;
		potential: number | null;
		owned: boolean;
		age: number;
	}>(
		sql`select a.player_id, a.position, coalesce(x.from_club_id, a.club_id) as club_before,
				a.club_id, a.retired_season, round(a.potential::numeric, 1)::float8 as potential,
				(p.game_id is not null) as owned,
				extract(year from age(make_date(${year}::int, 7, 1),
					coalesce(p.birth_date, date '1997-07-01')))::int as age
			from dugout_game_player_attributes a
			join dugout_player p on p.id = a.player_id
			left join dugout_game_transfer x on x.game_id = a.game_id and x.player_id = a.player_id
				and x.season_no = ${seasonNo} and x."window" = 'summer'
			where a.game_id = ${gameId}`,
	);
	const playerOf = new Map(rows.map((r) => [r.player_id, r]));
	const ledger = await db.execute<{
		season_no: number;
		player_id: number;
		club_id: number;
		kind: "joined" | "retired";
		age: number;
		overall: number;
		potential: number | null;
	}>(
		sql`select season_no, player_id, club_id, kind, age, overall, potential
			from dugout_game_generation where game_id = ${gameId}`,
	);
	const joined = ledger.filter((g) => g.kind === "joined");
	const retired = ledger.filter((g) => g.kind === "retired");
	const [owned] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_player where game_id = ${gameId}`,
	);
	const retiredRows = rows.filter((r) => r.retired_season !== null);
	check(
		joined.length > 0 &&
			retired.length > 0 &&
			joined.length === reported.joined &&
			retired.length === reported.retired &&
			ledger.every((g) => g.season_no === seasonNo) &&
			joined.length === owned?.n &&
			joined.every((g) => playerOf.get(g.player_id)?.owned) &&
			retired.length === retiredRows.length &&
			retired.every(
				(g) => playerOf.get(g.player_id)?.retired_season === seasonNo,
			),
		`${label}: ${joined.length} joined = ${reported.joined} reported = ${owned?.n ?? "?"} players of the game, ${retired.length} retired = ${reported.retired} reported = ${retiredRows.length} with a retired season`,
	);
	const starts = new Map(
		(await loadJoiners(db, gameId)).map((p) => [p.playerId, p.overall]),
	);
	const stored = new Map(
		(await loadStoredPlayers(db, gameId)).map((p) => [p.playerId, p.overall]),
	);
	const wrongFacts = ledger.filter((g) => {
		const now = playerOf.get(g.player_id);
		if (now?.club_before !== g.club_id || now.age !== g.age) return true;
		if (stored.get(g.player_id) !== g.overall) return true;
		return (
			g.kind === "joined" &&
			(starts.get(g.player_id) !== g.overall ||
				g.potential === null ||
				now.potential !== g.potential ||
				g.potential < g.overall)
		);
	});
	check(
		wrongFacts.length === 0,
		`${label}: ${wrongFacts.length} ledger rows with a club, age, overall or potential other than the player's${wrongFacts[0] ? ` (player ${wrongFacts[0].player_id}, ${wrongFacts[0].kind})` : ""}`,
	);
	const range = (xs: number[]) =>
		xs.length === 0 ? "-" : `${Math.min(...xs)}-${Math.max(...xs)}`;
	const joinAges = joined.map((g) => playerOf.get(g.player_id)?.age ?? -1);
	const retireAges = retired.map((g) => playerOf.get(g.player_id)?.age ?? -1);
	const active = rows.filter((r) => r.retired_season === null);
	const tooOld = active.filter((r) => r.age >= R.latestAge).length;
	check(
		joinAges.every((a) => a >= R.joinAges[0] && a <= R.joinAges[1]) &&
			retireAges.every((a) => a >= R.retireFromAge) &&
			tooOld === 0,
		`${label}: joined at ${range(joinAges)} (${R.joinAges.join("-")}), retired at ${range(retireAges)} (from ${R.retireFromAge}), ${tooOld} active players aged ${R.latestAge} or more`,
	);

	// Squads by club: after the retirements, after the intake, after the transfers.
	type Row = (typeof rows)[number];
	const squadsOf = (list: Row[], club: (r: Row) => number) => {
		const out = new Map<number, Row[]>();
		for (const r of list) {
			const squad = out.get(club(r));
			if (squad) squad.push(r);
			else out.set(club(r), [r]);
		}
		return out;
	};
	const joinedIds = new Set(joined.map((g) => g.player_id));
	const staying = squadsOf(
		active.filter((r) => !joinedIds.has(r.player_id)),
		(r) => r.club_before,
	);
	const afterIntake = squadsOf(active, (r) => r.club_before);
	const afterWindow = squadsOf(active, (r) => r.club_id);
	const B = TRANSFER_RULES;
	const missing = (squad: Row[]) =>
		Object.entries(B.positions).reduce(
			(n, [position, min]) =>
				n +
				Math.max(0, min - squad.filter((r) => r.position === position).length),
			0,
		);
	const poolClubs = await loadPoolClubs(db, gameId);
	const tiers = new Map([
		...(await loadCupTiers(db, gameId, seasonNo, [1, 2, 3, 4, 5])),
		// The European pool has academies of a top tier.
		...[...poolClubs.keys()].map((c) => [c, POOL_RULES.tier] as const),
	]);
	let byBounds = 0;
	const wrongCounts: string[] = [];
	for (const [clubId, tier] of tiers) {
		const before = staying.get(clubId) ?? [];
		const n = (afterIntake.get(clubId)?.length ?? 0) - before.length;
		const [lo, hi] = tier === R.poolTier ? R.perPoolClub : R.perLeagueClub;
		const needed = Math.max(missing(before), B.squadMin - before.length);
		const room = Math.max(0, B.squadMax - before.length);
		if (n < lo || n > hi) byBounds++;
		if (
			n < Math.min(room, Math.max(lo, needed)) ||
			n > Math.min(room, Math.max(hi, needed))
		) {
			wrongCounts.push(`club ${clubId} (tier ${tier}): ${n}`);
		}
	}
	const strangers = [...afterIntake.keys()].filter((c) => !tiers.has(c));
	check(
		tiers.size > 0 && wrongCounts.length === 0 && strangers.length === 0,
		`${label}: academy players of ${tiers.size} clubs within ${R.perLeagueClub.join("-")} (pool ${R.perPoolClub.join("-")}) or explained by the squad bounds (${byBounds} clubs): ${wrongCounts.length} wrong${wrongCounts.length > 0 ? ` (${wrongCounts.slice(0, 5).join(", ")})` : ""}, ${strangers.length} squads outside the world`,
	);
	const outside = (squads: Map<number, Row[]>) =>
		[...tiers.keys()].filter((c) => {
			const squad = squads.get(c) ?? [];
			return (
				squad.length < B.squadMin ||
				squad.length > B.squadMax ||
				missing(squad) > 0
			);
		}).length;
	const sizes = [...afterWindow.values()].map((s) => s.length);
	check(
		outside(afterIntake) === 0 && outside(afterWindow) === 0,
		`${label}: squads outside ${B.squadMin}-${B.squadMax} players or below the least number of a position: ${outside(afterIntake)} after the intake, ${outside(afterWindow)} after the transfers (sizes ${range(sizes)})`,
	);

	if (savedLineup) {
		const [now] = await db
			.select()
			.from(schema.gameLineup)
			.where(eq(schema.gameLineup.gameId, gameId));
		const gone = savedLineup.filter(
			(p) => playerOf.get(p)?.retired_season !== null,
		).length;
		check(
			gone > 0
				? now === undefined
				: sacked ||
						(now !== undefined &&
							[...now.starters, ...now.bench].join() === savedLineup.join()),
			`${label}: the user's saved lineup of his ${savedLineup.length} oldest players, ${gone} of them retired: ${now ? "kept" : "deleted"}`,
		);
	}
	// Most academy players are of the country of their club (seven in ten by the generator).
	const leagues = await loadClubLeagues(db, gameId, seasonNo);
	const people = await db.execute<{
		club_id: number;
		nationality: string | null;
	}>(
		sql`select g.club_id, p.nationality from dugout_game_generation g
			join dugout_player p on p.id = g.player_id
			where g.game_id = ${gameId} and g.kind = 'joined'`,
	);
	const home: { country: string; share: number; n: number }[] =
		CAREER_COUNTRIES.flatMap((country) => {
			const own = people.filter(
				(p) => leagues.get(p.club_id)?.country === country,
			);
			if (own.length === 0) return [];
			const share =
				own.filter((p) => p.nationality === country).length / own.length;
			return [{ country, share, n: own.length }];
		});
	const fromPool = people.filter((p) => poolClubs.has(p.club_id));
	if (fromPool.length > 0) {
		const own = fromPool.filter(
			(p) => p.nationality === poolClubs.get(p.club_id)?.country,
		).length;
		home.push({
			country: EUROPE_POOL.country,
			share: own / fromPool.length,
			n: fromPool.length,
		});
	}
	check(
		home.length > 0 && home.every((h) => h.share > 0.5),
		`${label}: academy players of their club's country: ${home.map((h) => `${h.country} ${(100 * h.share).toFixed(0)}% of ${h.n}`).join(", ")}`,
	);
	await checkAcademyLevels(db, check, gameId, label);
	await checkRetired(db, check, gameId, label);
}

/**
 * The potentials of the academies as this script expects them, written out on purpose like
 * GENERATION_RULES (change them together with GENERATIONS): a normal draw per tier, never below `min`,
 * with a few talents. Outside the market the mean follows the standing of the club: `perOffsetPoint` off
 * for every point of its strength offset above `reference`, and up to `place` more or less by its place
 * of 2024/25 (`poolSpread` times as much in the pool, by the number of the club).
 */
const ACADEMY_RULES = {
	tiers: {
		1: { mean: 52.5, sd: 9, min: 20 },
		2: { mean: 40, sd: 8, min: 14.5 },
		3: { mean: 29, sd: 7.5, min: 10 },
		4: { mean: 28, sd: 7.5, min: 9 },
		5: { mean: 14, sd: 10, min: 7.5 },
	} as Readonly<Record<number, { mean: number; sd: number; min: number }>>,
	talent: { chance: 0.01, mean: 68, sd: 6 },
	reference: 1,
	perOffsetPoint: 0.8,
	place: 7,
	poolSpread: 1.6,
	minPotential: 7.5,
	offsets: { 135: 1, 78: 2, 61: 4, 88: 5, 94: 5 } as Readonly<
		Record<number, number>
	>,
	poolOffset: 12,
	/** More for real squads, and for generated ones in a career whose Premier League has real squads. */
	squadOffset: 8,
	/** Clubs at each end of the pool that are compared. */
	poolEnds: 20,
	/** Standard errors a mean may miss its expected value by. */
	tolerance: 4,
} as const;

/** Mean and variance of the potential of an academy player of a tier, `shift` points off its level. */
function potentialByRules(tier: number, shift: number) {
	const level = ACADEMY_RULES.tiers[tier];
	if (!level) throw new Error(`no academy level of tier ${tier}`);
	const { chance, mean: talent, sd: talentSd } = ACADEMY_RULES.talent;
	const { sd } = level;
	const min =
		shift === 0
			? level.min
			: Math.max(level.min + shift, ACADEMY_RULES.minPotential);
	// The mean of max(min, N(mean, sd)), summed over the distribution.
	let own = 0;
	let weights = 0;
	for (let z = -6; z <= 6; z += 0.01) {
		const w = Math.exp((-z * z) / 2);
		own += w * Math.max(min, level.mean + shift + sd * z);
		weights += w;
	}
	own /= weights;
	return {
		mean: (1 - chance) * own + chance * talent,
		// The floor only narrows the spread, so this is an upper bound.
		variance:
			(1 - chance) * sd ** 2 +
			chance * talentSd ** 2 +
			chance * (1 - chance) * (talent - own) ** 2,
	};
}

/**
 * The potentials of the academy players of the summer before season 2 against ACADEMY_RULES: the mean
 * of every background league, of the pool and of every tier of the market within `tolerance` standard
 * errors of the expected one; the same for the difference between the better and the worse half of the
 * leagues by place (none in the market) and between both ends of the pool. Fails when a career
 * ignores the standings of its clubs.
 */
async function checkAcademyLevels(
	db: DbOrTx,
	check: Check,
	gameId: number,
	label: string,
) {
	const R = ACADEMY_RULES;
	const joiners = await db.execute<{ club_id: number; potential: number }>(
		sql`select club_id, potential from dugout_game_generation
			where game_id = ${gameId} and season_no = 2 and kind = 'joined'`,
	);
	const sources = new Map(
		(
			await db.execute<{ league_api_id: number; squad_source: string }>(
				sql`select cs.league_api_id, cs.squad_source from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage in ('league', 'pool')`,
			)
		).map((r) => [r.league_api_id, r.squad_source]),
	);
	// Real squads are weaker at the same offset; generated ones are brought down to real English ones.
	const real = (league: number) =>
		sources.get(league) === "api" || sources.get(39) === "api"
			? R.squadOffset
			: 0;
	// The place of 2024/25: from the imported results, null for a league without them.
	const table = await db.execute<{
		club_id: number;
		league_api_id: number;
		place: number | null;
		clubs: number;
	}>(
		sql`select x.club_id, cs.league_api_id,
				case when count(f.home_goals) = 0 then null else (row_number() over (
					partition by cs.league_api_id
					order by sum(case when x.gf > x.ga then 3 when x.gf = x.ga then 1 else 0 end) desc nulls last,
						sum(x.gf - x.ga) desc nulls last, sum(x.gf) desc nulls last, x.club_id
				))::int end as place,
				(count(*) over (partition by cs.league_api_id))::int as clubs
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			cross join lateral (values (f.home_club_id, f.home_goals, f.away_goals),
				(f.away_club_id, f.away_goals, f.home_goals)) as x(club_id, gf, ga)
			where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'
			group by x.club_id, cs.league_api_id`,
	);
	type Level = {
		group: string;
		/** 1 for the first club, -1 for the last one; null = its place is not known. */
		ramp: number | null;
		mean: number;
		variance: number;
	};
	const rampOf = (place: number, clubs: number) =>
		1 - (2 * (place - 1)) / (clubs - 1);
	// The academies follow the tier of the season that starts, after the promotions and relegations.
	const leagues = await loadClubLeagues(db, gameId, 2);
	const levels = new Map<number, Level>();
	for (const r of table) {
		const ramp = r.place === null ? null : rampOf(r.place, r.clubs);
		const offset = R.offsets[r.league_api_id];
		const tier = leagues.get(r.club_id)?.tier;
		if (tier === undefined) {
			throw new Error(`club ${r.club_id} without a league in season 2`);
		}
		const shift =
			offset === undefined
				? 0
				: R.perOffsetPoint * (R.reference - offset - real(r.league_api_id)) +
					R.place * (ramp ?? 0);
		levels.set(r.club_id, {
			group:
				offset === undefined
					? `market tier ${tier}`
					: `league ${r.league_api_id}`,
			ramp,
			...potentialByRules(tier, shift),
		});
	}
	const poolClubs = await db.execute<{ club_id: number; nr: number }>(
		sql`select distinct m.club_id, split_part(c.source_key, ':', 3)::int as nr
			from dugout_game_competition gc
			join dugout_squad_member m on m.competition_season_id = gc.competition_season_id
			join dugout_club c on c.id = m.club_id
			where gc.game_id = ${gameId} and gc.stage = 'pool'`,
	);
	for (const { club_id, nr } of poolClubs) {
		const ramp = rampOf(nr, poolClubs.length);
		const offset = R.poolOffset + real(EUROPE_POOL.leagueApiId);
		levels.set(club_id, {
			group: "pool",
			ramp,
			...potentialByRules(
				1,
				R.perOffsetPoint * (R.reference - offset) +
					R.place * R.poolSpread * ramp,
			),
		});
	}
	const rows = joiners.flatMap((j) => {
		const level = levels.get(j.club_id);
		return level ? [{ ...level, potential: Number(j.potential) }] : [];
	});
	type Row = (typeof rows)[number];
	const meanOf = (list: Row[], value: (r: Row) => number) =>
		list.reduce((s, r) => s + value(r), 0) / list.length;
	/** Mean found and expected, and the standard error of the expected one. */
	const stat = (list: Row[]) => ({
		found: meanOf(list, (r) => r.potential),
		expected: meanOf(list, (r) => r.mean),
		error: Math.sqrt(meanOf(list, (r) => r.variance) / list.length),
	});
	const wrong: string[] = [];
	const lines: string[] = [];
	const compare = (
		name: string,
		n: number,
		x: { found: number; expected: number; error: number },
	) => {
		const limit = R.tolerance * x.error;
		const line = `${name} ${x.found.toFixed(1)} of ${x.expected.toFixed(1)} ± ${limit.toFixed(1)} (${n})`;
		lines.push(line);
		if (!(Math.abs(x.found - x.expected) <= limit)) wrong.push(line);
	};
	for (const group of [...new Set(rows.map((r) => r.group))].sort()) {
		const list = rows.filter((r) => r.group === group);
		compare(group, list.length, stat(list));
	}
	const between = (name: string, top: Row[], bottom: Row[]) => {
		if (top.length === 0 || bottom.length === 0) return;
		const [a, b] = [stat(top), stat(bottom)];
		compare(name, top.length + bottom.length, {
			found: a.found - b.found,
			expected: a.expected - b.expected,
			error: Math.hypot(a.error, b.error),
		});
	};
	const halves = (name: string, list: Row[]) =>
		between(
			`${name}: better minus worse half`,
			list.filter((r) => r.ramp !== null && r.ramp > 0),
			list.filter((r) => r.ramp !== null && r.ramp < 0),
		);
	halves(
		"background leagues",
		rows.filter((r) => r.group.startsWith("league")),
	);
	halves(
		"market",
		rows.filter((r) => r.group.startsWith("market")),
	);
	const edge = rampOf(R.poolEnds + 0.5, poolClubs.length);
	const pool = rows.filter((r) => r.group === "pool");
	between(
		`pool: first ${R.poolEnds} minus last ${R.poolEnds}`,
		pool.filter((r) => (r.ramp ?? 0) > edge),
		pool.filter((r) => (r.ramp ?? 0) < -edge),
	);
	check(
		rows.length === joiners.length && rows.length > 0 && wrong.length === 0,
		`${label}: mean potential of ${rows.length} academy players, found of expected by the rules ± ${R.tolerance} standard errors (players): ${lines.join("; ")}${wrong.length > 0 ? `; WRONG: ${wrong.join("; ")}` : ""}`,
	);
}

/** Nobody who retired is in a squad, state or saved lineup, or has a match, goal, session gain or
 * development row from his retired season on; nobody played before he joined. */
async function checkRetired(
	db: DbOrTx,
	check: Check,
	gameId: number,
	label: string,
) {
	const rows = await db.execute<{ player_id: number }>(
		sql`select player_id from dugout_game_player_attributes
			where game_id = ${gameId} and retired_season is not null`,
	);
	const retired = new Set(rows.map((r) => r.player_id));
	const inSquads = [...(await loadGameSquads(db, gameId)).values()]
		.flat()
		.filter((p) => retired.has(p.playerId)).length;
	const [lineup] = await db
		.select()
		.from(schema.gameLineup)
		.where(eq(schema.gameLineup.gameId, gameId));
	const inLineup = lineup
		? [...lineup.starters, ...lineup.bench].filter((p) => retired.has(p)).length
		: 0;
	const [n] = await db.execute<{
		states: number;
		matches: number;
		goals: number;
		gains: number;
		developed: number;
		early: number;
		checked: number;
	}>(
		sql`with r as (
				select player_id, retired_season from dugout_game_player_attributes
				where game_id = ${gameId} and retired_season is not null
			)
			select
				(select count(*) from dugout_game_player_state s join r using (player_id)
					where s.game_id = ${gameId})::int as states,
				(select count(*) from dugout_game_player_match m join r using (player_id)
					where m.game_id = ${gameId} and m.season_no >= r.retired_season)::int as matches,
				(select count(*) from dugout_game_goal g
					join r on r.player_id in (g.player_id, g.assist_player_id)
					where g.game_id = ${gameId} and g.season_no >= r.retired_season)::int as goals,
				(select count(*) from dugout_game_training_session t
					cross join lateral jsonb_array_elements(t.gains) e
					join r on r.player_id = (e->>'playerId')::int
					where t.game_id = ${gameId} and t.season_no >= r.retired_season)::int as gains,
				(select count(*) from dugout_game_player_development d join r using (player_id)
					where d.game_id = ${gameId} and d.season_no >= r.retired_season)::int as developed,
				(select count(*) from dugout_game_player_match m
					join dugout_game_generation j on j.game_id = m.game_id
						and j.player_id = m.player_id and j.kind = 'joined'
					where m.game_id = ${gameId} and m.season_no < j.season_no)::int as early,
				(select count(*) from dugout_game_player_match m
					where m.game_id = ${gameId}
						and m.season_no >= (select min(retired_season) from r))::int as checked`,
	);
	check(
		n !== undefined &&
			inSquads + inLineup + n.states + n.matches + n.goals + n.gains === 0 &&
			n.developed === 0 &&
			n.early === 0,
		`${label}: of ${retired.size} retired players ${inSquads} in a squad, ${inLineup} in the saved lineup, ${n?.states ?? "?"} with a state; since they retired ${n?.matches ?? "?"} of ${n?.checked ?? "?"} appearances, ${n?.goals ?? "?"} goals, ${n?.gains ?? "?"} training gains, ${n?.developed ?? "?"} development rows; ${n?.early ?? "?"} appearances of academy players before they joined`,
	);
}

/**
 * The query procedures of the API without data of a career. Every other query must be called by
 * checkPayloads, so a new one fails the check until it is added there (or here).
 */
const PAYLOADS_WITHOUT_CAREER = /^(data\.|health$)/;

/** Whether an answer has a `potential` key in the form it is sent (superjson). */
const leaksPotential = (payload: unknown) =>
	/"potential"\s*:/.test(superjson.stringify(payload));

/**
 * What the API sends about the career at the start of a season, through the routers: no answer has a
 * `potential` key (only stars may leave the server), and the stars are there for somebody. Covers
 * every query of the routers; match.view needs a live match and is checked in playSteps. The user
 * must hold a club.
 */
async function checkPayloads(
	db: DbOrTx,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
	label: string,
) {
	const [who] = await db.execute<{
		coach_id: number;
		club_id: number;
		season_no: number;
	}>(
		sql`select h.id as coach_id, h.club_id, g.season_no from dugout_game g
			join dugout_game_coach h on h.game_id = g.id and h.is_human
			where g.id = ${gameId} and h.club_id is not null`,
	);
	const of = await db.execute<{
		kind: string;
		player_id: number;
		club: number;
	}>(
		sql`select distinct on (kind) kind, player_id, club_id as club
			from dugout_game_generation where game_id = ${gameId} order by kind, player_id`,
	);
	const joined = of.find((g) => g.kind === "joined");
	const retired = of.find((g) => g.kind === "retired");
	if (!who || !joined || !retired) {
		check(
			false,
			`${label} payloads: the user has a club, and somebody joined and retired`,
		);
		return;
	}
	const g = { gameId };
	const lineup = await api.game.lineup(g);
	const starters = lineup.squad.slice(0, 11).map((p) => p.playerId);
	const tactic = { formation: "4-4-2", style: "balanced" } as const;
	const calls: Record<string, Promise<unknown>[]> = {
		"game.worldClubs": [api.game.worldClubs()],
		"game.list": [api.game.list()],
		"game.countries": [api.game.countries(g)],
		"game.startSwap": [api.game.startSwap(g)],
		"game.offers": [api.game.offers(g)],
		"game.roundScreen": [api.game.roundScreen(g)],
		"game.inbox": [api.game.inbox(g)],
		"game.inboxUnread": [api.game.inboxUnread(g)],
		"game.coachWindows": [api.game.coachWindows(g)],
		"game.transfers": [api.game.transfers(g)],
		"game.transferMarket": [api.game.transferMarket(g)],
		"game.records": [api.game.records(g)],
		"game.cup": [
			api.game.cup({ gameId, cup: LEAGUE_CUP_ID }),
			api.game.cup({ gameId, cup: FA_CUP_ID }),
			api.game.cup({ gameId, cup: COPA_DEL_REY_ID }),
			api.game.cup({ gameId, cup: COMMUNITY_SHIELD_ID }),
			api.game.cup({ gameId, cup: SUPERCOPA_ID }),
		],
		"game.ranking": [api.game.ranking(g)],
		"game.coach": [api.game.coach({ gameId, coachId: who.coach_id })],
		"game.club": [who.club_id, joined.club, retired.club].map((clubId) =>
			api.game.club({ gameId, clubId }),
		),
		"game.player": [
			joined.player_id,
			retired.player_id,
			...lineup.squad
				.filter((p) => p.potentialStars !== null)
				.slice(0, 1)
				.map((p) => p.playerId),
		].map((playerId) => api.game.player({ gameId, playerId })),
		"game.season": [api.game.season({ gameId, seasonNo: who.season_no - 1 })],
		"game.history": [api.game.history(g)],
		"game.lineup": [Promise.resolve(lineup)],
		"game.lineupProblems": [api.game.lineupProblems(g)],
		"game.aiLineup": [
			api.game.aiLineup({ gameId, formation: tactic.formation }),
		],
		"game.ratings": [api.game.ratings({ gameId, ...tactic, starters })],
		"game.development": [
			api.game.development({ gameId, seasonNo: who.season_no - 1 }),
		],
		"game.training": [api.game.training(g)],
		"game.paidTraining": [api.game.paidTraining(g)],
		"match.view": [api.match.view(g)],
	};
	const leaks: string[] = [];
	// The new-career screen needs the whole world: in a database without the leagues left out by
	// --countries or without the European pool, which such a career has not either, it must refuse,
	// naming only those.
	const worldRefused = (e: unknown): boolean => {
		const cause = e instanceof Error ? e.cause : undefined;
		if (countries === undefined || !isAppError(cause, "worldNotLoaded"))
			return false;
		const missing = String(cause.params?.leagues ?? "").split(",");
		return missing.every(
			(id) =>
				Number(id) === EUROPE_POOL.leagueApiId ||
				(findCareerLeague(Number(id)) !== undefined &&
					!expectedLeagues.includes(Number(id))),
		);
	};
	let refusals = 0;
	let answers = 0;
	for (const [name, list] of Object.entries(calls)) {
		for (const r of await Promise.allSettled(list)) {
			if (r.status === "rejected") {
				if (name === "game.worldClubs" && worldRefused(r.reason)) refusals++;
				else leaks.push(`${name} failed: ${r.reason}`);
			} else {
				answers++;
				if (leaksPotential(r.value)) leaks.push(name);
			}
		}
	}
	const uncalled = Object.entries(appRouter._def.procedures).flatMap(
		([name, p]) =>
			(p as { _def: { type: string } })._def.type === "query" &&
			!PAYLOADS_WITHOUT_CAREER.test(name) &&
			!(name in calls)
				? [name]
				: [],
	);
	const stars = lineup.squad.filter((p) => p.potentialStars !== null).length;
	check(
		leaks.length === 0 && uncalled.length === 0 && stars > 0,
		`${label} payloads: ${answers} answers of ${Object.keys(calls).length} queries, ${leaks.length} with a potential key or an error${leaks.length > 0 ? ` (${leaks.join(", ")})` : ""}, ${uncalled.length} queries not checked${uncalled.length > 0 ? ` (${uncalled.join(", ")})` : ""}${refusals > 0 ? "; new career refused: the leagues left out by --countries are not loaded" : ""}; stars for ${stars} of ${lineup.squad.length} players of the user's squad`,
	);
}

/** A cup round of a season with the message of its draw. */
type DrawnRound = {
	seasonNo: number;
	cup: CupId;
	round: number;
	position: number;
	/** The user's club when the round was looked at, and its opponent in it (null = not in it). */
	clubId: number;
	opponentClubId: number | null;
};

/** What the four screens of the API tell of a cup round. */
async function drawOnScreens(
	api: ReturnType<typeof createCaller>,
	gameId: number,
	r: DrawnRound,
) {
	const [screen, cup, club, inbox] = await Promise.all([
		api.game.roundScreen({ gameId }),
		api.game.cup({ gameId, cup: r.cup }),
		api.game.club({ gameId, clubId: r.clubId }),
		api.game.inbox({ gameId }),
	]);
	const message = inbox.messages.find(
		(m) =>
			m.kind === "cupDraw" &&
			m.seasonNo === r.seasonNo &&
			"cup" in m.params &&
			m.params.cup === r.cup &&
			m.params.round === r.round,
	);
	const params =
		message && "opponentClubId" in message.params ? message.params : null;
	const own = r.opponentClubId !== null;
	const onCup = cup.rounds.find((x) => x.round === r.round);
	const ownOnCup = cup.ownMatches.some((m) => m.round === r.round);
	const onClub = club.fixtures.find(
		(f) => f.cup === r.cup && f.round === r.round,
	);
	return {
		screen,
		/** The cup screen, the club page and the inbox keep the pairs back. */
		hidden:
			onCup?.drawPending === true &&
			!ownOnCup &&
			onClub === undefined &&
			message?.drawPending === true &&
			params?.opponentClubId === null &&
			Object.keys(message.clubNames).length === 0,
		/** They tell them, with the user's opponent when he is in the round. */
		shown:
			onCup?.drawPending === false &&
			onCup.matches.length > 0 &&
			ownOnCup === own &&
			(onClub?.opponentClubId ?? null) === r.opponentClubId &&
			message?.drawPending === false &&
			params?.opponentClubId === r.opponentClubId &&
			Object.keys(message.clubNames).length === (own ? 1 : 0),
		played: onCup?.matches.every((m) => m.result !== null) === true,
		unread: message?.readAt === null,
	};
}

/**
 * The cup draws the user has not seen (drawPending), over the positions of a run: `at` before a
 * position is played, `live` during his match there, `report` at the end of season 1.
 */
function drawWatch(
	db: DbOrTx,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
) {
	/** Announced rounds marked as seen; unseen rounds at their cup position, with his match, live and played. */
	const seen = { marked: 0, atCup: 0, withMatch: 0, live: 0, played: 0 };
	let left: DrawnRound | null = null;

	/** The unseen draws of the season whose round is at `position`, from the stored messages. */
	const unseenAt = async (
		seasonNo: number,
		position: number,
		clubId: number,
	): Promise<DrawnRound[]> => {
		const rows = await db.execute<{
			cup: number;
			round: number;
			opponent: number | null;
		}>(
			sql`select (m.params->>'cup')::int as cup, (m.params->>'round')::int as round,
					(select case when f.home_club_id = ${clubId} then f.away_club_id else f.home_club_id end
						from dugout_game_competition gc
						join dugout_competition_season cs on cs.id = gc.competition_season_id
						join dugout_fixture f on f.competition_season_id = gc.competition_season_id
						where gc.game_id = m.game_id and gc.season_no = m.season_no and gc.stage = 'cup'
							and cs.league_api_id = (m.params->>'cup')::int
							and f.round = (m.params->>'round')::int
							and (f.home_club_id = ${clubId} or f.away_club_id = ${clubId})) as opponent
				from dugout_game_message m
				where m.game_id = ${gameId} and m.season_no = ${seasonNo} and m.kind = 'cupDraw'
					and m.position = ${position} and m.params->>'seen' is null`,
		);
		return rows.map((r) => ({
			seasonNo,
			position,
			clubId,
			cup: r.cup as CupId,
			round: r.round,
			opponentClubId: r.opponent,
		}));
	};

	const at = async (seasonNo: number, step: number, clubId: number) => {
		// The round left unseen at its cup position has been played since: nothing hides it now.
		if (left !== null && left.seasonNo === seasonNo && left.position < step) {
			const r: DrawnRound = left;
			left = null;
			if (r.clubId === clubId) {
				const now = await drawOnScreens(api, gameId, r);
				const pending = await loadPendingDraws(db, gameId);
				seen.played++;
				check(
					now.shown && now.played && !pending.has(`${r.cup}:${r.round}`),
					`cup draw never seen, ${CUP_DEFS[r.cup].name} round ${r.round} played at ${r.position}: shown at position ${step} ${now.shown}, with results ${now.played}`,
				);
			}
		}
		const screen = await api.game.roundScreen({ gameId });
		const { cup, upcomingCup: next } = screen;
		if (CALENDAR.isCupPosition(step)) {
			const waiting = (await unseenAt(seasonNo, step, clubId)).find(
				(r) => r.cup === cup?.cup,
			);
			if (!waiting) {
				if (cup?.drawPending) {
					check(
						false,
						`cup draw: pending at position ${step} without an unseen message`,
					);
				}
				return;
			}
			const now = await drawOnScreens(api, gameId, waiting);
			seen.atCup++;
			if (waiting.opponentClubId !== null) seen.withMatch++;
			left = waiting;
			check(
				cup?.drawPending === true &&
					cup.ownFixture === null &&
					cup.fixtures.length === 0 &&
					screen.nextMatch === null &&
					now.hidden,
				`cup draw not seen, ${CUP_DEFS[waiting.cup].name} round ${waiting.round} at its position ${step} (opponent ${waiting.opponentClubId ?? "none"}): round screen pending ${cup?.drawPending}, own match ${cup?.ownFixture === null ? "hidden" : "shown"}, ${cup?.fixtures.length ?? "?"} pairs listed; cup, club and inbox hidden ${now.hidden}`,
			);
			return;
		}
		if (seen.marked > 0 || !next || next.matches.length === 0) return;
		const announced = (
			await unseenAt(
				seasonNo,
				CALENDAR.positionOfCupRound(next.cup, next.round),
				clubId,
			)
		).find((r) => r.cup === next.cup);
		if (!announced || announced.opponentClubId === null) return;
		const before = await drawOnScreens(api, gameId, announced);
		const input = { gameId, cup: next.cup, round: next.round };
		await api.game.markDrawSeen(input);
		await api.game.markDrawSeen(input);
		const after = await drawOnScreens(api, gameId, announced);
		const upcoming = after.screen.upcomingCup;
		seen.marked++;
		check(
			next.drawPending &&
				next.ownFixture === null &&
				before.hidden &&
				before.unread &&
				upcoming?.drawPending === false &&
				upcoming.ownFixture !== null &&
				after.shown &&
				after.unread,
			`cup draw of ${CUP_DEFS[next.cup].name} round ${next.round} announced at position ${step}: pending ${next.drawPending}, own match ${next.ownFixture === null ? "hidden" : "shown"}, cup, club and inbox hidden ${before.hidden}; after markDrawSeen (twice) opponent ${upcoming?.ownFixture?.opponent ?? "none"}, all shown ${after.shown}, message unread ${after.unread}`,
		);
	};

	/** During the user's match of a round left unseen its pairs are known. */
	const live = async (seasonNo: number, step: number) => {
		if (left?.seasonNo !== seasonNo || left.position !== step) return;
		const now = await drawOnScreens(api, gameId, left);
		const { cup } = now.screen;
		seen.live++;
		check(
			now.shown && cup?.drawPending === false && cup.fixtures.length > 0,
			`cup draw not seen, ${CUP_DEFS[left.cup].name} round ${left.round}: shown during the user's match ${now.shown}`,
		);
	};

	/**
	 * `startedIn`: the country the career started in. A club of Spain's lowest league plays only the
	 * Copa, and many of them not even that, so there the counts are required only as far as the user's
	 * matches in it go: the first one is marked as seen, the second one left unseen.
	 */
	const report = async (startedIn: CareerCountry) => {
		const line = `cup draws in season 1: ${seen.marked} marked as seen when announced; ${seen.atCup} unseen at the cup position (${seen.withMatch} with the user's match, ${seen.live} looked at during it), ${seen.played} shown once played`;
		const marked = seen.marked > 0;
		const unseen = seen.withMatch > 0 && seen.live > 0 && seen.played > 0;
		if (startedIn !== "Spain") {
			check(marked && unseen, `${line} (each at least 1)`);
			return;
		}
		const [copa] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from dugout_game_coach_match m
				join dugout_game_coach h on h.id = m.coach_id and h.is_human
				join dugout_fixture f on f.id = m.fixture_id
				join dugout_competition_season cs on cs.id = f.competition_season_id
				where m.game_id = ${gameId} and m.season_no = 1
					and cs.league_api_id = ${COPA_DEL_REY_ID}`,
		);
		const own = copa?.n ?? 0;
		const told = `${line}; ${own} matches of the user in the Copa del Rey`;
		if (own === 0) console.log(`${told} (informational)`);
		else {
			check(
				marked && (own < 2 || unseen),
				`${told} (${own < 2 ? "marked at least 1, the rest informational" : "each at least 1"})`,
			);
		}
	};
	return { at, live, report };
}

/**
 * What the round screen sends of Spain's play-offs at position `step`: every match of the positions
 * already played with its result, and no result, winner or pair of this position and the later ones.
 */
async function checkPlayoffReveal(
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
	step: number,
	label: string,
) {
	const { playoffs } = await api.game.roundScreen({ gameId });
	const spain = (playoffs?.ladders ?? []).filter(
		(l) => careerLeagueOf(l.leagueApiId).country === "Spain",
	);
	const ties = spain.flatMap((l) => [
		...l.semis,
		...(l.finalTie ? [l.finalTie] : []),
	]);
	const at = (round: number) => CALENDAR.positionOfPlayoffRound(round, "Spain");
	const legs = ties.flatMap((t) => t.legs);
	const wrong = legs.filter((m) => (m.result !== null) !== at(m.round) < step);
	const early = ties.filter(
		(t) => t.winnerClubId !== null && t.legs.some((m) => at(m.round) >= step),
	);
	const finals = spain.filter((l) => l.finalTie).length;
	const expected = step >= at(3) ? 8 : 0;
	check(
		spain.length === 9 &&
			wrong.length === 0 &&
			early.length === 0 &&
			finals === expected,
		`${label}: the round screen shows ${spain.length}/9 Spanish play-off competitions, ${legs.length} matches, ${wrong.length} with a result too early or missing, ${early.length} winners too early, ${finals}/${expected} finals`,
	);
}

type MoveRow = {
	season_no: number;
	window: "summer" | "winter";
	seq: number;
	position: number;
	coach_id: number;
	club_id: number;
	kind: "sacked" | "hired";
	reason: string | null;
	source: string | null;
	from_club_id: number | null;
};

async function loadMoves(db: DbOrTx, gameId: number): Promise<MoveRow[]> {
	return db.execute<MoveRow>(
		sql`select season_no, "window", seq, position, coach_id, club_id, kind, reason, source,
				from_club_id
			from dugout_game_coach_move where game_id = ${gameId}
			order by season_no, position, seq`,
	);
}

/** Sackings by reason and hires by source of every window logged so far. */
function marketSummary(moves: MoveRow[]): string[] {
	const windows = new Map<string, MoveRow[]>();
	for (const m of moves) {
		const key = `season ${m.season_no} ${m.window} (position ${m.position})`;
		windows.set(key, [...(windows.get(key) ?? []), m]);
	}
	return [...windows].map(([key, ms]) => {
		const count = (xs: (string | null)[]) => {
			const by = new Map<string, number>();
			for (const x of xs) by.set(x ?? "?", (by.get(x ?? "?") ?? 0) + 1);
			return [...by].map(([k, n]) => `${k} ${n}`).join(", ") || "-";
		};
		const sacked = ms.filter((m) => m.kind === "sacked");
		const hired = ms.filter((m) => m.kind === "hired");
		return `${key}: sacked ${sacked.length} (${count(sacked.map((m) => m.reason))}), hired ${hired.length} (${count(hired.map((m) => m.source))})`;
	});
}

/**
 * The borders in the markets of the career so far. The coach market is one for all countries: only the
 * source of a hire is checked (`new` when, and only when, the coach had no club before the move, from
 * his spells) and that every club hiring, left or offered is in a league of the career; the hires and
 * the user's offers from another country than the coach's last club are counted, and printed in a
 * career of several countries. So are the transfers, one market too: both clubs must be in a league of
 * the career.
 */
async function checkBorders(
	db: DbOrTx,
	check: Check,
	gameId: number,
	label: string,
	moves: MoveRow[],
) {
	const leagues = await loadClubLeagues(db, gameId, 1);
	const countryOf = (clubId: number | null | undefined) =>
		clubId == null ? undefined : leagues.get(clubId)?.country;
	const spells = await db.execute<{
		coach_id: number;
		club_id: number;
		from_season: number;
		from_position: number;
	}>(
		sql`select coach_id, club_id, from_season, from_position from dugout_game_coach_spell
			where game_id = ${gameId} order by from_season, from_position`,
	);
	/** The club of the coach's last spell that began before a window. */
	const clubBefore = (coachId: number, seasonNo: number, position: number) =>
		spells
			.filter(
				(s) =>
					s.coach_id === coachId &&
					(s.from_season < seasonNo ||
						(s.from_season === seasonNo && s.from_position < position)),
			)
			.at(-1)?.club_id;
	const hired = moves.filter((m) => m.kind === "hired");
	const badHires = hired.filter((m) => {
		const last = clubBefore(m.coach_id, m.season_no, m.position);
		return (
			countryOf(m.club_id) === undefined ||
			(m.source === "new") !== (last === undefined) ||
			(m.from_club_id !== null && m.from_club_id !== last)
		);
	});
	/** "from -> to" when the club is in another country than the coach's last one before the move. */
	const crossing = (m: {
		coach_id: number;
		club_id: number;
		season_no: number;
		position: number;
	}): string[] => {
		const from = countryOf(clubBefore(m.coach_id, m.season_no, m.position));
		const to = countryOf(m.club_id);
		return from === undefined || from === to ? [] : [`${from} -> ${to}`];
	};
	const offers = await db.execute<{
		coach_id: number;
		club_id: number;
		season_no: number;
		position: number;
	}>(
		sql`select h.id as coach_id, o.club_id, o.season_no, o.created_position as position
			from dugout_game_coach_offer o
			join dugout_game_coach h on h.game_id = o.game_id and h.is_human
			where o.game_id = ${gameId}`,
	);
	const badOffers = offers.filter((o) => countryOf(o.club_id) === undefined);
	const transfers = await loadTransferLedger(db, gameId);
	const { crossings, unknown } = borderCrossings(leagues, transfers);
	const per = (clubIds: number[]) =>
		MARKET_COUNTRIES.map(
			(c) => `${c} ${clubIds.filter((id) => countryOf(id) === c).length}`,
		).join(", ");
	check(
		badHires.length === 0 && badOffers.length === 0 && unknown === 0,
		`${label}: markets and countries: ${badHires.length} of ${hired.length} hires with a wrong source or club (${per(hired.map((m) => m.club_id))}), ${badOffers.length} of ${offers.length} offers of an unknown club (${per(offers.map((o) => o.club_id))}), ${unknown} of ${transfers.length} transfers with an unknown club (${per(transfers.map((t) => t.to_club_id))})`,
	);
	if (ofSeveralCountries(leagues)) {
		console.log(
			`${label}: cross-border hires ${tally(hired.flatMap(crossing))} of ${hired.length}, cross-border offers ${tally(offers.flatMap(crossing))} of ${offers.length}, cross-border transfers ${tally(crossings)} of ${transfers.length}`,
		);
	}
}

/**
 * The leagues played in the background only: none of their clubs or coaches is in a move, offer,
 * transfer, request to leave or paid session, every club keeps the coach it started with, and in
 * season 2 every league has the same clubs. The pages of a club of each league, its coach and a player:
 * the country of the league, and points without a place. Nothing to check in a career without them.
 */
async function checkBackgroundLeagues(
	db: DbOrTx,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
	seasonNo: number,
) {
	const clubsOf = async (season: number) =>
		new Map(
			(await loadMembership(db, gameId, season))
				.filter((m) => !isMarketCountry(careerLeagueOf(m.leagueApiId).country))
				.map((m) => [m.clubId, m.leagueApiId]),
		);
	const first = await clubsOf(1);
	if (first.size === 0) return;
	const now = await clubsOf(seasonNo);
	const moved = [...first].filter(([id, league]) => now.get(id) !== league);
	const clubs = sql`${`{${[...first.keys()].join(",")}}`}::int[]`;
	const [n] = await db.execute<Record<string, number>>(
		sql`select
				(select count(*) from dugout_game_coach_move where game_id = ${gameId} and kind = 'sacked'
					and club_id = any(${clubs}))::int as sackings,
				(select count(*) from dugout_game_coach_move where game_id = ${gameId} and kind = 'hired'
					and (club_id = any(${clubs}) or from_club_id = any(${clubs})))::int as hires,
				(select count(*) from dugout_game_coach_offer where game_id = ${gameId}
					and club_id = any(${clubs}))::int as offers,
				(select count(*) from dugout_game_transfer where game_id = ${gameId}
					and (from_club_id = any(${clubs}) or to_club_id = any(${clubs})))::int as transfers,
				(select count(*) from dugout_game_leave_request where game_id = ${gameId}
					and club_id = any(${clubs}))::int as requests,
				(select count(*) from dugout_game_training_session where game_id = ${gameId}
					and club_id = any(${clubs}))::int as sessions,
				(select count(*) from dugout_game_coach_spell where game_id = ${gameId}
					and club_id = any(${clubs}) and from_season = 1 and to_season is null)::int as kept,
				(select count(*) from dugout_game_coach_spell where game_id = ${gameId}
					and club_id = any(${clubs}))::int as spells`,
	);
	const { kept, spells, ...market } = n ?? {};
	check(
		n !== undefined &&
			Object.values(market).every((x) => x === 0) &&
			kept === first.size &&
			spells === first.size &&
			moved.length === 0 &&
			now.size === first.size,
		`background leagues (${first.size} clubs): ${Object.entries(market)
			.map(([what, x]) => `${x} ${what}`)
			.join(
				", ",
			)}; ${kept}/${first.size} coaches since the start; season ${seasonNo}: ${moved.length} clubs in another league, ${now.size} clubs`,
	);
	const wrong: string[] = [];
	const oneOfEach = new Map(
		[...first].map(([clubId, league]) => [league, clubId]),
	);
	for (const [league, clubId] of oneOfEach) {
		const { country } = careerLeagueOf(league);
		const club = await api.game.club({ gameId, clubId });
		if (club.header.country !== country)
			wrong.push(`country of club ${clubId}`);
		const playerId = club.squad[0]?.playerId ?? 0;
		const player = await api.game.player({ gameId, playerId });
		if (player.header.club?.country !== country) {
			wrong.push(`country of player ${playerId}`);
		}
		const coachId = club.header.coach?.coachId ?? 0;
		const coach = await api.game.coach({ gameId, coachId });
		if (
			coach.status.league?.leagueApiId !== league ||
			!(coach.status.points > 0) ||
			coach.status.rank !== null ||
			coach.status.rankChange !== 0 ||
			coach.ranking.rank !== null ||
			coach.ranking.bestRank !== null ||
			coach.ranking.bestRankSeason !== null ||
			coach.achievements.some((a) => a.id === "top10")
		) {
			wrong.push(`page of coach ${coachId}`);
		}
	}
	check(
		wrong.length === 0,
		`background leagues: pages of a club, its coach and a player of ${oneOfEach.size} leagues: ${wrong.join(", ") || "right"}`,
	);
}

/** The European pool as the smoke expects it, apart from the config of the game. */
const POOL_RULES = { clubs: 100, countries: 40, tier: 1 } as const;

/**
 * The European pool of a career of the whole world: one competition row, of season 1 only, 100 clubs
 * with squads within the bounds of TRANSFER_RULES, none of them or of their players in a coach seat,
 * spell, goal, move, transfer, request, session, state, match or result; the club pages of the first
 * and the last club and the page of a player of each through the API, without a raw potential. A
 * career of --countries has no pool at all.
 */
async function checkPool(
	db: DbOrTx,
	api: ReturnType<typeof createCaller>,
	check: Check,
	gameId: number,
) {
	const rows = await db.execute<{
		season_no: number;
		tier: number;
		league_api_id: number;
	}>(
		sql`select gc.season_no, gc.tier, cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.stage = 'pool'`,
	);
	if (countries !== undefined) {
		check(
			rows.length === 0,
			`no European pool with --countries: ${rows.length}`,
		);
		return;
	}
	const pool = await loadPoolClubs(db, gameId);
	check(
		rows.length === 1 &&
			rows[0]?.season_no === 1 &&
			rows[0].tier === POOL_RULES.tier &&
			rows[0].league_api_id === EUROPE_POOL.leagueApiId &&
			pool.size === POOL_RULES.clubs &&
			new Set([...pool.values()].map((c) => c.country)).size ===
				POOL_RULES.countries,
		`European pool: ${rows.length} competition rows (season ${rows[0]?.season_no ?? "-"}, tier ${rows[0]?.tier ?? "-"}), ${pool.size} clubs of ${new Set([...pool.values()].map((c) => c.country)).size} countries`,
	);
	const squads = await loadGameSquads(db, gameId, [...pool.keys()]);
	const B = TRANSFER_RULES;
	const outside = [...pool.keys()].filter((c) => {
		const squad = squads.get(c) ?? [];
		return (
			squad.length < B.squadMin ||
			squad.length > B.squadMax ||
			Object.entries(B.positions).some(
				([position, min]) =>
					squad.filter((p) => p.position === position).length < min,
			)
		);
	});
	const sizes = [...squads.values()].map((s) => s.length);
	check(
		outside.length === 0,
		`European pool: squads of ${Math.min(...sizes)}-${Math.max(...sizes)} players, ${outside.length} outside the bounds`,
	);
	const clubs = sql`${`{${[...pool.keys()].join(",")}}`}::int[]`;
	const players = sql`(select player_id from dugout_game_player_attributes
		where game_id = ${gameId} and club_id = any(${clubs}))`;
	const [n] = await db.execute<Record<string, number>>(
		sql`select
				(select count(*) from dugout_game_coach where game_id = ${gameId}
					and club_id = any(${clubs}))::int as coaches,
				(select count(*) from dugout_game_coach_spell where game_id = ${gameId}
					and club_id = any(${clubs}))::int as spells,
				(select count(*) from dugout_game_coach_season where game_id = ${gameId}
					and club_id = any(${clubs}))::int as goals,
				(select count(*) from dugout_game_coach_match where game_id = ${gameId}
					and club_id = any(${clubs}))::int as points,
				(select count(*) from dugout_game_coach_move where game_id = ${gameId}
					and (club_id = any(${clubs}) or from_club_id = any(${clubs})))::int as moves,
				(select count(*) from dugout_game_coach_offer where game_id = ${gameId}
					and club_id = any(${clubs}))::int as offers,
				(select count(*) from dugout_game_transfer where game_id = ${gameId}
					and (from_club_id = any(${clubs}) or to_club_id = any(${clubs})))::int as transfers,
				(select count(*) from dugout_game_leave_request where game_id = ${gameId}
					and club_id = any(${clubs}))::int as requests,
				(select count(*) from dugout_game_training_session where game_id = ${gameId}
					and club_id = any(${clubs}))::int as sessions,
				(select count(*) from dugout_game_player_state where game_id = ${gameId}
					and player_id in ${players})::int as states,
				(select count(*) from dugout_game_player_match where game_id = ${gameId}
					and player_id in ${players})::int as appearances`,
	);
	check(
		n !== undefined && Object.values(n).every((x) => x === 0),
		`European pool: ${Object.entries(n ?? {})
			.map(([what, x]) => `${x} ${what}`)
			.join(", ")}`,
	);
	const keys = await db
		.select({ id: schema.club.id, sourceKey: schema.club.sourceKey })
		.from(schema.club)
		.where(inArray(schema.club.id, [...pool.keys()]));
	const wrong: string[] = [];
	for (const nr of [1, POOL_RULES.clubs]) {
		const clubId = keys.find((k) => k.sourceKey === `pool:EU:${nr}`)?.id;
		if (clubId === undefined) {
			wrong.push(`no club ${nr}`);
			continue;
		}
		const page = await api.game.club({ gameId, clubId });
		const squad = squads.get(clubId) ?? [];
		if (
			page.header.league !== null ||
			page.header.coach !== null ||
			page.header.country !== pool.get(clubId)?.country ||
			page.header.name !== EUROPE_POOL.clubs[nr - 1]?.name ||
			page.squad.length !== squad.length ||
			page.leagueTable !== null ||
			page.fixtures.length + page.coaches.length + page.seasons.length > 0 ||
			leaksPotential(page)
		) {
			wrong.push(`page of club ${clubId}`);
		}
		const best = squad[0];
		if (!best) continue;
		const player = await api.game.player({ gameId, playerId: best.playerId });
		if (
			player.header.name !== best.name ||
			player.header.club?.country !== pool.get(clubId)?.country ||
			player.season.apps !== 0 ||
			leaksPotential(player)
		) {
			wrong.push(`page of player ${best.playerId}`);
		}
	}
	check(
		wrong.length === 0,
		`European pool: pages of the first and last club and their best players: ${wrong.join(", ") || "right"}`,
	);
}

/**
 * The coach market invariants after the windows so far: every league club of the current season
 * (tiers 1-5) has exactly one coach; the human has at most one open spell, his club is the one of
 * that spell (none when unemployed), his first spell starts the career, every later spell has his
 * hire and every closed one his sacking or poaching, and no offer of his is pending; every
 * unemployed coach was last sacked
 * and every employed coach who moved was last hired by his club; spells do not overlap per coach or
 * per club; every spell start after the career start, every closed spell and every move match each
 * other; every ledger row lies in a spell of its coach at its club; the season rows of `seasonNo`
 * have exactly one open row per league club (its current coach in the current season), and one row
 * left in the winter per club a coach left then. The sources of the hires are right and the clubs of
 * the transfers known (checkBorders). Prints the windows' moves.
 */
async function checkCoachMarket(
	db: DbOrTx,
	check: Check,
	gameId: number,
	label: string,
) {
	const [g] = await db.execute<{ season_no: number }>(
		sql`select season_no from dugout_game where id = ${gameId}`,
	);
	const seasonNo = g?.season_no ?? 0;
	const moves = await loadMoves(db, gameId);
	for (const line of marketSummary(moves)) console.log(`coach window ${line}`);
	await checkBorders(db, check, gameId, label, moves);
	const [clubs] = await db.execute<{
		world: number;
		without: number;
		two: number;
		outside: number;
	}>(
		sql`with w as (
				select distinct f.home_club_id as club_id
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
			), c as (
				select club_id, count(*) as n from dugout_game_coach
				where game_id = ${gameId} and club_id is not null group by club_id
			)
			select (select count(*) from w)::int as world,
				(select count(*) from w left join c using (club_id) where c.n is null)::int as without,
				(select count(*) from c where n > 1)::int as two,
				(select count(*) from c where club_id not in (select club_id from w))::int as outside`,
	);
	check(
		clubs !== undefined &&
			clubs.world > 0 &&
			clubs.without === 0 &&
			clubs.two === 0 &&
			clubs.outside === 0,
		`${label}: every club of tiers 1-5 has one coach: ${clubs?.world ?? "?"} clubs, ${clubs?.without ?? "?"} without, ${clubs?.two ?? "?"} with two, ${clubs?.outside ?? "?"} coaches at clubs outside the world`,
	);
	const [human] = await db.execute<{
		club_id: number | null;
		spells: number;
		open: number;
		open_club: number | null;
		from_start: number;
		closed: number;
		hires: number;
		ends: number;
		pending: number;
	}>(
		sql`select h.club_id,
				(select count(*) from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id)::int as spells,
				(select count(*) from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id and s.to_season is null)::int
					as open,
				(select s.club_id from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id and s.to_season is null
					order by s.from_season desc, s.from_position desc limit 1) as open_club,
				(select count(*) from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id
						and s.from_season = 1 and s.from_position = ${SEASON_START})::int as from_start,
				(select count(*) from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id and s.to_season is not null)::int
					as closed,
				(select count(*) from dugout_game_coach_move m
					where m.game_id = h.game_id and m.coach_id = h.id and m.kind = 'hired')::int as hires,
				(select count(*) from dugout_game_coach_move m
					where m.game_id = h.game_id and m.coach_id = h.id
						and (m.kind = 'sacked' or m.source = 'poached'))::int as ends,
				(select count(*) from dugout_game_coach_offer o
					where o.game_id = h.game_id and o.decided_at is null)::int as pending
			from dugout_game_coach h where h.game_id = ${gameId} and h.is_human`,
	);
	check(
		human !== undefined &&
			human.open <= 1 &&
			human.club_id === (human.open === 1 ? human.open_club : null) &&
			human.from_start === 1 &&
			human.hires === human.spells - 1 &&
			human.ends === human.closed &&
			human.pending === 0,
		`${label}: the human's club ${human?.club_id ?? "none (unemployed)"} = his open spell's (${human?.open ?? "?"} open, club ${human?.open_club ?? "-"}); ${human?.spells ?? "?"} spells (${human?.from_start ?? "?"} from the career start, ${human?.closed ?? "?"} closed), ${human?.hires ?? "?"} hires, ${human?.ends ?? "?"} sackings/poachings; ${human?.pending ?? "?"} offers pending`,
	);
	const coaches = await db.execute<{ id: number; club_id: number | null }>(
		sql`select id, club_id from dugout_game_coach where game_id = ${gameId}`,
	);
	const lastMove = new Map<number, MoveRow>();
	for (const m of moves) lastMove.set(m.coach_id, m);
	const badState = coaches.filter((c) => {
		const last = lastMove.get(c.id);
		if (c.club_id === null) return last?.kind !== "sacked";
		return (
			last !== undefined &&
			(last.kind !== "hired" || last.club_id !== c.club_id)
		);
	});
	const unemployed = coaches.filter((c) => c.club_id === null).length;
	const sacked = moves.filter((m) => m.kind === "sacked");
	const rehired = new Set(
		sacked
			.filter((s) =>
				moves.some(
					(m) =>
						m.kind === "hired" &&
						m.coach_id === s.coach_id &&
						(m.season_no > s.season_no ||
							(m.season_no === s.season_no && m.position > s.position)),
				),
			)
			.map((s) => `${s.season_no}:${s.position}:${s.coach_id}`),
	).size;
	check(
		badState.length === 0,
		`${label}: sacked coaches unemployed or rehired: ${sacked.length} sackings, ${rehired} rehired later, ${unemployed} unemployed now; ${badState.length} coaches whose club disagrees with their last move${
			badState.length > 0
				? ` (${badState
						.slice(0, 5)
						.map((c) => c.id)
						.join(", ")})`
				: ""
		}`,
	);
	const [overlaps] = await db.execute<{
		coach: number;
		club: number;
		empty: number;
	}>(
		sql`select
				(select count(*) from dugout_game_coach_spell a
					join dugout_game_coach_spell b on b.game_id = a.game_id and b.coach_id = a.coach_id
						and (a.from_season, a.from_position) < (b.from_season, b.from_position)
					where a.game_id = ${gameId}
						and (a.to_season is null
							or (a.to_season, a.to_position) > (b.from_season, b.from_position)))::int as coach,
				(select count(*) from dugout_game_coach_spell a
					join dugout_game_coach_spell b on b.game_id = a.game_id and b.club_id = a.club_id
						and (a.from_season, a.from_position, a.coach_id)
							< (b.from_season, b.from_position, b.coach_id)
					where a.game_id = ${gameId}
						and (a.to_season is null
							or (a.to_season, a.to_position) > (b.from_season, b.from_position)))::int as club,
				(select count(*) from dugout_game_coach_spell
					where game_id = ${gameId} and to_season is not null
						and (to_season, to_position) <= (from_season, from_position))::int as empty`,
	);
	check(
		overlaps?.coach === 0 && overlaps.club === 0 && overlaps.empty === 0,
		`${label}: spells do not overlap: ${overlaps?.coach ?? "?"} per coach, ${overlaps?.club ?? "?"} per club, ${overlaps?.empty ?? "?"} empty`,
	);
	const [logged] = await db.execute<{
		spells: number;
		moves: number;
		hire_without_spell: number;
		sack_without_spell: number;
		poach_without_spell: number;
		start_without_hire: number;
		end_without_move: number;
	}>(
		sql`select
				(select count(*) from dugout_game_coach_spell where game_id = ${gameId})::int as spells,
				(select count(*) from dugout_game_coach_move where game_id = ${gameId})::int as moves,
				(select count(*) from dugout_game_coach_move m where m.game_id = ${gameId}
					and m.kind = 'hired' and not exists (
						select 1 from dugout_game_coach_spell s where s.game_id = m.game_id
							and s.coach_id = m.coach_id and s.club_id = m.club_id
							and s.from_season = m.season_no and s.from_position = m.position))::int
					as hire_without_spell,
				(select count(*) from dugout_game_coach_move m where m.game_id = ${gameId}
					and m.kind = 'sacked' and not exists (
						select 1 from dugout_game_coach_spell s where s.game_id = m.game_id
							and s.coach_id = m.coach_id and s.club_id = m.club_id
							and s.to_season = m.season_no and s.to_position = m.position
							and s.end_reason = 'sacked'))::int as sack_without_spell,
				(select count(*) from dugout_game_coach_move m where m.game_id = ${gameId}
					and m.source = 'poached' and not exists (
						select 1 from dugout_game_coach_spell s where s.game_id = m.game_id
							and s.coach_id = m.coach_id and s.club_id = m.from_club_id
							and s.to_season = m.season_no and s.to_position = m.position
							and s.end_reason = 'poached'))::int as poach_without_spell,
				(select count(*) from dugout_game_coach_spell s where s.game_id = ${gameId}
					and (s.from_season, s.from_position) <> (1, ${SEASON_START}::int) and not exists (
						select 1 from dugout_game_coach_move m where m.game_id = s.game_id
							and m.kind = 'hired' and m.coach_id = s.coach_id and m.club_id = s.club_id
							and m.season_no = s.from_season and m.position = s.from_position))::int
					as start_without_hire,
				(select count(*) from dugout_game_coach_spell s where s.game_id = ${gameId}
					and s.to_season is not null and not exists (
						select 1 from dugout_game_coach_move m where m.game_id = s.game_id
							and m.coach_id = s.coach_id and m.season_no = s.to_season
							and m.position = s.to_position
							and ((s.end_reason = 'sacked' and m.kind = 'sacked' and m.club_id = s.club_id)
								or (s.end_reason = 'poached' and m.source = 'poached'
									and m.from_club_id = s.club_id))))::int as end_without_move`,
	);
	check(
		logged !== undefined &&
			logged.hire_without_spell === 0 &&
			logged.sack_without_spell === 0 &&
			logged.poach_without_spell === 0 &&
			logged.start_without_hire === 0 &&
			logged.end_without_move === 0,
		`${label}: every move logged and matching the spells: ${logged?.moves ?? "?"} moves, ${logged?.spells ?? "?"} spells; hires without a spell ${logged?.hire_without_spell ?? "?"}, sackings ${logged?.sack_without_spell ?? "?"}, poaches ${logged?.poach_without_spell ?? "?"}; spells started without a hire ${logged?.start_without_hire ?? "?"}, ended without a move ${logged?.end_without_move ?? "?"}`,
	);
	const [ledger] = await db.execute<{ rows: number; outside: number }>(
		sql`select count(*)::int as rows,
				count(*) filter (where not exists (
					select 1 from dugout_game_coach_spell s
					where s.game_id = m.game_id and s.coach_id = m.coach_id and s.club_id = m.club_id
						and (s.from_season, s.from_position) <= (m.season_no, m.step)
						and (s.to_season is null or (m.season_no, m.step) < (s.to_season, s.to_position))
				))::int as outside
			from dugout_game_coach_match m where m.game_id = ${gameId}`,
	);
	check(
		ledger !== undefined && ledger.rows > 0 && ledger.outside === 0,
		`${label}: every ledger row lies in a spell of its coach at its club: ${ledger?.outside ?? "?"} of ${ledger?.rows ?? "?"} outside`,
	);
	const [rows] = await db.execute<{
		clubs: number;
		bad_open: number;
		not_current: number;
		left: number;
		without_successor: number;
	}>(
		sql`with w as (
				select distinct f.home_club_id as club_id
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
			), s as (
				select * from dugout_game_coach_season
				where game_id = ${gameId} and season_no = ${seasonNo}
			)
			select (select count(*) from w)::int as clubs,
				(select count(*) from w where (
					select count(*) from s where s.club_id = w.club_id and s.left_position is null
				) <> 1)::int as bad_open,
				(select count(*) from s join dugout_game_coach h on h.id = s.coach_id
					where s.left_position is null and h.club_id is distinct from s.club_id)::int
					as not_current,
				(select count(*) from s where s.left_position is not null)::int as left,
				(select count(*) from s l where l.left_position is not null and not exists (
					select 1 from s x where x.club_id = l.club_id and x.coach_id <> l.coach_id
						and x.goal = l.goal and x.expected_place = l.expected_place
						and (x.left_position is null or x.left_position > l.left_position)
				))::int as without_successor`,
	);
	const winterLeft = moves.filter(
		(m) =>
			m.season_no === seasonNo &&
			m.window === "winter" &&
			(m.kind === "sacked" || m.source === "poached"),
	).length;
	check(
		rows !== undefined &&
			rows.bad_open === 0 &&
			rows.not_current === 0 &&
			rows.left === winterLeft &&
			rows.without_successor === 0,
		`${label}: season ${seasonNo} rows: ${rows?.bad_open ?? "?"} of ${rows?.clubs ?? "?"} league clubs without exactly one open row, ${rows?.not_current ?? "?"} open rows not of the club's current coach, ${rows?.left ?? "?"} rows left in the winter (${winterLeft} winter departures), ${rows?.without_successor ?? "?"} without a successor with the club's goal`,
	);
}

/**
 * The winter window's write once more (its live row set back to live): the position guard throws
 * `roundMoved`, the transaction rolls back and no move, no training session and no transfer is added
 * and no player changes club.
 */
async function checkRepeatedWindowWrite(db: Db, check: Check, gameId: number) {
	const digest = async () => {
		const [r] = await db.execute<{ training: string }>(
			sql`select ${trainingDigest(gameId)} as training`,
		);
		return `${(await loadMoves(db, gameId)).length} moves, ${r?.training ?? "-"}, ${await transfersAndClubs(db, gameId)}`;
	};
	const before = await digest();
	let outcome = "no error";
	try {
		await db.transaction(async (tx) => {
			await tx
				.update(schema.gameLiveMatch)
				.set({ status: "live" })
				.where(eq(schema.gameLiveMatch.gameId, gameId));
			await finishInTx(tx, gameId, RUN_HOOKS);
		});
	} catch (e) {
		if (!(e instanceof AppError)) throw e;
		outcome = e.code;
	}
	const after = await digest();
	check(
		outcome === "roundMoved" && after === before,
		`repeated winter window write: ${outcome}, ${before} -> ${after}`,
	);
}

/**
 * Dashboards after coach windows, against the spell and move tables: a coach who moved (sacked or
 * poached, or hired) has one dashboard spell per game_coach_spell row, the closed ones with their
 * end reason and the open one = his current club (null club = unemployed); a club with two or more
 * coaches lists them all, the open one last = the header coach; the ranking lists the unemployed
 * with no club and the "no club" filter returns exactly them; the round screen window panel is
 * visible exactly while the current position has not passed the latest window's position, with
 * the moves of that window.
 */
async function checkCoachMarketDashboards(
	db: Db,
	check: Check,
	gameId: number,
	label: string,
) {
	const moved = await db.execute<{ coach_id: number }>(
		sql`select distinct m.coach_id from dugout_game_coach_move m
			where m.game_id = ${gameId} order by m.coach_id`,
	);
	const sackedFirst = await db.execute<{ coach_id: number }>(
		sql`select m.coach_id from dugout_game_coach_move m
			where m.game_id = ${gameId} order by (m.kind = 'sacked') desc, m.seq, m.coach_id limit 1`,
	);
	const pick = [
		...new Set([
			...sackedFirst.map((r) => r.coach_id),
			...moved.slice(0, 3).map((r) => r.coach_id),
		]),
	];
	for (const coachId of pick) {
		const d = await loadCoachDashboard(db, gameId, coachId);
		const spells = await db.execute<{
			club_id: number;
			to_season: number | null;
			end_reason: string | null;
		}>(
			// shown season: a spell closed by the summer window (SEASON_START) ended the season before
			sql`select club_id,
					case when to_position = ${SEASON_START} then to_season - 1 else to_season end as to_season,
					end_reason
				from dugout_game_coach_spell
				where game_id = ${gameId} and coach_id = ${coachId}
				order by from_season, from_position`,
		);
		const [cur] = await db.execute<{ club_id: number | null }>(
			sql`select club_id from dugout_game_coach where id = ${coachId}`,
		);
		const open = spells.filter((s) => s.to_season === null);
		check(
			d !== null &&
				d.spells.length === spells.length &&
				d.spells.every(
					(x, i) =>
						x.clubId === spells[i]?.club_id &&
						x.toSeason === (spells[i]?.to_season ?? null) &&
						x.endReason === (spells[i]?.end_reason ?? null),
				) &&
				d.status.club?.id === (cur?.club_id ?? undefined) &&
				(cur?.club_id === null
					? open.length === 0 && d.status.club === null
					: open.length === 1 && open[0]?.club_id === cur?.club_id),
			`${label}: moved coach ${coachId}: ${d?.spells.length ?? "?"} dashboard spells = ${spells.length} spell rows, current club ${cur?.club_id ?? "none (unemployed)"} = the open spell`,
		);
	}
	const multi = await db.execute<{ club_id: number; n: number }>(
		sql`select club_id, count(*)::int as n from dugout_game_coach_spell
			where game_id = ${gameId} group by club_id having count(*) >= 2
			order by n desc, club_id limit 2`,
	);
	for (const m of multi) {
		const d = await loadClubDashboard(db, gameId, m.club_id);
		const spells = await db.execute<{ coach_id: number }>(
			sql`select coach_id from dugout_game_coach_spell
				where game_id = ${gameId} and club_id = ${m.club_id}
				order by from_season, from_position`,
		);
		check(
			d !== null &&
				d.coaches.length === m.n &&
				d.coaches.map((c) => c.coachId).join() ===
					spells.map((s) => s.coach_id).join() &&
				d.coaches.filter((c) => c.toSeason === null).length === 1 &&
				d.coaches[d.coaches.length - 1]?.coachId === d.header.coach?.coachId,
			`${label}: club ${m.club_id} with ${m.n} coaches: ${d?.coaches.length ?? "?"} listed, the open one last = header coach ${d?.header.coach?.coachId ?? "?"}`,
		);
	}
	if (multi.length === 0) {
		console.log(`${label}: no club with two coaches yet (nothing to check)`);
	}
	const ranking = await loadRanking(db, gameId);
	const [un] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_coach
			where game_id = ${gameId} and club_id is null and rank is not null`,
	);
	const noClub = ranking ? filterRankingByTier(ranking.rows, NO_CLUB_TIER) : [];
	check(
		noClub.length === un?.n &&
			noClub.every((r) => r.clubId === null) &&
			(ranking?.rows.filter((r) => r.clubId === null).length ?? 0) === un?.n,
		`${label}: ranking lists ${noClub.length} coaches with no club = ${un?.n ?? "?"} unemployed, the "no club" filter returns exactly them`,
	);
	// The coach windows screen: every (season, window) with moves is listed once, newest first,
	// moves in seq order, counts as in the move log.
	const windows = await loadCoachWindows(db, gameId);
	const logged = await db.execute<{
		season_no: number;
		window: string;
		n: number;
		sacked: number;
		hired: number;
		seqs: number[];
	}>(
		sql`select season_no, "window" as window, count(*)::int as n,
				count(*) filter (where kind = 'sacked')::int as sacked,
				count(*) filter (where kind = 'hired')::int as hired,
				array_agg(seq order by seq) as seqs
			from dugout_game_coach_move where game_id = ${gameId}
			group by season_no, "window"`,
	);
	const listed = new Map(windows.map((w) => [`${w.seasonNo}:${w.window}`, w]));
	const everyListed = logged.every((l) => {
		const w = listed.get(`${l.season_no}:${l.window}`);
		return (
			w !== undefined &&
			w.moves.length === l.n &&
			w.moves.filter((m) => m.kind === "sacked").length === l.sacked &&
			w.moves.filter((m) => m.kind === "hired").length === l.hired
		);
	});
	const orderOk = windows.every((w, i) => {
		const prev = windows[i - 1];
		return (
			prev === undefined ||
			prev.seasonNo > w.seasonNo ||
			(prev.seasonNo === w.seasonNo &&
				prev.window === "winter" &&
				w.window === "summer")
		);
	});
	check(
		windows.length === logged.length &&
			listed.size === windows.length &&
			everyListed &&
			orderOk,
		`${label}: coach windows screen lists ${windows.length} windows = ${logged.length} with moves, counts as in the log, newest first`,
	);
	const seqOrdered = await Promise.all(
		windows.map(async (w) => {
			const rows = await db.execute<{ coach_id: number; kind: string }>(
				sql`select coach_id, kind from dugout_game_coach_move
					where game_id = ${gameId} and season_no = ${w.seasonNo} and "window" = ${w.window}
					order by seq`,
			);
			return (
				rows.map((r) => `${r.kind}${r.coach_id}`).join() ===
				w.moves.map((m) => `${m.kind}${m.coachId}`).join()
			);
		}),
	);
	check(
		seqOrdered.every(Boolean),
		`${label}: moves of every listed window are in seq order`,
	);
}

/** Rolls a replayed step write back. */
class Rollback extends Error {}

/**
 * Writes the step of the finished live row once more, guarded by the current position so that the
 * inserts run: no new appearances. Rolled back.
 */
async function checkRepeatedWrite(db: Db, check: Check, gameId: number) {
	const [row] = await db
		.select()
		.from(schema.gameLiveMatch)
		.where(eq(schema.gameLiveMatch.gameId, gameId));
	if (!row) throw new Error("no finished live row to replay");
	const finish = finishRound({ ...row, status: row.status as LiveStatus });
	if (!finish.ok) throw new Error(finish.error.code);
	const career = await loadCareer(db, gameId);
	if (!career) throw new Error("career not loaded");
	const now = { seasonNo: career.seasonNo, round: career.step };
	const before = await countAppearances(db, gameId);
	let after = -1;
	try {
		await db.transaction(async (tx) => {
			await writeRoundFinish(
				tx,
				gameId,
				{ ...finish, from: now, next: now },
				SUPER_CUP_HOOK,
			);
			after = await countAppearances(tx, gameId);
			throw new Rollback();
		});
	} catch (e) {
		if (!(e instanceof Rollback)) throw e;
	}
	check(
		finish.appearances.length > 0 && after === before,
		`repeated step write: ${finish.appearances.length} appearances written again, ${before} rows before, ${after} after`,
	);
}

/** The appearance ledger against the results of every season of the game. */
async function checkAppearances(db: DbOrTx, check: Check, gameId: number) {
	const [sides] = await db.execute<{
		sides: number;
		short: number;
		fewest: number | null;
		matched: number;
	}>(
		sql`select count(*)::int as sides,
				count(*) filter (where coalesce(a.n, 0) < 11)::int as short,
				min(coalesce(a.n, 0))::int as fewest,
				coalesce(sum(a.n), 0)::int as matched
			from dugout_game_result r
			join dugout_fixture f on f.id = r.fixture_id
			cross join lateral (values (f.home_club_id), (f.away_club_id)) as x(club_id)
			left join (
				select season_no, fixture_id, club_id, count(*) as n
				from dugout_game_player_match where game_id = ${gameId}
				group by season_no, fixture_id, club_id
			) a on a.season_no = r.season_no and a.fixture_id = r.fixture_id
				and a.club_id = x.club_id
			where r.game_id = ${gameId}`,
	);
	check(
		sides !== undefined && sides.sides > 0 && sides.short === 0,
		`appearances: ${sides?.short ?? "?"} of ${sides?.sides ?? 0} match sides below 11 rows (fewest ${sides?.fewest ?? "-"})`,
	);
	const total = await countAppearances(db, gameId);
	const [duplicates] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from (
				select season_no, fixture_id, player_id from dugout_game_player_match
				where game_id = ${gameId}
				group by season_no, fixture_id, player_id
				having count(*) > 1
			) x`,
	);
	check(
		duplicates?.n === 0 && sides?.matched === total,
		`appearances: ${total} rows, ${duplicates?.n ?? "?"} duplicates, ${total - (sides?.matched ?? 0)} outside the clubs of a written match`,
	);
}

/**
 * Statistics and ratings of the appearance ledger (match-simulation p4) against the results and
 * goals of every season of the game: every row has its statistics, the players' goals add up to
 * the score, a side's minutes stay within 11 x the match length (equal without a red card, an
 * injury or an empty slot, which in the smoke's AI lineups leaves fewer than 11 rows), ratings in
 * 3.0-10.0 and, in matches without extra time, null exactly below 10 minutes; an assist comes
 * from a team-mate of the scorer who played and is counted in his statistics.
 */
async function checkMatchStats(db: DbOrTx, check: Check, gameId: number) {
	const [rows] = await db.execute<{
		rows: number;
		no_stats: number;
		rated: number;
		out_of_range: number;
		null_wrong: number;
		avg: number | null;
	}>(
		sql`select count(*)::int as rows,
				count(*) filter (where a.goals is null or a.passes is null or a.conceded is null)::int as no_stats,
				count(a.rating)::int as rated,
				count(*) filter (where a.rating not between 30 and 100)::int as out_of_range,
				count(*) filter (where not r.extra_time
					and (a.rating is null) <> (a.minutes < 10))::int as null_wrong,
				(avg(a.rating) / 10)::float8 as avg
			from dugout_game_player_match a
			join dugout_game_result r on r.game_id = a.game_id and r.season_no = a.season_no
				and r.fixture_id = a.fixture_id
			where a.game_id = ${gameId}`,
	);
	check(
		rows !== undefined && rows.rows > 0 && rows.no_stats === 0,
		`match stats: ${rows?.no_stats ?? "?"} of ${rows?.rows ?? 0} appearances without statistics`,
	);
	check(
		rows?.out_of_range === 0 && rows.null_wrong === 0,
		`ratings: ${rows?.rated ?? 0} rated (mean ${rows?.avg === null || rows?.avg === undefined ? "-" : Number(rows.avg).toFixed(2)}), ${rows?.out_of_range ?? "?"} outside 3.0-10.0, ${rows?.null_wrong ?? "?"} without extra time where null <> below 10 minutes`,
	);
	const [sides] = await db.execute<{
		sides: number;
		goals_wrong: number;
		assists_wrong: number;
		over: number;
		short: number;
	}>(
		sql`select count(*)::int as sides,
				count(*) filter (where coalesce(a.goals, -1) <> x.goals)::int as goals_wrong,
				count(*) filter (where coalesce(a.assists, -1) <> coalesce(g.assisted, 0))::int as assists_wrong,
				count(*) filter (where a.minutes > 11 * x.len)::int as over,
				count(*) filter (where a.minutes <> 11 * x.len and not a.red and not a.injured
					and a.n >= 11)::int as short
			from dugout_game_result r
			join dugout_fixture f on f.id = r.fixture_id
			cross join lateral (values
				('home', f.home_club_id, r.home_goals, case when r.extra_time then 120 else 90 end),
				('away', f.away_club_id, r.away_goals, case when r.extra_time then 120 else 90 end)
			) as x(side, club_id, goals, len)
			left join (
				select season_no, fixture_id, club_id, count(*)::int as n,
					sum(goals)::int as goals, sum(assists)::int as assists,
					sum(minutes)::int as minutes, bool_or(red is not null) as red,
					bool_or(injured > 0) as injured
				from dugout_game_player_match where game_id = ${gameId}
				group by season_no, fixture_id, club_id
			) a on a.season_no = r.season_no and a.fixture_id = r.fixture_id
				and a.club_id = x.club_id
			left join (
				select season_no, fixture_id, side, count(assist_player_id)::int as assisted
				from dugout_game_goal where game_id = ${gameId}
				group by season_no, fixture_id, side
			) g on g.season_no = r.season_no and g.fixture_id = r.fixture_id and g.side = x.side
			where r.game_id = ${gameId}`,
	);
	check(
		sides !== undefined &&
			sides.sides > 0 &&
			sides.goals_wrong === 0 &&
			sides.assists_wrong === 0,
		`match stats per side: ${sides?.goals_wrong ?? "?"} of ${sides?.sides ?? 0} sides where the players' goals <> the score, ${sides?.assists_wrong ?? "?"} where their assists <> the assisted goals`,
	);
	check(
		sides?.over === 0 && sides.short === 0,
		`side minutes: ${sides?.over ?? "?"} sides above 11 x 90 (120 with extra time), ${sides?.short ?? "?"} below it without a red card, an injury or an empty slot`,
	);
	const [goals] = await db.execute<{
		goals: number;
		assisted: number;
		penalties: number;
		wrong: number;
	}>(
		sql`select count(*)::int as goals, count(g.assist_player_id)::int as assisted,
				count(*) filter (where g.penalty)::int as penalties,
				count(*) filter (where g.assist_player_id is not null and (
					g.assist_player_id = g.player_id or g.penalty or not exists (
						select 1 from dugout_game_player_match a
						where a.game_id = g.game_id and a.season_no = g.season_no
							and a.fixture_id = g.fixture_id and a.player_id = g.assist_player_id
							and a.club_id = case g.side when 'home' then f.home_club_id else f.away_club_id end
					)))::int as wrong
			from dugout_game_goal g
			join dugout_fixture f on f.id = g.fixture_id
			where g.game_id = ${gameId}`,
	);
	check(
		goals !== undefined && goals.goals > 0 && goals.wrong === 0,
		`assists: ${goals?.assisted ?? 0} of ${goals?.goals ?? 0} goals (${goals?.penalties ?? 0} penalties), ${goals?.wrong ?? "?"} from the scorer, on a penalty or not from a team-mate who played`,
	);
}

/** SQL text of the paid training ledger of a game: the number of sessions and a digest of the rows. */
const trainingDigest = (gameId: number) =>
	sql`(select count(*) || ' sessions ' || coalesce(left(md5(string_agg(t::text, '|'
				order by t.season_no, t.league_step, t.coach_id)), 8), '-')
			from dugout_game_training_session t where t.game_id = ${gameId})`;

/**
 * SQL text of the transfers of a game: the number and a digest of the ledger rows and of the
 * requests to leave, and a digest of the club of every player.
 */
const transferDigest = (gameId: number) =>
	sql`((select count(*) || ' transfers ' || coalesce(left(md5(string_agg(x::text, '|'
				order by x.season_no, x."window", x.seq)), 8), '-')
			from dugout_game_transfer x where x.game_id = ${gameId})
		|| (select ', ' || count(*) || ' requests ' || coalesce(left(md5(string_agg(r::text, '|'
				order by r.season_no, r."window", r.player_id)), 8), '-')
			from dugout_game_leave_request r where r.game_id = ${gameId})
		|| (select ', clubs ' || left(md5(string_agg(a.player_id || ':' || a.club_id, '|'
				order by a.player_id)), 8)
			from dugout_game_player_attributes a where a.game_id = ${gameId}))`;

async function transfersAndClubs(db: DbOrTx, gameId: number): Promise<string> {
	const [r] = await db.execute<{ digest: string | null }>(
		sql`select ${transferDigest(gameId)} as digest`,
	);
	return r?.digest ?? "-";
}

/** Counts that a repeated startSeason must not change. */
async function worldCounts(db: DbOrTx, gameId: number): Promise<string> {
	const [r] = await db.execute<{
		competitions: number;
		fixtures: number;
		rows: number;
		goals: number;
		season_no: number;
		current_round: number;
		training: string;
		transfers: string;
	}>(
		sql`select
				(select count(*) from dugout_competition_season where game_id = ${gameId})::int as competitions,
				(select count(*) from dugout_fixture f
					join dugout_competition_season cs on cs.id = f.competition_season_id
					where cs.game_id = ${gameId})::int as fixtures,
				(select count(*) from dugout_game_competition where game_id = ${gameId})::int as rows,
				(select count(*) from dugout_game_coach_season where game_id = ${gameId})::int as goals,
				${trainingDigest(gameId)} as training,
				${transferDigest(gameId)} as transfers,
				g.season_no, g.current_round
			from dugout_game g where g.id = ${gameId}`,
	);
	return `season ${r?.season_no}, step ${r?.current_round}, ${r?.competitions} competitions of the game, ${r?.fixtures} fixtures, ${r?.rows} world rows, ${r?.goals} goal rows, ${r?.training}, ${r?.transfers}`;
}

/**
 * The coach dashboard of the human coach and three AI coaches of different tiers against the
 * tables: points and rank = loadRanking, matches = the coach's ledger rows with a result (and, for a
 * coach who never changed clubs, = the club's results), top players with >= 10 rated appearances
 * in order, title / promotion / board goal achievements = the coach's season rows, leagueCup
 * achievements = the cup finals in which he led the winner (the cup winner's coach is always one
 * of the coaches checked); and best_rank set and <= rank for every coach of the market. Returns the slowest
 * loadCoachDashboard in ms.
 */
async function checkDashboards(
	db: Db,
	check: Check,
	gameId: number,
	label: string,
): Promise<number> {
	const ranking = await loadRanking(db, gameId);
	check(
		ranking !== null && ranking.rows.length > 0,
		`${label}: ranking loaded`,
	);
	if (!ranking) return 0;
	const [bad] = await db.execute<{ n: number }>(
		sql`select count(*)::int as n from dugout_game_coach
			where game_id = ${gameId} and id not in ${backgroundCoaches(gameId)}
				and (best_rank is null or best_rank > rank)`,
	);
	check(
		bad?.n === 0,
		`${label}: best_rank set and <= rank for every coach of the market: ${bad?.n ?? "?"} wrong`,
	);
	const ai = ranking.rows.filter((r) => !r.isHuman).filter(employed);
	const tiers = [...new Set(ai.map((r) => r.tier))].sort((a, b) => a - b);
	const picked = [
		tiers[0],
		tiers[Math.floor(tiers.length / 2)],
		tiers[tiers.length - 1],
	].flatMap((t) => {
		const row = ai.find((r) => r.tier === t);
		return row ? [row] : [];
	});
	const cupFinals = await loadCupFinals(db, gameId);
	const cupWinners = new Set(
		cupFinals.flatMap((f) => {
			const w = cupFinalWinner(f);
			return w === null ? [] : [w];
		}),
	);
	const chosen = [
		...new Set([
			...ranking.rows.filter((r) => r.isHuman),
			...picked,
			...ranking.rows.filter(employed).filter((r) => cupWinners.has(r.clubId)),
		]),
	];
	let maxMs = 0;
	for (const row of chosen) {
		const t0 = performance.now();
		const d = await loadCoachDashboard(db, gameId, row.coachId);
		const ms = performance.now() - t0;
		maxMs = Math.max(maxMs, ms);
		const who = `${label}: coach ${row.coachId} (${row.isHuman ? "human" : "AI"}, tier ${row.tier}, rank ${row.rank})`;
		if (!d) {
			check(false, `${who}: dashboard missing`);
			continue;
		}
		check(
			Math.abs(d.ranking.points - row.points) < 1e-9 &&
				d.ranking.rank === row.rank &&
				d.status.points === row.points &&
				d.status.rank === row.rank &&
				d.status.rankChange === row.rankChange &&
				// An unemployed coach (the sacked human) has no league.
				(row.clubId === null
					? d.status.league === null
					: d.status.league?.tier === row.tier),
			`${who}: points ${d.ranking.points.toFixed(1)} and rank equal the ranking (${row.points.toFixed(1)}, ${row.rank})`,
		);
		const [results] = await db.execute<{
			ledger: number;
			club: number | null;
			spells: number;
			fromStart: number;
		}>(
			sql`select
					(select count(*) from dugout_game_coach_match m
						join dugout_game_result r on r.game_id = m.game_id
							and r.season_no = m.season_no and r.fixture_id = m.fixture_id
						where m.game_id = ${gameId} and m.coach_id = ${row.coachId})::int as ledger,
					(select count(*) from dugout_game_result r
						join dugout_fixture f on f.id = r.fixture_id
						where r.game_id = ${gameId}
							and (f.home_club_id = ${row.clubId ?? -1}
								or f.away_club_id = ${row.clubId ?? -1}))::int as club,
					(select count(*) from dugout_game_coach_spell
						where game_id = ${gameId} and coach_id = ${row.coachId})::int as spells,
					(select count(*) from dugout_game_coach_spell
						where game_id = ${gameId} and coach_id = ${row.coachId}
							and from_season = 1 and from_position = ${SEASON_START})::int as "fromStart"`,
		);
		// A coach who has held his club since the career start and never moved: his matches are also
		// all the club's results (a coach hired in a window has one spell but not the club's earlier
		// results; a sacked human with one closed spell has none of the club's later results).
		const oneSpell =
			results?.spells === 1 && results.fromStart === 1 && row.clubId !== null;
		check(
			d.matchCount === results?.ledger &&
				(!oneSpell || d.matchCount === results.club),
			`${who}: ${d.matchCount} matches = ${results?.ledger ?? "?"} ledger rows of the coach with a result${oneSpell ? ` = ${results?.club ?? "?"} results of his only club` : ` (${results?.spells ?? "?"} spells)`}`,
		);
		const top = d.topPlayers;
		check(
			top.length <= 5 &&
				top.every((p) => p.apps >= 10) &&
				top.every(
					(p, i) => i === 0 || (top[i - 1]?.avgTenths ?? 0) >= p.avgTenths,
				),
			`${who}: top players ${top.length}, each >= 10 rated appearances, by average descending${top[0] ? ` (best ${top[0].name} ${(top[0].avgTenths / 10).toFixed(2)}, ${top[0].apps} apps)` : ""}`,
		);
		const rows = await db.execute<{
			season_no: number;
			final_place: number | null;
			outcome: GoalOutcome | null;
			move: string | null;
		}>(
			sql`select season_no, final_place, outcome, move from dugout_game_coach_season
				where game_id = ${gameId} and coach_id = ${row.coachId} order by season_no`,
		);
		const seasonsOf = (pred: (r: (typeof rows)[number]) => boolean) =>
			rows.filter(pred).map((r) => r.season_no);
		const got = (id: string) =>
			d.achievements.filter((a) => a.id === id).map((a) => a.seasonNo);
		const same = (a: number[], b: number[]) =>
			JSON.stringify(a) === JSON.stringify(b);
		const title = same(
			got("title"),
			seasonsOf((r) => r.final_place === 1),
		);
		const promotion = same(
			got("promotion"),
			seasonsOf((r) => r.move === "promoted"),
		);
		const playoff = same(
			got("playoffPromotion"),
			seasonsOf((r) => r.move === "playoff"),
		);
		const goal = same(
			got("boardGoal"),
			seasonsOf((r) => r.outcome === "met" || r.outcome === "exceeded"),
		);
		// The finals in which the coach's ledger row is for the winning club.
		const finalRows = await db.execute<{ fixture_id: number; club_id: number }>(
			sql`select fixture_id, club_id from dugout_game_coach_match
				where game_id = ${gameId} and coach_id = ${row.coachId}`,
		);
		const sideOf = new Map(
			finalRows.map((m) => [Number(m.fixture_id), Number(m.club_id)]),
		);
		const won = cupFinals.filter(
			(f) =>
				cupFinalWinner(f) !== null &&
				sideOf.get(f.fixtureId) === cupFinalWinner(f),
		);
		const cupSeasons = won.map((f) => f.seasonNo);
		const cup = (
			[
				[LEAGUE_CUP_ID, "leagueCup"],
				[FA_CUP_ID, "faCup"],
				[COPA_DEL_REY_ID, "copaDelRey"],
				[COMMUNITY_SHIELD_ID, "communityShield"],
				[SUPERCOPA_ID, "supercopa"],
			] as const
		).every(([cupId, achievement]) => {
			const ofCup = won.filter((f) => f.cup === cupId);
			const winnerOf = new Map(
				ofCup.map((f) => [f.seasonNo, cupFinalWinner(f)]),
			);
			return (
				same(
					got(achievement),
					ofCup.map((f) => f.seasonNo),
				) &&
				d.achievements
					.filter((a) => a.id === achievement)
					.every((a) => a.club?.clubId === winnerOf.get(a.seasonNo))
			);
		});
		check(
			title &&
				promotion &&
				playoff &&
				goal &&
				cup &&
				d.seasons.length === rows.length,
			`${who}: achievements ${d.achievements.map((a) => a.id).join(",") || "none"} match ${rows.length} season rows (title ${title}, promotion ${promotion}, play-off ${playoff}, board goal ${goal}) and ${cupSeasons.length} cups won (${cup})`,
		);
	}
	return maxMs;
}

/**
 * The club dashboard of the user's club and three AI clubs of different tiers (the lowest, a
 * middle one and the highest tier, i.e. a pool club) against independent SQL: matches of the
 * season = the club's fixtures in the game's competitions of the season (league, play-offs, cup),
 * played = game_result rows, squad = attribute rows, sum of apps = game_player_match rows of the
 * current players for the club, leading scorer = most goals of anybody who played for the club
 * (also of players who left), arrivals and departures = the season's ledger rows, finished seasons: points = finalTables(loadSeasonOutcome), place = coach_season.final_place; coach = seat;
 * strength within the squad's overall range, strength rank within the league's club count.
 * Returns the slowest loadClubDashboard in ms.
 */
async function checkClubDashboards(
	db: Db,
	check: Check,
	gameId: number,
	label: string,
): Promise<number> {
	const ranking = await loadRanking(db, gameId);
	if (!ranking) {
		check(false, `${label}: ranking loaded for the club dashboards`);
		return 0;
	}
	const ai = ranking.rows.filter((r) => !r.isHuman).filter(employed);
	const tiers = [...new Set(ai.map((r) => r.tier))].sort((a, b) => a - b);
	const picked = [
		tiers[0],
		tiers[Math.floor(tiers.length / 2)],
		tiers[tiers.length - 1],
	].flatMap((t) => {
		const row = ai.find((r) => r.tier === t);
		return row ? [row] : [];
	});
	const chosen = [
		...ranking.rows.filter((r) => r.isHuman).filter(employed),
		...new Set(picked),
	];
	const [cur] = await db.execute<{ season_no: number; current_round: number }>(
		sql`select season_no, current_round from dugout_game where id = ${gameId}`,
	);
	const seasonNo = cur?.season_no ?? 1;
	// A cup round stored after the round before is revealed from its draw position on, against the
	// game's reveal position (per cup).
	const reveal =
		(await loadRevealPosition(db, gameId))?.position ?? cur?.current_round ?? 1;
	const revealedCupRounds = sql.join(
		CALENDAR.cups.map(
			(cup) =>
				sql`(${cup}::int, ${
					CALENDAR.cupSlots(cup).filter(
						(_, i) => CALENDAR.cupDrawPosition(cup, i + 1) <= reveal,
					).length
				}::int)`,
		),
		sql`, `,
	);
	// Of those the rounds whose draw the user has not seen yet are left out ("cup:round").
	const pendingDraws = [...(await loadPendingDraws(db, gameId))].join(",");
	const outcomes = new Map<
		number,
		Awaited<ReturnType<typeof loadSeasonOutcome>>
	>();
	let maxMs = 0;
	for (const row of chosen) {
		const t0 = performance.now();
		const d = await loadClubDashboard(db, gameId, row.clubId);
		const ms = performance.now() - t0;
		maxMs = Math.max(maxMs, ms);
		const who = `${label}: club ${row.clubId} (${row.isHuman ? "human" : "AI"}, tier ${row.tier})`;
		if (!d) {
			check(false, `${who}: club dashboard missing`);
			continue;
		}
		const [fx] = await db.execute<{ n: number; played: number }>(
			sql`select count(*)::int as n,
					count(r.fixture_id)::int as played
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					and (f.home_club_id = ${row.clubId} or f.away_club_id = ${row.clubId})
				left join dugout_game_result r on r.game_id = gc.game_id
					and r.season_no = gc.season_no and r.fixture_id = f.id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
					and (gc.stage <> 'cup' or f.round <= (
						select v.n from (values ${revealedCupRounds}) v(cup, n)
						where v.cup = cs.league_api_id))
					and not (gc.stage = 'cup' and concat(cs.league_api_id, ':', f.round)
						= any(string_to_array(${pendingDraws}::text, ',')))`,
		);
		const playedHere = d.fixtures.filter((f) => f.result !== null).length;
		check(
			d.fixtures.length === fx?.n && playedHere === fx?.played,
			`${who}: ${d.fixtures.length} fixtures (${playedHere} played) = ${fx?.n ?? "?"} (${fx?.played ?? "?"}) of the club in the season's competitions`,
		);
		const [sq] = await db.execute<{
			n: number;
			apps: number;
			left_apps: number;
			top: number;
		}>(
			sql`select (select count(*) from dugout_game_player_attributes
						where game_id = ${gameId} and club_id = ${row.clubId}
							and retired_season is null)::int as n,
					(select count(*) from dugout_game_player_match m
						join dugout_game_player_attributes a on a.game_id = m.game_id
							and a.player_id = m.player_id and a.club_id = m.club_id
						where m.game_id = ${gameId} and m.club_id = ${row.clubId}
							and m.season_no = ${seasonNo})::int as apps,
					(select count(*) from dugout_game_player_match m
						join dugout_game_player_attributes a on a.game_id = m.game_id
							and a.player_id = m.player_id and a.club_id <> m.club_id
						where m.game_id = ${gameId} and m.club_id = ${row.clubId}
							and m.season_no = ${seasonNo})::int as left_apps,
					(select coalesce(max(x.goals), 0) from (
						select sum(goals) as goals from dugout_game_player_match
						where game_id = ${gameId} and club_id = ${row.clubId} and season_no = ${seasonNo}
						group by player_id) x)::int as top`,
		);
		check(
			d.squad.length === sq?.n &&
				d.squad.reduce((n, p) => n + p.apps, 0) === sq?.apps,
			`${who}: squad ${d.squad.length} = ${sq?.n ?? "?"} attribute rows of active players, appearances ${d.squad.reduce((n, p) => n + p.apps, 0)} = ${sq?.apps ?? "?"} player-match rows (${sq?.left_apps ?? "?"} more of players who left)`,
		);
		check(
			(d.leaders.scorers[0]?.value ?? 0) === sq?.top,
			`${who}: leading scorer ${d.leaders.scorers[0]?.value ?? 0} goals = ${sq?.top ?? "?"}, the most of anybody who played for the club`,
		);
		const moves = await db.execute<{ player_id: number; arrival: boolean }>(
			sql`select player_id, to_club_id = ${row.clubId} as arrival from dugout_game_transfer
				where game_id = ${gameId} and season_no = ${seasonNo}
					and ${row.clubId} in (from_club_id, to_club_id)`,
		);
		const idsOf = (xs: { playerId: number }[]) =>
			xs
				.map((x) => x.playerId)
				.sort((a, b) => a - b)
				.join();
		const ledgerIds = (arrival: boolean) =>
			idsOf(
				moves
					.filter((m) => m.arrival === arrival)
					.map((m) => ({ playerId: m.player_id })),
			);
		check(
			idsOf(d.transfers.arrivals) === ledgerIds(true) &&
				idsOf(d.transfers.departures) === ledgerIds(false),
			`${who}: ${d.transfers.arrivals.length} arrivals and ${d.transfers.departures.length} departures = ${moves.length} ledger rows of the season`,
		);
		const seats = await db.execute<{ id: number; name: string }>(
			sql`select id, name from dugout_game_coach
				where game_id = ${gameId} and club_id = ${row.clubId}`,
		);
		const [seat] = seats;
		check(
			seats.length === 1 &&
				seat !== undefined &&
				d.header.coach?.coachId === seat.id &&
				d.header.coach?.name === seat.name,
			`${who}: header coach ${d.header.coach?.coachId ?? "none"} is the club's only current coach ${seat?.id ?? "?"} (${seats.length} coaches)`,
		);
		const squad = (await loadGameSquads(db, gameId, [row.clubId])).get(
			row.clubId,
		);
		const overalls = (squad ?? []).map((p) => p.overall);
		const lo = Math.min(...overalls);
		const hi = Math.max(...overalls);
		check(
			overalls.length > 0 &&
				d.header.strength >= lo - 0.05 &&
				d.header.strength <= hi + 0.05,
			`${who}: strength ${d.header.strength} within the squad's overall [${lo}, ${hi}]`,
		);
		const [lc] = await db.execute<{ n: number }>(
			sql`select count(distinct c)::int as n
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id,
					lateral (values (f.home_club_id), (f.away_club_id)) as t(c)
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
					and gc.stage = 'league' and gc.competition_season_id = ${d.header.league?.competitionSeasonId ?? 0}`,
		);
		const sr = d.header.strengthRank;
		check(
			sr !== null &&
				sr.clubs === lc?.n &&
				sr.rank >= 1 &&
				sr.rank <= (lc?.n ?? 0),
			`${who}: strength rank ${sr?.rank ?? "?"} of ${sr?.clubs ?? "?"} within 1..${lc?.n ?? "?"} clubs of the league`,
		);
		const finished = d.seasons.filter((s) => s.finalPlace !== null);
		const places = await db.execute<{
			season_no: number;
			final_place: number | null;
		}>(
			sql`select season_no, final_place from dugout_game_coach_season
				where game_id = ${gameId} and club_id = ${row.clubId} and left_position is null`,
		);
		const bad: string[] = [];
		for (const s of finished) {
			let outcome = outcomes.get(s.seasonNo);
			if (!outcome) {
				outcome = await loadSeasonOutcome(db, gameId, s.seasonNo);
				outcomes.set(s.seasonNo, outcome);
			}
			const tableRow = finalTables(
				outcome.results,
				outcome.fixtures,
				outcome.clubs,
			)
				.get(s.leagueApiId)
				?.find((t) => t.clubId === row.clubId);
			const place = places.find((p) => p.season_no === s.seasonNo)?.final_place;
			if (
				tableRow?.points !== s.points ||
				place !== s.finalPlace ||
				tableRow?.position !== s.finalPlace
			) {
				bad.push(
					`season ${s.seasonNo}: points ${s.points} vs ${tableRow?.points ?? "?"}, place ${s.finalPlace} vs ${place ?? "?"} / table ${tableRow?.position ?? "?"}`,
				);
			}
		}
		check(
			bad.length === 0,
			`${who}: ${finished.length} finished seasons, points and place = finalTables, place = final_place${bad.length > 0 ? `; wrong: ${bad.join("; ")}` : ""}`,
		);
	}
	return maxMs;
}

/**
 * The player dashboard of four players (the user's most-used player, an AI goalkeeper, a player of
 * a pool club = the highest tier, a player without an appearance in the current season) against
 * independent SQL: season apps, minutes and goals = game_player_match sums, number of last matches =
 * min(10, all appearances) in descending (season, step), the latest match's score from the club's
 * side = game_result + fixture sides, injury/suspension = game_player_state, the 18 attributes =
 * the game_player_attributes row (0.1) and no `class` key anywhere, an unknown player = null.
 * Prints the nationalities of the career's players without a code (informational).
 * Returns the slowest loadPlayerDashboard in ms.
 */
async function checkPlayerDashboards(
	db: Db,
	check: Check,
	gameId: number,
	label: string,
): Promise<number> {
	const ranking = await loadRanking(db, gameId);
	if (!ranking) {
		check(false, `${label}: ranking loaded for the player dashboards`);
		return 0;
	}
	const [cur] = await db.execute<{ season_no: number }>(
		sql`select season_no from dugout_game where id = ${gameId}`,
	);
	const seasonNo = cur?.season_no ?? 1;
	const human = ranking.rows.filter(employed).find((r) => r.isHuman);
	const ai = ranking.rows.filter((r) => !r.isHuman).filter(employed);
	const poolTier = Math.max(...ai.map((r) => r.tier));
	const poolClub = ai.find((r) => r.tier === poolTier);
	const aiClub = ai.find((r) => r.tier < poolTier) ?? ai[0];
	const pick = async (
		kind: string,
		query: ReturnType<typeof sql>,
	): Promise<{ kind: string; id: number } | null> => {
		const [r] = await db.execute<{ player_id: number }>(query);
		if (!r) {
			check(false, `${label}: no player for "${kind}" found`);
			return null;
		}
		return { kind, id: r.player_id };
	};
	const mostUsed = (clubId: number) => sql`
		select a.player_id from dugout_game_player_attributes a
		left join dugout_game_player_match pm on pm.game_id = a.game_id
			and pm.player_id = a.player_id and pm.season_no = ${seasonNo}
		where a.game_id = ${gameId} and a.club_id = ${clubId}
		group by a.player_id order by count(pm.player_id) desc, a.player_id limit 1`;
	const picked = (
		await Promise.all([
			human ? pick("user's most-used", mostUsed(human.clubId)) : null,
			aiClub
				? pick(
						"AI goalkeeper",
						sql`select a.player_id from dugout_game_player_attributes a
							where a.game_id = ${gameId} and a.club_id = ${aiClub.clubId}
								and a.position = 'Goalkeeper'
							order by a.player_id limit 1`,
					)
				: null,
			poolClub ? pick("pool club (tier)", mostUsed(poolClub.clubId)) : null,
			pick(
				"no appearance this season",
				sql`select a.player_id from dugout_game_player_attributes a
					where a.game_id = ${gameId} and not exists (
						select 1 from dugout_game_player_match pm
						where pm.game_id = a.game_id and pm.player_id = a.player_id
							and pm.season_no = ${seasonNo})
					order by a.player_id limit 1`,
			),
		])
	).flatMap((p) => (p ? [p] : []));

	let maxMs = 0;
	for (const p of picked) {
		const t0 = performance.now();
		const d = await loadPlayerDashboard(db, gameId, p.id);
		maxMs = Math.max(maxMs, performance.now() - t0);
		const who = `${label}: player ${p.id} (${p.kind})`;
		if (!d) {
			check(false, `${who}: player dashboard missing`);
			continue;
		}
		const [sum] = await db.execute<{
			apps: number;
			minutes: number;
			goals: number | null;
		}>(
			sql`select count(*)::int as apps, coalesce(sum(minutes), 0)::int as minutes,
					sum(goals)::int as goals
				from dugout_game_player_match
				where game_id = ${gameId} and player_id = ${p.id} and season_no = ${seasonNo}`,
		);
		check(
			d.season.apps === sum?.apps &&
				d.season.minutes === sum?.minutes &&
				d.season.goals === (sum?.goals ?? null),
			`${who}: season ${d.season.apps} apps, ${d.season.minutes} min, ${d.season.goals ?? "-"} goals = ${sum?.apps ?? "?"}, ${sum?.minutes ?? "?"}, ${sum?.goals ?? "-"} of game_player_match`,
		);
		if (p.kind === "no appearance this season") {
			check(d.season.apps === 0, `${who}: no appearance in season ${seasonNo}`);
		}
		const latest = await db.execute<{
			season_no: number;
			step: number;
			fixture_id: number;
			home: boolean;
			home_goals: number | null;
			away_goals: number | null;
		}>(
			sql`select pm.season_no, pm.step, pm.fixture_id, (f.home_club_id = pm.club_id) as home,
					r.home_goals, r.away_goals
				from dugout_game_player_match pm
				join dugout_fixture f on f.id = pm.fixture_id
				left join dugout_game_result r on r.game_id = pm.game_id
					and r.season_no = pm.season_no and r.fixture_id = pm.fixture_id
				where pm.game_id = ${gameId} and pm.player_id = ${p.id}
				order by pm.season_no desc, pm.step desc, pm.fixture_id desc`,
		);
		const expectedN = Math.min(10, latest.length);
		const ordered = d.lastMatches.every((m, i) => {
			const e = latest[i];
			return (
				e !== undefined &&
				m.seasonNo === e.season_no &&
				m.step === e.step &&
				m.fixtureId === e.fixture_id
			);
		});
		check(
			d.lastMatches.length === expectedN && ordered,
			`${who}: ${d.lastMatches.length} last matches = min(10, ${latest.length} appearances), descending by (season, step)`,
		);
		const e0 = latest[0];
		const m0 = d.lastMatches[0];
		if (e0) {
			const gf = e0.home ? e0.home_goals : e0.away_goals;
			const ga = e0.home ? e0.away_goals : e0.home_goals;
			check(
				m0 !== undefined &&
					m0.home === e0.home &&
					(e0.home_goals === null
						? m0.result === null
						: m0.result?.goalsFor === gf && m0.result?.goalsAgainst === ga),
				`${who}: latest match ${m0?.result?.goalsFor ?? "?"}:${m0?.result?.goalsAgainst ?? "?"} (${m0?.home ? "home" : "away"}) = ${gf ?? "?"}:${ga ?? "?"} of game_result from the club's side`,
			);
		}
		const [st] = await db.execute<{
			injured_for: number;
			suspended_for: number;
		}>(
			sql`select injured_for, suspended_for from dugout_game_player_state
				where game_id = ${gameId} and player_id = ${p.id}`,
		);
		const want =
			(st?.injured_for ?? 0) > 0
				? `injury ${st?.injured_for}`
				: (st?.suspended_for ?? 0) > 0
					? `suspension ${st?.suspended_for}`
					: "none";
		const u = d.status?.unavailable;
		const got = u ? `${u.kind} ${u.matches}` : "none";
		check(got === want, `${who}: status ${got} = ${want} of game_player_state`);
		const [row] = await db.execute<{ j: Record<string, unknown> }>(
			sql`select to_jsonb(a) as j from dugout_game_player_attributes a
				where a.game_id = ${gameId} and a.player_id = ${p.id}`,
		);
		const wrong = ATTRIBUTE_IDS.filter((id) => {
			const snake = id.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
			const raw = Number(row?.j[snake]);
			return (
				!Number.isFinite(raw) ||
				Math.abs(d.attributes.values[id] - Math.round(raw * 10) / 10) > 1e-9
			);
		});
		const hasClass = /"class"/.test(JSON.stringify(d));
		check(
			wrong.length === 0 &&
				Object.keys(d.attributes.values).length === ATTRIBUTE_IDS.length &&
				!hasClass,
			`${who}: 18 attributes = game_player_attributes (0.1), no class key${wrong.length > 0 ? `; wrong: ${wrong.join(", ")}` : ""}`,
		);
	}
	const [mx] = await db.execute<{ m: number | null }>(
		sql`select max(player_id)::int as m from dugout_game_player_attributes where game_id = ${gameId}`,
	);
	check(
		(await loadPlayerDashboard(db, gameId, (mx?.m ?? 0) + 1000)) === null,
		`${label}: unknown player id ${(mx?.m ?? 0) + 1000} gives null`,
	);
	const nats = await db.execute<{ nationality: string | null }>(
		sql`select distinct p.nationality from dugout_game_player_attributes a
			join dugout_player p on p.id = a.player_id where a.game_id = ${gameId}`,
	);
	const missing = nats.flatMap((n) =>
		n.nationality !== null && nationalityCode(n.nationality) === null
			? [n.nationality]
			: [],
	);
	check(
		missing.length === 0,
		`${label}: nationalities without a code, so without a flag: ${missing.length} of ${nats.length}${missing.length > 0 ? ` (${missing.slice(0, 15).join(", ")})` : ""}`,
	);
	nationalitiesMissing = missing.length;
	return maxMs;
}

/**
 * The start of a career at a random club against START_RULES: the club is a first team of the lowest
 * league of the right country, and its swap offers the right number of candidates (stored in the row
 * and drawn), all from the lower half of their own league one tier above in the same country. The
 * places are worked out here: the table of the real results, in a league without them the number of
 * the club in its source key.
 */
async function checkStartClub(
	db: Db,
	check: Check,
	gameId: number,
	clubId: number,
): Promise<void> {
	const league = (await loadClubLeagues(db, gameId, 1)).get(clubId);
	const [own] = await db
		.select({ sourceKey: schema.club.sourceKey })
		.from(schema.club)
		.where(eq(schema.club.id, clubId));
	const senior = seniorClubKeyOf(own?.sourceKey ?? "");
	check(
		league?.tier === START_RULES.tier &&
			(startCountry === undefined || league.country === startCountry) &&
			own !== undefined &&
			senior === undefined,
		`start club ${clubId} (${own?.sourceKey ?? "?"}): tier ${league?.tier ?? "?"} of ${league?.country ?? "?"} (expected tier ${START_RULES.tier} of ${startCountry ?? "any country"}), ${senior === undefined ? "a first team" : `a reserve team of ${senior}`}`,
	);
	const expected =
		startCountry === undefined
			? START_RULES.candidates.random
			: START_RULES.candidates.chosen;
	const rows = await db
		.select({ candidates: schema.gameStartSwap.candidates })
		.from(schema.gameStartSwap)
		.where(eq(schema.gameStartSwap.gameId, gameId));
	const swap = await loadStartSwap(db, gameId);
	const offered = swap.open ? swap.candidates : [];
	check(
		rows.length > 0 &&
			rows.every((r) => r.candidates === expected) &&
			offered.length === expected,
		`start swap candidates: ${offered.length} offered, stored ${rows.map((r) => r.candidates).join(",") || "none"} (expected ${expected})`,
	);
	const places = await db.execute<{
		club_id: number;
		league_api_id: number;
		place: number;
		clubs: number;
	}>(
		sql`with sides as (
				select cs.league_api_id, x.club_id, x.gf, x.ga
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				cross join lateral (values (f.home_club_id, f.home_goals, f.away_goals),
					(f.away_club_id, f.away_goals, f.home_goals)) as x(club_id, gf, ga)
				where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'
			), records as (
				select league_api_id, club_id, count(gf) as played,
					coalesce(sum(case when gf > ga then 3 when gf = ga then 1 else 0 end), 0) as points,
					coalesce(sum(gf - ga), 0) as diff, coalesce(sum(gf), 0) as scored
				from sides group by league_api_id, club_id
			)
			select r.club_id, r.league_api_id,
				(row_number() over (partition by r.league_api_id order by r.points desc, r.diff desc,
					r.scored desc,
					case when r.played = 0 then split_part(c.source_key, ':', 3)::int end,
					c.name))::int as place,
				(count(*) over (partition by r.league_api_id))::int as clubs
			from records r join dugout_club c on c.id = r.club_id`,
	);
	const placeOf = new Map(places.map((p) => [p.club_id, p]));
	const at = offered.map((c) => placeOf.get(c.clubId));
	const wrong = at.filter((p) => {
		const from = p && findCareerLeague(p.league_api_id);
		return (
			!from ||
			from.country !== league?.country ||
			from.tier !== START_RULES.tier - 1 ||
			p.place <= Math.floor(p.clubs / 2)
		);
	}).length;
	check(
		offered.length > 0 && wrong === 0,
		`start swap candidates from the lower half of a league one tier above: ${at.map((p) => (p ? `${p.league_api_id} place ${p.place}/${p.clubs}` : "?")).join(", ")}; ${wrong} wrong`,
	);
}

/**
 * Exercises the start swaps of a random-club career through the server code: refresh keeps the
 * draw, creation made START_SWAPS rows, the shown players carry 18 attributes, an out-of-order
 * pick is refused, swap 1 picks candidate 1 (clubs exchanged, squad sizes and lineup kept) and
 * closes the window; pending rows 2-3 of an old career (inserted here) do not reopen it.
 */
async function checkStartSwaps(
	db: Db,
	check: Check,
	gameId: number,
	userClubId: number,
): Promise<void> {
	const first = await loadStartSwap(db, gameId);
	const again = await loadStartSwap(db, gameId);
	check(
		first.open && JSON.stringify(first) === JSON.stringify(again),
		`start swap 1 open and deterministic on refresh`,
	);
	if (!first.open) return;
	const rowCount = await db
		.select({ swapNo: schema.gameStartSwap.swapNo })
		.from(schema.gameStartSwap)
		.where(eq(schema.gameStartSwap.gameId, gameId));
	check(
		rowCount.length === START_SWAPS,
		`start swap rows created: ${rowCount.length} (expected ${START_SWAPS})`,
	);
	check(
		[first.leaving, ...first.candidates].every(
			(p) =>
				Object.keys(p.attributes).length === ATTRIBUTE_IDS.length &&
				ATTRIBUTE_IDS.every((id) => typeof p.attributes[id] === "number") &&
				!("class" in p.attributes),
		),
		`start swap players carry ${ATTRIBUTE_IDS.length} attributes, no class`,
	);
	// An old career: pending rows 2-3 beyond START_SWAPS.
	await db
		.insert(schema.gameStartSwap)
		.values([2, 3].map((swapNo) => ({ gameId, swapNo })))
		.onConflictDoNothing();
	let refused = false;
	try {
		await skipStartSwap(db, gameId, 2);
	} catch (e) {
		refused = isAppError(e, "startSwapInvalid");
	}
	check(refused, "start swap 2 refused before swap 1 is decided");
	const sizes = async (clubIds: number[]) => {
		const squads = await loadGameSquads(db, gameId, clubIds);
		return clubIds.map((c) => squads.get(c)?.length ?? 0);
	};
	const candidate = first.candidates[0];
	if (candidate) {
		const before = await sizes([userClubId, candidate.clubId]);
		// A lineup holding the leaving player, to see it replaced.
		const [lineup] = await db
			.select()
			.from(schema.gameLineup)
			.where(eq(schema.gameLineup.gameId, gameId));
		await pickStartSwap(db, gameId, first.swapNo, candidate.playerId);
		const after = await sizes([userClubId, candidate.clubId]);
		check(
			before.join() === after.join(),
			`start swap pick: squad sizes unchanged (${before.join("/")} -> ${after.join("/")})`,
		);
		const rows = await db
			.select({
				playerId: schema.gamePlayerAttributes.playerId,
				clubId: schema.gamePlayerAttributes.clubId,
			})
			.from(schema.gamePlayerAttributes)
			.where(eq(schema.gamePlayerAttributes.gameId, gameId));
		const clubOf = new Map(rows.map((r) => [r.playerId, r.clubId]));
		check(
			clubOf.get(first.leaving.playerId) === candidate.clubId &&
				clubOf.get(candidate.playerId) === userClubId,
			"start swap pick: the two players changed clubs",
		);
		if (lineup) {
			const [now] = await db
				.select()
				.from(schema.gameLineup)
				.where(eq(schema.gameLineup.gameId, gameId));
			check(
				now !== undefined &&
					![...now.starters, ...now.bench].includes(first.leaving.playerId),
				"start swap pick: lineup holds no leaving player",
			);
		}
	} else {
		await skipStartSwap(db, gameId, first.swapNo);
	}
	const closed = await loadStartSwap(db, gameId);
	check(
		!closed.open && (await startSwapsLeft(db, gameId)) === 0,
		"start swap window closed after swap 1 (legacy rows 2-3 stay unused)",
	);
	await finishStartSwaps(db, gameId);
	const done = await loadStartSwap(db, gameId);
	check(!done.open, "start swaps closed after finish");
}

type SplitFixture = { fixtureId: number; country: string };

/**
 * The league, play-off and cup fixtures of season `seasonNo` played at positions `from`..`to`, with
 * their country (--split-country). A cup has the country of its rules, never the test country: at a
 * position with cup rounds of two countries the user's cup match names the other one.
 */
async function loadSplitFixtures(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	from: number,
	to: number,
): Promise<SplitFixture[]> {
	const rows = await db.execute<{
		id: number;
		round: number;
		stage: "league" | "playoff" | "cup";
		league_api_id: number;
		total_rounds: number;
	}>(
		sql`select f.id, f.round, gc.stage, cs.league_api_id,
				max(f.round) over (partition by f.competition_season_id)::int as total_rounds
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
				and gc.stage in ('league', 'playoff', 'cup')`,
	);
	return rows
		.map((f) => {
			if (f.stage === "cup") {
				const cup = cupIdOf(f.league_api_id);
				return {
					fixtureId: f.id,
					country: CUP_DEFS[cup].country,
					position: CALENDAR.positionOfCupRound(cup, f.round),
				};
			}
			const country = splitCountryOf(f.league_api_id);
			return {
				fixtureId: f.id,
				country,
				position:
					f.stage === "playoff"
						? CALENDAR.positionOfPlayoffRound(f.round, country)
						: CALENDAR.positionOfLeagueStep(
								stepOfRound(f.round, f.total_rounds, country),
							),
			};
		})
		.filter((f) => f.position >= from && f.position <= to)
		.map(({ fixtureId, country }) => ({ fixtureId, country }));
}

/**
 * --split-country: plays the other country of the user's live matches as `mode` says and checks
 * where its matches are at every point. `started` runs right after a start, its `finish` wraps the
 * end of the match, `report` prints the checks of the whole run.
 */
function splitRun(db: Db, gameId: number, mode: SplitMode) {
	const faults = {
		start: [] as string[],
		early: [] as string[],
		finish: [] as string[],
		late: [] as string[],
		outcome: [] as string[],
	};
	/** Live matches, those that name the other country, its matches. */
	const seen = { rows: 0, named: 0, fixtures: 0 };
	const ways = ["before", "twice", "with the finish", "never"] as const;
	const played: Record<(typeof ways)[number], number> = {
		before: 0,
		twice: 0,
		"with the finish": 0,
		never: 0,
	};
	/** Outcomes of playOthersInDb started together with the finish. */
	const raced = new Map<string, number>();
	/** Of calls that ran alone. */
	const othersMs: number[] = [];
	const finishMs: number[] = [];

	const playOthers = () => playOthersInDb(db, gameId, RUN_HOOKS);
	/** Rows of the fixtures in the result tables. */
	const written = async (ids: number[]) => {
		const list = `{${ids.join(",")}}`;
		const [r] = await db.execute<{
			results: number;
			fixtures: number;
			goals: number;
			appeared: number;
		}>(
			sql`select
				(select count(*) from dugout_game_result
					where game_id = ${gameId} and fixture_id = any(${list}::int[]))::int as results,
				(select count(distinct fixture_id) from dugout_game_result
					where game_id = ${gameId} and fixture_id = any(${list}::int[]))::int as fixtures,
				(select count(*) from dugout_game_goal
					where game_id = ${gameId} and fixture_id = any(${list}::int[]))::int as goals,
				(select count(distinct fixture_id) from dugout_game_player_match
					where game_id = ${gameId} and fixture_id = any(${list}::int[]))::int as appeared`,
		);
		if (!r) throw new Error("no counts of the other country");
		return r;
	};
	const stored = async () => {
		const [r] = await db
			.select({ other: schema.gameLiveMatch.otherBackground })
			.from(schema.gameLiveMatch)
			.where(eq(schema.gameLiveMatch.gameId, gameId));
		return r?.other ?? null;
	};
	const rowDigest = async () => {
		const [r] = await db.execute<{ digest: string }>(
			sql`select md5(l::text) as digest from dugout_game_live_match l
				where game_id = ${gameId}`,
		);
		return r?.digest ?? "no row";
	};

	const started = async (row: LiveMatchRow) => {
		const at = `season ${row.seasonNo} position ${row.round}`;
		const career = await loadCareer(db, gameId);
		if (!career) throw new Error("career not loaded");
		const own = splitCountryOf(career.human.leagueApiId);
		const due = (
			await loadSplitFixtures(
				db,
				gameId,
				row.seasonNo,
				row.background.fromStep,
				row.round,
			)
		).filter((f) => f.country !== own);
		const ids = due.map((f) => f.fixtureId);
		const expected = [...new Set(due.map((f) => f.country))].sort().join(",");
		const names = (row.background.otherCountries ?? []).join(",");
		seen.rows++;
		if (ids.length > 0) seen.named++;
		seen.fixtures += ids.length;
		if (names !== expected) {
			faults.start.push(`${at}: names [${names}], due [${expected}]`);
		}
		if ((await stored()) !== null) faults.start.push(`${at}: column not empty`);
		const nothingWritten = async (when: string) => {
			const w = await written(ids);
			if (w.results + w.goals + w.appeared > 0) {
				faults.early.push(
					`${at} ${when}: ${w.results} results, ${w.goals} goals, ${w.appeared} matches with appearances`,
				);
			}
		};
		await nothingWritten("after the start");

		const way =
			mode === "background"
				? "before"
				: mode === "interrupted"
					? "never"
					: (ways[(seen.named - 1) % ways.length] ?? "before");
		const expectOutcome = (got: string[], wanted: string[]) => {
			if (got.join(",") !== wanted.join(",")) {
				faults.outcome.push(`${at}: ${got.join(",")} (expected ${wanted})`);
			}
		};

		const finish = async (
			end: () => Promise<Timed<FinishSummary>>,
		): Promise<Timed<FinishSummary>> => {
			let result: Timed<FinishSummary>;
			if (ids.length === 0) {
				// Nothing of another country is due: one light read.
				if (mode !== "interrupted") {
					expectOutcome([await playOthers()], ["none"]);
				}
				result = await end();
			} else {
				played[way]++;
				if (way === "before") {
					const t0 = performance.now();
					const outcome = await playOthers();
					othersMs.push(performance.now() - t0);
					expectOutcome([outcome], ["saved"]);
				} else if (way === "twice") {
					const both = await Promise.all([playOthers(), playOthers()]);
					expectOutcome(both.sort(), ["saved", "skipped"]);
				}
				if (way === "before" || way === "twice") {
					if ((await stored()) === null) {
						faults.outcome.push(`${at}: nothing stored before the finish`);
					}
				} else if ((await stored()) !== null) {
					faults.outcome.push(`${at}: stored without playOthersInDb`);
				}
				await nothingWritten("before the finish");
				if (way === "with the finish") {
					// In turn both at once (the finish takes the row first) and the finish about when the
					// other one writes.
					const delay =
						played[way] % 2 === 1 ? 0 : Math.round(median(othersMs));
					const [others, ended] = await Promise.allSettled([
						playOthers(),
						(async () => {
							if (delay > 0) await new Promise((r) => setTimeout(r, delay));
							return end();
						})(),
					]);
					const outcome =
						others.status === "fulfilled"
							? others.value
							: `failed: ${String(others.reason)}`;
					raced.set(outcome, (raced.get(outcome) ?? 0) + 1);
					if (others.status === "rejected") {
						faults.outcome.push(`${at}, with the finish: ${outcome}`);
					}
					if (ended.status === "rejected") throw ended.reason;
					result = ended.value;
				} else {
					result = await end();
					finishMs.push(result.ms);
				}
			}

			const w = await written(ids);
			const kept = await stored();
			const keptIds = (kept?.matches ?? [])
				.map((m) => m.fixtureId)
				.sort((a, b) => a - b);
			const dueIds = [...ids].sort((a, b) => a - b);
			if (
				w.results !== ids.length ||
				w.fixtures !== ids.length ||
				w.appeared !== ids.length ||
				(kept === null) !== (ids.length === 0) ||
				keptIds.join(",") !== dueIds.join(",")
			) {
				faults.finish.push(
					`${at}: ${ids.length} matches due, ${w.results} results of ${w.fixtures}, ${w.appeared} with appearances, ${kept === null ? "none" : keptIds.length} in the row`,
				);
			}

			// A write that comes after the end finds the row finished.
			const digest = await rowDigest();
			const late = await playOthers();
			const saved = await saveOtherBackground(db, row, {
				matches: [],
				appearances: {},
				states: [],
			});
			if (late !== "none" || saved || (await rowDigest()) !== digest) {
				faults.late.push(
					`${at}: playOthersInDb ${late}, saveOtherBackground ${saved}`,
				);
			}
			return result;
		};
		return { finish };
	};

	const report = (check: Check) => {
		const line = (list: string[]) =>
			list.length === 0
				? ""
				: `; ${list.length} wrong: ${list.slice(0, 3).join("; ")}`;
		check(
			faults.start.length === 0 && seen.named > 0,
			`--split-country ${mode}: ${seen.rows} live matches, ${seen.named} name the other country exactly when it plays (${seen.fixtures} matches), nothing stored at the start${line(faults.start)}`,
		);
		check(
			faults.outcome.length === 0,
			`--split-country ${mode}: other country played ${ways.map((w) => `${w} ${played[w]}`).join(", ")}; with the finish: ${[...raced].map(([k, n]) => `${k} ${n}`).join(", ") || "-"}${line(faults.outcome)}`,
		);
		check(
			faults.early.length === 0,
			`--split-country ${mode}: no result, goal or appearance of the other country before the finish${line(faults.early)}`,
		);
		check(
			faults.finish.length === 0,
			`--split-country ${mode}: after the finish every match of the other country has one result, and the row holds them${line(faults.finish)}`,
		);
		check(
			faults.late.length === 0,
			`--split-country ${mode}: a late write leaves the finished row unchanged${line(faults.late)}`,
		);
		const ms = (xs: number[]) =>
			xs.length === 0
				? "-"
				: `median ${median(xs).toFixed(0)} ms, max ${Math.max(...xs).toFixed(0)} (${xs.length})`;
		console.log(
			`--split-country ${mode}: playOthersInDb ${ms(othersMs)}; finish of a match with another country ${ms(finishMs)}`,
		);
	};
	return { started, report };
}

async function main(): Promise<number> {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("Missing DATABASE_URL (add it to .env).");
		return 1;
	}
	const steps = Number(arg("steps", String(LAST_LEAGUE_POSITION)));
	const season2Steps = Number(arg("season2-steps", "3"));
	const clubArg = arg("club");
	const clubId = clubArg === undefined ? undefined : Number(clubArg);
	const seed = Number(arg("seed", "1"));
	const keep = process.argv.includes("--keep");
	const sackHuman = process.argv.includes("--sack-human");
	const abroad = process.argv.includes("--abroad");
	if (
		(clubId !== undefined && startCountryArg !== undefined) ||
		(startCountryArg !== undefined &&
			startCountryArg !== "random" &&
			(startCountry === undefined ||
				(countriesArg !== undefined &&
					!countriesArg.includes(startCountry)))) ||
		!Number.isInteger(steps) ||
		steps < 1 ||
		steps > CALENDAR.PLAYOFF_POSITIONS.final ||
		!Number.isInteger(season2Steps) ||
		season2Steps < 0 ||
		season2Steps > LAST_LEAGUE_POSITION ||
		(clubId !== undefined && !Number.isInteger(clubId)) ||
		!Number.isInteger(seed) ||
		(splitArg !== undefined && splitMode === undefined) ||
		(countriesArg !== undefined &&
			(!countriesArg.every(isCountry) ||
				!countriesArg.includes(START_COUNTRY))) ||
		(abroad &&
			(sackHuman ||
				(startCountryArg !== undefined && startCountry !== START_COUNTRY) ||
				steps < CALENDAR.PLAYOFF_POSITIONS.final ||
				(countriesArg !== undefined && !countriesArg.includes(ABROAD))))
	) {
		console.error(USAGE);
		return 1;
	}

	let queries = 0;
	const conn = postgres(url, { onnotice: () => {} });
	const db = drizzle(conn, {
		schema,
		logger: { logQuery: () => void queries++ },
	});
	const api = createCaller({ db, headers: new Headers() });
	const rng = rngOf(seed);
	const stepSeed = () => Math.floor(rng() * 2 ** 31);
	let gameId: number | null = null;
	try {
		let ok = true;
		const check: Check = (pass, line) => {
			if (!pass) ok = false;
			console.log(`${pass ? "OK  " : "FAIL"} ${line}`);
		};
		const timed = async <T>(f: () => Promise<T>) => {
			const q0 = queries;
			const t0 = performance.now();
			const value = await f();
			return { value, ms: performance.now() - t0, q: queries - q0 };
		};
		const creation = await timed(() =>
			createCareer(db, {
				clubId,
				country: startCountry,
				coach: humanCoachProfile(
					{ firstName: "Smoke", nationality: "England", age: 40 },
					rng,
					seasonYearOf(1),
				),
				rng,
				countries,
				...SUPER_CUP_HOOK,
			}),
		);
		const created = creation.value;
		if (!created.ok) {
			console.error(
				`career:smoke: ${created.error.code} ${JSON.stringify(created.error.params ?? {})}`,
			);
			return 1;
		}
		gameId = created.gameId;
		const id = gameId;
		await checkCoachProfile(db, check, id, {
			nationality: "England",
			age: 40,
		});
		const first = await loadCareer(db, id);
		if (!first) throw new Error("career not loaded after create");
		console.log(
			`game ${id}: club ${created.clubId}, league ${first.human.leagueApiId} (tier ${first.human.tier}), ${first.competitions.length} competitions`,
		);
		console.log(
			`createCareer: ${creation.ms.toFixed(0)} ms, ${creation.q} queries`,
		);
		const startedIn = careerLeagueOf(first.human.leagueApiId).country;
		if (abroad && startedIn !== START_COUNTRY) {
			throw new Error(
				`--abroad needs a career that starts in ${START_COUNTRY}, club ${created.clubId} is in ${startedIn}`,
			);
		}
		const leagueIds = await loadLeagueIds(db, id);
		check(
			leagueIds.join() === expectedLeagues.join() &&
				first.competitions.length === expectedLeagues.length,
			`leagues of the career: ${leagueIds.join("/")} (expected ${expectedLeagues.join("/")})`,
		);
		const leagueClubs = leagueIds.reduce(
			(n, l) => n + CAREER_LEAGUE_SIZES[l],
			0,
		);
		await checkRanks(db, api, check, id, leagueClubs, "new career", false);
		await checkGoals(db, check, id, 1);
		const swapsOpened = created.startSwaps;
		check(
			swapsOpened === (clubId === undefined),
			`start swap ${swapsOpened ? "open" : "none"} (expected only for a random club)`,
		);
		if (clubId === undefined) {
			await checkStartClub(db, check, id, created.clubId);
		}
		if (swapsOpened) await checkStartSwaps(db, check, id, created.clubId);
		const position = async () => {
			const c = await loadCareer(db, id);
			if (!c) throw new Error("career not loaded");
			return { seasonNo: c.seasonNo, step: c.step };
		};
		/** The human's current club (null = unemployed). */
		const humanClub = async (): Promise<number | null> => {
			const [h] = await db.execute<{ club_id: number | null }>(
				sql`select club_id from dugout_game_coach where game_id = ${id} and is_human`,
			);
			return h?.club_id ?? null;
		};
		/** Country of the human's club, while unemployed of his last one. */
		const humanCountry = async (): Promise<CareerCountry> => {
			const [h] = await db.execute<{ club_id: number | null }>(
				sql`select s.club_id from dugout_game_coach_spell s
					join dugout_game_coach h on h.id = s.coach_id
					where s.game_id = ${id} and h.is_human
					order by s.from_season desc, s.from_position desc limit 1`,
			);
			const club = h?.club_id ?? null;
			const league =
				club === null ? null : (await loadClubLeagues(db, id, 1)).get(club);
			if (!league) throw new Error("no country of the human");
			return league.country;
		};
		const [humanRow] = await db.execute<{ id: number }>(
			sql`select id from dugout_game_coach where game_id = ${id} and is_human`,
		);
		if (!humanRow) throw new Error("no human coach");
		const humanCoachId = humanRow.id;
		/** What happened to the human on the coach market (printed at the end). */
		const market = {
			/** The winter window that sacked him. */
			sackedAt: null as string | null,
			/** Sacked when season 2 started: no club and no offers before its winter window. */
			sackedInSummer: false,
			idleSteps: 0,
			skipped: 0,
			offers: [] as string[],
			accepted: null as number | null,
			declined: 0,
		};
		const training: TrainingLog = {
			sessions: 0,
			perSeason: new Map(),
			perCountry: new Map(),
			reachedLimit: false,
			last: null,
			refused: new Map(),
			wrong: [],
			probed: false,
			ms: [],
		};
		const trades = newTradeLog();
		/** Players of the user's club (none while he has no club). */
		const ownPlayers = async (club: number | null) =>
			(
				await db.execute<{ player_id: number }>(
					sql`select player_id from dugout_game_player_attributes
						where game_id = ${id} and club_id = ${club} and retired_season is null`,
				)
			).map((r) => r.player_id);
		/** Whether the user's next window should have forced requests: until one was kept and one sold. */
		const forceWanted = () => trades.kept === 0 || trades.onRequest === 0;
		/**
		 * Test hook of the window: the whole squad of the user asks to leave (few have a club that wants
		 * them). His club is no buyer or seller of the AI window, so its transfers stay the ordinary
		 * ones; not with --sack-human in season 1, whose window gives the squad to an AI coach (then
		 * the requests are forced at the decision on his offers).
		 */
		const forcedRequests = async (seasonNo: number): Promise<TransferHooks> =>
			!forceWanted() || (sackHuman && seasonNo === 1)
				? {}
				: { forceLeaveRequests: await ownPlayers(await humanClub()) };
		let pendingProbed = false;
		let repeatProbed = false;
		/**
		 * When offers are pending: once in the run, a step must fail offersPending (startInDb for an
		 * employed human, idleStepInDb for an unemployed one); then the decision (employed: decline
		 * all, unemployed: accept the first; `from`: accept the best one of that country, --abroad);
		 * once, the same decision again must fail offerNotFound.
		 */
		const handleOffers = async (label: string, from?: CareerCountry) => {
			if ((await countPendingOffers(db, id)) === 0) return;
			const pending = await loadPendingOffers(db, id);
			const kinds = pending.offers
				.map((o) => `${o.kind} ${o.clubId} (tier ${o.tier})`)
				.join(", ");
			market.offers.push(`${label}: ${kinds}`);
			console.log(
				`${label}: ${pending.offers.length} offers pending (${pending.employed ? "employed" : "unemployed"}, ${pending.window} window): ${kinds}`,
			);
			if (!pendingProbed) {
				pendingProbed = true;
				let outcome = "no error";
				try {
					if (pending.employed) await startInDb(db, id, stepSeed(), RUN_HOOKS);
					else await idleStepInDb(db, id, stepSeed(), undefined, RUN_HOOKS);
				} catch (e) {
					if (!(e instanceof AppError)) throw e;
					outcome = e.code;
				}
				check(
					outcome === "offersPending",
					`${label}: a step while offers are pending (${pending.employed ? "startInDb" : "idleStepInDb"}): ${outcome}`,
				);
				const at = await position();
				await expectRefusal(db, id, training, "offersPending", {
					seasonNo: at.seasonNo,
					round: at.step,
				});
				await expectBlocked(db, id, trades, "offersPending", {
					seasonNo: at.seasonNo,
					round: at.step,
				});
			}
			const wanted = pending.offers.find(
				(o) => from === undefined || o.country === from,
			);
			if (!wanted) throw new Error(`no offer from ${from ?? "any country"}`);
			const before = await humanClub();
			const stays = pending.employed && from === undefined;
			const choice = stays
				? ({ declineAll: true } as const)
				: { accept: wanted.clubId };
			// The requests of the club he holds after the decision are stored with it.
			const force = forceWanted()
				? {
						forceLeaveRequests: await ownPlayers(
							stays ? before : wanted.clubId,
						),
					}
				: {};
			const decided = await timed(() =>
				db.transaction((tx) => decideOffers(tx, id, choice, force)),
			);
			if (decided.value.acceptedClubId === null) market.declined++;
			else market.accepted = decided.value.acceptedClubId;
			const left = await countPendingOffers(db, id);
			const club = await humanClub();
			check(
				left === 0 &&
					club !== null &&
					club === (stays ? before : wanted.clubId) &&
					decided.value.acceptedClubId === (stays ? null : wanted.clubId),
				`${label}: decision ${stays ? "decline all" : `accept ${wanted.clubId}`}: ${decided.ms.toFixed(0)} ms, ${decided.q} queries; ${decided.value.hires.length} chain hires (${decided.value.hires.map((h) => h.source).join(", ") || "-"}); ${left} pending after, the human's club ${club ?? "none"}`,
			);
			if (from !== undefined) {
				const country = await humanCountry();
				const league = (await loadCareer(db, id))?.human.leagueApiId;
				check(
					club !== before &&
						country === from &&
						league !== undefined &&
						careerLeagueOf(league).country === from,
					`--abroad: ${label}: from club ${before ?? "none"} to club ${club ?? "none"} in ${country} (league ${league ?? "?"}, expected ${from})`,
				);
			}
			if (!repeatProbed) {
				repeatProbed = true;
				let again = "no error";
				try {
					await db.transaction((tx) => decideOffers(tx, id, choice));
				} catch (e) {
					if (!(e instanceof AppError)) throw e;
					again = e.code;
				}
				check(
					again === "offerNotFound",
					`${label}: repeated decision: ${again}`,
				);
			}
		};
		/** Whether the user's club has a match in round `round` of the season's play-offs or cup. */
		const hasStageMatch = async (
			clubOfUser: number,
			seasonNo: number,
			stage: "playoff" | "cup",
			round: number,
			cup: CupId | null = null,
		) => {
			const rows = await db.execute(
				sql`select 1 from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					where gc.game_id = ${id} and gc.season_no = ${seasonNo} and gc.stage = ${stage}
						and (${cup}::int is null or cs.league_api_id = ${cup}::int)
						and f.round = ${round}
						and (f.home_club_id = ${clubOfUser} or f.away_club_id = ${clubOfUser})`,
			);
			return rows.length > 0;
		};
		/** yellow_count of every player state of the game (cup writes must not change it). */
		const yellowCounts = async () => {
			const rows = await db.execute<{
				player_id: number;
				yellow_count: number;
			}>(
				sql`select player_id, yellow_count from dugout_game_player_state
					where game_id = ${id}`,
			);
			return new Map(rows.map((r) => [r.player_id, r.yellow_count]));
		};
		/** Cup yellow cards and the players whose yellow_count a cup write changed, per season. */
		const cupYellows = new Map<
			number,
			{ yellows: number; changed: number; writes: number }
		>();
		/** The user's play-off or cup result and coach points, as written. */
		const printOwnStage = async (fixtureId: number, label: string) => {
			const [r] = await db.execute<{
				home_goals: number;
				away_goals: number;
				extra_time: boolean;
				home_pens: number | null;
				away_pens: number | null;
				score: number;
				expected: number;
				delta: number;
			}>(
				sql`select r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens,
						m.score, m.expected, m.delta
					from dugout_game_result r
					join dugout_game_coach h on h.game_id = r.game_id and h.is_human
					join dugout_game_coach_match m on m.game_id = r.game_id
						and m.season_no = r.season_no and m.fixture_id = r.fixture_id and m.coach_id = h.id
					where r.game_id = ${id} and r.fixture_id = ${fixtureId}`,
			);
			check(
				r !== undefined,
				r
					? `user's ${label} match ${fixtureId}: ${r.home_goals}:${r.away_goals}${r.extra_time ? " aet" : ""}${r.home_pens === null ? "" : `, pens ${r.home_pens}:${r.away_pens}`}; coach score ${r.score}, expected ${Number(r.expected).toFixed(3)}, delta ${Number(r.delta).toFixed(2)}`
					: `user's ${label} match ${fixtureId}: result and coach points written`,
			);
		};

		/** Times of the league steps of both seasons, with and without the user's match (TIMING lines). */
		const leagueStepMs: number[] = [];
		const noMatchMs: number[] = [];
		let seasonStartMs: number | null = null;
		const severalCountries =
			new Set(leagueIds.map((l) => careerLeagueOf(l).country)).size > 1;
		/**
		 * The ms of an idle step at the current position, rolled back: an AI coach leads the user's
		 * club and the human waits without one. The step rng is not used, but ids are taken from the
		 * sequences, so a career of one country (compared row by row with older code) is never probed.
		 */
		const probeIdleStep = async (seasonNo: number, round: number) => {
			let ms: number | null = null;
			class Rollback extends Error {}
			try {
				await db.transaction(async (tx) => {
					await tx.execute(
						sql`update dugout_game_coach set is_human = false where id = ${humanCoachId}`,
					);
					await tx.insert(schema.gameCoach).values({
						gameId: id,
						clubId: null,
						isHuman: true,
						name: "Probe",
						formation: "4-4-2",
					});
					const step = await timed(() =>
						idleStepInDb(
							tx as unknown as Db,
							id,
							round,
							{ seasonNo, round },
							RUN_HOOKS,
						),
					);
					ms = step.ms;
					throw new Rollback();
				});
			} catch (e) {
				if (!(e instanceof Rollback)) throw e;
			}
			if (ms !== null) noMatchMs.push(ms);
		};

		const split = splitMode ? splitRun(db, id, splitMode) : null;
		const draws = drawWatch(db, api, check, id);
		const dashboardMs: number[] = [];
		const clubDashboardMs: number[] = [];
		const playerDashboardMs: number[] = [];
		let exited = false;
		/** Start and finish of every cup position, over both seasons. */
		const cupPositionMs: number[] = [];
		let cupExited = false;
		let replayed = false;
		/** Whether the answer about a live match of season 2 was checked. */
		let viewChecked = false;
		let cupReplayed = false;
		/** Whether a stage without the user's match was written by two concurrent playStage calls. */
		let parallelStage = false;
		/** Seasons whose winter coach window ran (one entry per window write). */
		const winterWindows: number[] = [];
		/** Players moved per transfer window run, as text. */
		const transferWindows: string[] = [];
		/** Plays season `seasonNo` from its start up to position `last`; returns the position after it. */
		const playSteps = async (seasonNo: number, last: number) => {
			console.log(`--- season ${seasonNo}`);
			console.log(
				"steps  start_ms  start_q  finish_ms  finish_q  matches  states",
			);
			const startMs: number[] = [];
			const finishMs: number[] = [];
			const leagueMs: number[] = [];
			const playoffMs: number[] = [];
			const cupMs: number[] = [];
			/** Cup position times per cup played there (a shared position counts for both). */
			const cupMsOf = new Map<CupId, number[]>();
			const careerCups = await loadCareerCups(db, id);
			let played = 0;
			let step: number = SEASON_START;
			const idleMs: number[] = [];
			/** Cup draw timing at every position the season stands at (cup-draw-earlier). */
			const drawTiming = new Map<CupId, CupDrawTiming>();
			/** Test hook of the step writes: --sack-human and --abroad in the season 1 winter window. */
			const windowHook: WindowHooks =
				seasonNo !== 1
					? {}
					: sackHuman
						? { forceSackHuman: true }
						: abroad
							? { forceOfferFrom: ABROAD }
							: {};
			while (step <= last && step < CALENDAR.SEASON_END_POSITION) {
				const country = await humanCountry();
				const playoffRound = CALENDAR.playoffRoundOf(step, country);
				// The cup of the user's country; at a cup position without one only others play.
				const cupPosition = CALENDAR.isCupPosition(step);
				const cupsHere = cupPosition
					? await loadCupsPlayedAt(db, id, seasonNo, step)
					: [];
				const cupAt =
					cupsHere.find((c) => CUP_DEFS[c.cup].country === country) ?? null;
				const cupRound = cupAt?.round ?? null;
				await cupDrawTimingAt(db, id, drawTiming);
				const spanishPlayoffs =
					expectedLeagues.includes(141) &&
					CALENDAR.playoffRoundOf(step, "Spain") !== null;
				if (spanishPlayoffs) {
					await checkPlayoffReveal(api, check, id, step, `position ${step}`);
				}
				const userClub = await humanClub();
				const idle = userClub === null;
				if (country !== START_COUNTRY && !idle) {
					// No cup of the country he does not work in is announced to him; at a cup position the
					// screen has a round to play, that of his country when it plays one.
					const screen = await api.game.roundScreen({ gameId: id });
					const announced = screen.upcomingCup?.cup;
					const shown = screen.cup;
					if (
						screen.country !== country ||
						(announced !== undefined &&
							CUP_DEFS[announced].country !== country) ||
						(cupPosition &&
							(shown?.round == null ||
								(cupAt !== null && shown.cup !== cupAt.cup)))
					) {
						check(
							false,
							`round screen at position ${step} of a club in ${country}: country ${screen.country}, announces cup ${announced ?? "none"}, shows cup ${shown?.cup ?? "none"} round ${shown?.round ?? "none"}`,
						);
					}
				}
				if (!idle) await draws.at(seasonNo, step, userClub);
				if (idle && market.idleSteps === 0) {
					// The saved careers: no club or league, the stage of the league of his last club.
					const item = (await api.game.list()).find((c) => c.gameId === id);
					const career = await loadCareer(db, id);
					const rounds = await loadTotalRounds(
						db,
						career?.human.competitionSeasonId ?? -1,
					);
					const stage = JSON.stringify(
						careerStageOf(
							step,
							rounds,
							country,
							new Set((await loadCupCompetitionIds(db, id, seasonNo)).keys()),
						),
					);
					check(
						item?.clubId === null &&
							item.leagueApiId === null &&
							JSON.stringify(item.stage) === stage,
						`saved careers: an unemployed user of ${country} at ${JSON.stringify(item?.stage)} (expected ${stage})`,
					);
				}
				// --abroad: the last sessions the season allows are left for the club abroad.
				const saves =
					abroad &&
					seasonNo === 1 &&
					country === START_COUNTRY &&
					training.sessions >=
						PAID_TRAINING.maxSessionsPerSeason - SESSIONS_ABROAD;
				if (!saves) {
					await trainHuman(db, id, training, { seasonNo, round: step });
				}
				if (trades.openAt !== `${seasonNo}/${step}`) {
					await expectBlocked(
						db,
						id,
						trades,
						idle ? "unemployed" : "transferWindowClosed",
						{ seasonNo, round: step },
					);
				}
				const hooks = {
					...windowHook,
					...(await forcedRequests(seasonNo)),
					...RUN_HOOKS,
				};
				if (
					idle &&
					market.idleSteps >= IDLE_STEPS &&
					last >= CALENDAR.SEASON_END_POSITION - 1
				) {
					// Unemployed: the rest of the season up to the next window (or the season end).
					const skipped = await timed(() =>
						skipToWindowInDb(db, id, stepSeed, RUN_HOOKS),
					);
					const at = await position();
					console.log(
						`${`${step}-${at.step - 1}`.padStart(5)}  ${"-".padStart(8)}  ${"-".padStart(7)}  ${skipped.ms.toFixed(0).padStart(9)}  ${String(skipped.q).padStart(8)}  skip to the window: ${skipped.value} positions`,
					);
					check(
						skipped.value === at.step - step &&
							at.seasonNo === seasonNo &&
							(at.step === CALENDAR.SEASON_END_POSITION ||
								(await countPendingOffers(db, id)) > 0),
						`skip to the window from position ${step}: ${skipped.value} positions, now season ${at.seasonNo} step ${at.step} (season end ${CALENDAR.SEASON_END_POSITION} or offers pending)`,
					);
					market.skipped += skipped.value;
					idleMs.push(skipped.ms);
					await handleOffers(`season ${seasonNo} position ${at.step}`);
					played += skipped.value;
					step = at.step;
					continue;
				}
				const live = idle
					? false
					: playoffRound !== null
						? await hasStageMatch(userClub, seasonNo, "playoff", playoffRound)
						: cupPosition
							? cupAt !== null &&
								(await hasStageMatch(
									userClub,
									seasonNo,
									"cup",
									cupAt.round,
									cupAt.cup,
								))
							: true;
				if (
					severalCountries &&
					seasonNo === 1 &&
					!idle &&
					IDLE_PROBE_STEPS.includes(CALENDAR.leagueStepOf(step) ?? 0)
				) {
					await probeIdleStep(seasonNo, step);
				}
				const yellowsBefore = cupPosition ? await yellowCounts() : null;
				let from = step;
				let to = step;
				let start: { ms: number; q: number } | null = null;
				let finish: Timed<FinishSummary>;
				let note = "";
				if (idle) {
					// Unemployed: one position in the background.
					finish = await timed(() =>
						idleStepInDb(
							db,
							id,
							stepSeed(),
							{ seasonNo, round: step },
							RUN_HOOKS,
						),
					);
					market.idleSteps++;
					idleMs.push(finish.ms);
					note = "idle";
				} else if (!live && !parallelStage) {
					// #11: two concurrent writes of the same stage; the game row lock makes the second
					// wait and get roundMoved instead of a deadlock on the result rows.
					parallelStage = true;
					const at = await position();
					const expected = { seasonNo: at.seasonNo, round: at.step };
					const seeds = [stepSeed(), stepSeed()];
					finish = await timed(async () => {
						const both = await Promise.allSettled(
							seeds.map((s) => playStageInDb(db, id, s, expected, hooks)),
						);
						const won = both.filter((r) => r.status === "fulfilled");
						const lost = both.filter((r) => r.status === "rejected");
						const reasons = lost.map((r) =>
							r.reason instanceof AppError
								? r.reason.code
								: String(r.reason?.message ?? r.reason),
						);
						check(
							won.length === 1 &&
								lost.length === 1 &&
								isAppError(lost[0]?.reason, "roundMoved"),
							`concurrent playStage of position ${at.step} (season ${at.seasonNo}): ${won.length} written, rejected: ${reasons.join(", ") || "-"} (expected 1 written, roundMoved)`,
						);
						const first = won[0];
						if (!first)
							throw new Error(`no concurrent playStage won: ${reasons}`);
						return first.value;
					});
					note = "stage, concurrent";
				} else if (!live) {
					finish = await timed(() =>
						playStageInDb(db, id, stepSeed(), undefined, hooks),
					);
					note = "stage";
				} else {
					const started = await timed(() =>
						startInDb(db, id, stepSeed(), RUN_HOOKS),
					);
					start = started;
					const row = started.value;
					const others = split ? await split.started(row) : null;
					if (cupRound !== null) await draws.live(seasonNo, step);
					if (spanishPlayoffs) {
						await checkPlayoffReveal(
							api,
							check,
							id,
							step,
							`position ${step}, live match`,
						);
					}
					if (seasonNo > 1 && !viewChecked) {
						viewChecked = true;
						const view = await api.match.view({ gameId: id });
						check(
							view !== null && !leaksPotential(view),
							`season ${seasonNo} payload of the live match (match.view): ${view === null ? "missing" : "loaded"}, ${leaksPotential(view) ? "with" : "without"} a potential key`,
						);
					}
					if (!training.refused.has("matchInProgress")) {
						await expectRefusal(db, id, training, "matchInProgress", {
							seasonNo,
							round: step,
						});
					}
					if (
						trades.openAt === `${seasonNo}/${step}` ||
						!trades.refused.has("matchInProgress")
					) {
						await expectBlocked(db, id, trades, "matchInProgress", {
							seasonNo,
							round: step,
						});
					}
					from = row.background.fromStep;
					to = row.round;
					const leave =
						(playoffRound !== null && !exited) ||
						(cupRound !== null && !cupExited);
					await db.transaction(async (tx) => {
						const locked = await lockLiveRow(tx, id);
						if (!locked) throw new Error("no live row after start");
						const next = advanceMatch(
							locked,
							leave ? EXIT_MINUTE : EXTRA_TIME_END,
						);
						if (!next.ok) throw new Error(next.error.code);
						await updateLiveProgress(tx, id, {
							minute: next.minute,
							changes: next.changes,
						});
					});
					const end = () =>
						timed(() =>
							dropStaleRowOnRoundMoved(db, id, () =>
								db.transaction(async (tx) => {
									if (!leave) return finishInTx(tx, id, hooks);
									const locked = await lockLiveRow(tx, id);
									if (!locked) throw new Error("no live row to exit");
									return exitInTx(tx, id, locked, hooks);
								}),
							),
						);
					finish = others ? await others.finish(end) : await end();
					if (playoffRound !== null || cupRound !== null) {
						note = leave ? `live, left at ${EXIT_MINUTE}'` : "live";
						await printOwnStage(
							row.fixtureId,
							cupRound === null ? "play-off" : `cup round ${cupRound}`,
						);
					}
					if (leave) {
						if (cupRound === null) exited = true;
						else cupExited = true;
						let again = "no error";
						try {
							await db.transaction((tx) => finishInTx(tx, id, RUN_HOOKS));
						} catch (e) {
							if (!isAppError(e, "noMatchToFinish")) throw e;
							again = e.code;
						}
						const at = await position();
						check(
							again === "noMatchToFinish" &&
								at.seasonNo === seasonNo &&
								at.step === to + 1,
							`exit of a ${cupRound === null ? "play-off" : "cup"} match at ${EXIT_MINUTE}': a second finish gives ${again}, position season ${at.seasonNo} step ${at.step} (expected step ${to + 1})`,
						);
					}
				}
				const summary = finish.value;
				if (summary.coachWindow) {
					const w = summary.coachWindow;
					winterWindows.push(seasonNo);
					console.log(
						`winter coach window in the write ${from}-${to} -> ${summary.nextRound}: ${((start?.ms ?? 0) + finish.ms).toFixed(0)} ms (finish ${finish.ms.toFixed(0)} ms, ${finish.q} queries); at risk: loss run ${w.atRisk.losses}, cup upset ${w.atRisk.cupUpset}; sacked ${w.sacked.length} (${w.sacked.map((x) => x.reason).join(", ") || "-"}), hired ${w.hires.length} (${w.hires.map((h) => h.source).join(", ") || "-"})`,
					);
					await checkCupUpsets(
						db,
						check,
						id,
						"winter",
						{ seasonNo, position: summary.nextRound },
						w.atRisk.cupUpset,
					);
					if (w.sacked.some((x) => x.coachId === humanCoachId)) {
						market.sackedAt = `season ${seasonNo} winter, position ${summary.nextRound}`;
					}
					// Before the decision on the offers, which moves coaches and points.
					transferWindows.push(
						await checkTransferWindow(
							db,
							check,
							id,
							seasonNo,
							"winter",
							summary.nextRound,
							summary.transfers,
						),
					);
					if (live) await checkRepeatedWindowWrite(db, check, id);
					const forced = forceWanted() && !(sackHuman && seasonNo === 1);
					await handleOffers(
						`season ${seasonNo} winter`,
						abroad && seasonNo === 1 ? ABROAD : undefined,
					);
					await tradeHuman(db, api, check, id, trades, forced, {
						seasonNo,
						window: "winter",
						round: summary.nextRound,
						seed: stepSeed(),
					});
					if (sackHuman && seasonNo === 1) {
						const [sacking] = await db.execute<{ n: number }>(
							sql`select count(*)::int as n from dugout_game_coach_move
								where game_id = ${id} and coach_id = ${humanCoachId}
									and season_no = 1 and "window" = 'winter' and kind = 'sacked'`,
						);
						const club = await humanClub();
						check(
							club === null && sacking?.n === 1,
							`--sack-human: after the season 1 winter window the human is unemployed: club ${club ?? "none"}, ${sacking?.n ?? "?"} sacked moves`,
						);
					}
					await checkCoachMarket(db, check, id, `season ${seasonNo} winter`);
					await checkCoachMarketDashboards(
						db,
						check,
						id,
						`season ${seasonNo} winter`,
					);
					await checkPoints(db, check, id);
				}
				// A replay with the position after the write: not when that is a cup position (its
				// write would draw the next cup round before the results it needs).
				if (
					live &&
					!replayed &&
					cupRound === null &&
					!CALENDAR.isCupPosition(summary.nextRound)
				) {
					replayed = true;
					await checkRepeatedWrite(db, check, id);
				}
				if (live && cupRound !== null && !cupReplayed) {
					cupReplayed = true;
					await checkRepeatedCupWrite(db, check, id, seasonNo);
				}
				if (yellowsBefore !== null && cupsHere.length > 0) {
					const after = await yellowCounts();
					// The write after the FA Cup final also resets the cards of Spain (its play-offs).
					const resets =
						severalCountries && summary.nextRound === LAST_LEAGUE_POSITION;
					const spaniards = resets
						? await spanishPlayers(db, id, seasonNo)
						: new Set<number>();
					const [yellows] = await db.execute<{ n: number }>(
						sql`select count(*)::int as n from dugout_game_player_match pm
							join dugout_fixture f on f.id = pm.fixture_id
							join dugout_game_competition gc on gc.game_id = pm.game_id
								and gc.season_no = pm.season_no
								and gc.competition_season_id = f.competition_season_id
							join dugout_competition_season cs on cs.id = gc.competition_season_id
							where pm.game_id = ${id} and pm.season_no = ${seasonNo}
								and gc.stage = 'cup' and pm.yellow and (cs.league_api_id, f.round) in (${sql.join(
									cupsHere.map((c) => sql`(${c.cup}::int, ${c.round}::int)`),
									sql`, `,
								)})`,
					);
					const changed = [...after].filter(
						([playerId, n]) =>
							(yellowsBefore.get(playerId) ?? 0) !== n &&
							!(resets && n === 0 && spaniards.has(playerId)),
					).length;
					const acc = cupYellows.get(seasonNo) ?? {
						yellows: 0,
						changed: 0,
						writes: 0,
					};
					cupYellows.set(seasonNo, {
						yellows: acc.yellows + (yellows?.n ?? 0),
						changed: acc.changed + changed,
						writes: acc.writes + 1,
					});
				}
				played += to - from + 1;
				step = summary.nextRound;
				if (start) startMs.push(start.ms);
				finishMs.push(finish.ms);
				(playoffRound !== null
					? playoffMs
					: cupPosition
						? cupMs
						: leagueMs
				).push((start?.ms ?? 0) + finish.ms);
				if (CALENDAR.isLeaguePosition(from, country)) {
					(idle ? noMatchMs : leagueStepMs).push((start?.ms ?? 0) + finish.ms);
				}
				if (cupPosition) cupPositionMs.push((start?.ms ?? 0) + finish.ms);
				for (const { cup } of cupsHere) {
					const list = cupMsOf.get(cup) ?? [];
					list.push((start?.ms ?? 0) + finish.ms);
					cupMsOf.set(cup, list);
				}
				if (summary.nextRound === CALENDAR.SEASON_END_POSITION) {
					console.log(
						`step ${CALENDAR.PLAYOFF_POSITIONS.final} -> ${CALENDAR.SEASON_END_POSITION} (with the development): ${((start?.ms ?? 0) + finish.ms).toFixed(0)} ms (finish ${finish.ms.toFixed(0)} ms, ${finish.q} queries)`,
					);
				}
				const label = from === to ? `${to}` : `${from}-${to}`;
				console.log(
					`${label.padStart(5)}  ${(start ? start.ms.toFixed(0) : "-").padStart(8)}  ${String(start?.q ?? "-").padStart(7)}  ${finish.ms.toFixed(0).padStart(9)}  ${String(finish.q).padStart(8)}  ${String(summary.results).padStart(7)}  ${String(summary.states).padStart(6)}${note ? `  ${note}` : ""}`,
				);
				if (to === LAST_LEAGUE_POSITION) {
					const cards = await cardsPerCountry(db, id, seasonNo);
					check(
						cards.England === 0,
						`yellow cards zeroed before the play-offs: ${cards.England} players of England with cards`,
					);
					if (severalCountries)
						await checkSpanishCards(db, check, id, seasonNo);
				}
				if (severalCountries && summary.nextRound === LAST_LEAGUE_POSITION) {
					const cards = await cardsPerCountry(db, id, seasonNo);
					check(
						cards.Spain === 0 && cards.England > 0,
						`yellow cards of Spain zeroed before its play-offs (position ${summary.nextRound}): ${cards.Spain} players with cards, in England still ${cards.England}`,
					);
				}
			}
			const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
			const stats = (xs: number[]) =>
				xs.length === 0
					? "-"
					: `${xs.length}: sum ${sum(xs).toFixed(0)} ms, median ${median(xs).toFixed(0)}, max ${Math.max(...xs).toFixed(0)}`;
			console.log(`world steps ${played}`);
			console.log(`start         ${stats(startMs)}`);
			console.log(`finish        ${stats(finishMs)}`);
			console.log(`league step   ${stats(leagueMs)}`);
			console.log(`play-off step ${stats(playoffMs)}`);
			console.log(`cup position  ${stats(cupMs)}`);
			for (const cup of careerCups) {
				console.log(
					`  ${CUP_DEFS[cup].name.padEnd(11)} ${stats(cupMsOf.get(cup) ?? [])}`,
				);
			}
			console.log(`idle / skip   ${stats(idleMs)}`);
			const yellows = cupYellows.get(seasonNo);
			if (yellows) {
				check(
					yellows.changed === 0,
					`season ${seasonNo} cup yellows not counted: ${yellows.yellows} cup yellow cards in ${yellows.writes} cup writes, ${yellows.changed} yellow_count changes`,
				);
			}
			await cupDrawTimingAt(db, id, drawTiming);
			for (const cup of careerCups) {
				const t = drawTiming.get(cup);
				check(
					t !== undefined && t.violations.length === 0,
					`season ${seasonNo} ${CUP_DEFS[cup].name} draw timing: ${t?.checked ?? 0} positions checked, every round stored by its draw position and none before it (round 1 draw position ${CALENDAR.cupDrawPosition(cup, 1)}, first seen stored at position ${t?.firstRoundOneAt ?? "-"})${t && t.violations.length > 0 ? `; ${t.violations.slice(0, 3).join("; ")}` : ""}`,
				);
			}
			const at = await position();
			check(
				at.seasonNo === seasonNo && at.step === step,
				`position: season ${at.seasonNo}, step ${at.step} (expected season ${seasonNo}, step ${step})`,
			);
			await checkResults(db, check, id, seasonNo, step - 1);
			return at;
		};

		let at = await playSteps(1, steps);
		if (swapsOpened && at.step > 1) {
			const after = await loadStartSwap(db, id);
			check(!after.open, "start swaps closed after step 1");
		}
		const winterPosition = CALENDAR.positionOfLeagueStep(
			WINTER_WINDOW_AFTER_LEAGUE_STEP,
		);
		if (at.step > winterPosition) {
			check(
				winterWindows.filter((s) => s === 1).length === 1,
				`season 1 winter coach window ran once (after position ${winterPosition}): ${winterWindows.filter((s) => s === 1).length} times`,
			);
		}
		if (at.step === CALENDAR.SEASON_END_POSITION) {
			const records = await loadRecords(db, id, 1);
			const tables = new Map(
				[...records].map(([l, rows]) => [l, rows.map((r) => r.clubId)]),
			);
			const winners = await checkPlayoffs(db, check, id, 1, tables);
			const spain = [...tables.keys()].some(isSpanish)
				? await checkSpanishSeason(db, check, id, 1, records)
				: null;
			// A rolled back insert still takes ids from the sequences: with England alone the smoke has to
			// store exactly the rows it stored before there were other countries.
			if (spain) await checkRepeatedPlayoffs(db, check, id, 1);
			for (const cup of await loadCareerCups(db, id)) {
				await checkCup(db, check, id, 1, cup);
			}
			await checkSuperCups(db, check, id, 1, at.step);
			await checkCupBonus(db, check, id, 1);
			await checkScorerBonus(db, check, id, 1);
			await checkBonusView(db, check, id, 1);
			await checkInbox(db, check, id, "season 1 end", 1, false);
			await draws.report(startedIn);
			if (abroad) await checkAbroad(db, check, id, training);
			// Before startSeason: the points and ranks as the last step of the season left them.
			await checkEvaluation(db, check, id, 1, tables, winners, spain);
			await checkPoints(db, check, id);
			await checkRanks(db, api, check, id, leagueClubs, "season 1 end");
			dashboardMs.push(await checkDashboards(db, check, id, "season 1 end"));
			clubDashboardMs.push(
				await checkClubDashboards(db, check, id, "season 1 end"),
			);
			playerDashboardMs.push(
				await checkPlayerDashboards(db, check, id, "season 1 end"),
			);
			await checkTransferDashboards(db, check, id, "season 1 end");
			await checkDevelopment(db, check, id, 1);
			await checkCoachOffsets(db, check, id, 1);
			await checkRepeatedSeasonEnd(db, check, id, 1, stepSeed());
			if ((await loadCareerCups(db, id)).includes(COPA_DEL_REY_ID)) {
				await checkSemiFinalUpsets(db, check, id, 1);
			}
			const developed = await developmentDigest(db, id);
			const clubsBefore = await playerClubs(db, id);
			// A lineup with the user's oldest players: it must not survive a retirement among them.
			const clubBefore = await humanClub();
			let savedLineup: number[] | null = null;
			if (clubBefore !== null) {
				const oldest = await db.execute<{ player_id: number }>(
					sql`select a.player_id from dugout_game_player_attributes a
						join dugout_player p on p.id = a.player_id
						where a.game_id = ${id} and a.club_id = ${clubBefore}
						order by p.birth_date nulls last, a.player_id limit 18`,
				);
				savedLineup = oldest.map((r) => r.player_id);
				await db.insert(schema.gameLineup).values({
					gameId: id,
					formation: "4-4-2",
					style: "balanced",
					starters: savedLineup.slice(0, 11),
					bench: savedLineup.slice(11),
				});
			}
			await expectBlocked(
				db,
				id,
				trades,
				clubBefore === null ? "unemployed" : "transferWindowClosed",
				{ seasonNo: 1, round: at.step },
			);
			const forced = forceWanted();
			const hooks: SeasonStartHooks = {
				...SUPER_CUP_HOOK,
				...(await forcedRequests(2)),
				...(abroad ? { forceOfferFrom: START_COUNTRY } : {}),
			};
			const started = await timed(() => startSeason(db, id, 1, hooks));
			seasonStartMs = started.ms;
			const summer = started.value.coachWindow;
			market.sackedInSummer = summer.sacked.some(
				(x) => x.coachId === humanCoachId,
			);
			console.log(
				`startSeason (with the summer coach window): ${started.ms.toFixed(0)} ms, ${started.q} queries, ${started.value.fixtures} fixtures of season ${started.value.seasonNo}; retired ${started.value.retired}, joined ${started.value.joined}; at risk: loss run ${summer.atRisk.losses}, cup upset ${summer.atRisk.cupUpset}, relegated ${summer.atRisk.relegated}; sacked ${summer.sacked.length} (${summer.sacked.map((x) => x.reason).join(", ") || "-"}), hired ${summer.hires.length} (${summer.hires.map((h) => h.source).join(", ") || "-"})`,
			);
			await checkCupUpsets(
				db,
				check,
				id,
				"summer",
				{ seasonNo: 2, position: SEASON_START },
				summer.atRisk.cupUpset,
			);
			await checkGenerations(
				db,
				check,
				id,
				2,
				started.value,
				savedLineup,
				market.sackedInSummer,
			);
			// The next matches are played with the AI lineup, as in season 1.
			await db
				.delete(schema.gameLineup)
				.where(eq(schema.gameLineup.gameId, id));
			transferWindows.push(
				await checkTransferWindow(
					db,
					check,
					id,
					2,
					"summer",
					SEASON_START,
					started.value.transfers,
				),
			);
			// Who held each club when the goals were set (before the human's decision).
			const seatsAtGoals = new Map(
				(
					await db.execute<{ id: number; club_id: number }>(
						sql`select id, club_id from dugout_game_coach
							where game_id = ${id} and club_id is not null`,
					)
				).map((h) => [h.club_id, h.id]),
			);
			const seasonOneClub = await lastClubOf(db, id, 1);
			await handleOffers("season 2 summer", abroad ? START_COUNTRY : undefined);
			await tradeHuman(db, api, check, id, trades, forced, {
				seasonNo: 2,
				window: "summer",
				round: SEASON_START,
				seed: stepSeed(),
			});
			if (sackHuman) {
				const club = await humanClub();
				check(
					summer.offers.length >= 1 &&
						market.accepted !== null &&
						club === market.accepted,
					`--sack-human: summer window offers ${summer.offers.length} (>= 1), accepted club ${market.accepted ?? "-"}, the human's club now ${club ?? "none"}`,
				);
			}
			await checkInbox(db, check, id, "season 2 start", 1, true);
			if (sackHuman) {
				const [message] = (await loadInbox(db, id)).filter(
					(m) => m.kind === "generations",
				);
				const p =
					message && "worldJoined" in message.params ? message.params : null;
				check(
					clubBefore === null &&
						p?.clubId === null &&
						p.joined.length + p.retired.length === 0 &&
						p.worldJoined === started.value.joined &&
						p.worldRetired === started.value.retired,
					`--sack-human: the generations message of an unemployed user has no club (${p?.clubId ?? "none"}) and the world counts ${p?.worldJoined ?? "?"}/${p?.worldRetired ?? "?"} = ${started.value.joined}/${started.value.retired}`,
				);
			}
			if ((await humanClub()) !== null) {
				await checkPayloads(db, api, check, id, "season 2 start");
			} else {
				console.log("skipped the API payloads: the user has no club");
			}
			await checkCoachMarket(db, check, id, "season 2 summer");
			await checkCoachMarketDashboards(db, check, id, "season 2 summer");
			await checkPoints(db, check, id);
			const once = await worldCounts(db, id);
			let again = "no error";
			try {
				await startSeason(db, id, undefined, SUPER_CUP_HOOK);
			} catch (e) {
				if (!isAppError(e, "roundMoved")) throw e;
				again = e.code;
			}
			const twice = await worldCounts(db, id);
			check(
				again === "roundMoved" && once === twice,
				`repeated startSeason: ${again}, world unchanged (${twice})`,
			);
			const restarted = await developmentDigest(db, id);
			check(
				restarted === developed,
				`startSeason and its repeat leave the development alone: ${restarted}`,
			);
			// The clubs left out of that digest: changed by the summer rows of the ledgers only (the
			// academy players join first and may move in the same window).
			const summerMoves = (await loadTransferLedger(db, id)).filter(
				(t) => t.season_no === 2 && t.window === "summer",
			);
			const joiners = await loadJoiners(db, id);
			for (const p of joiners) clubsBefore.set(p.playerId, p.clubId);
			const broken = applyTransfers(clubsBefore, summerMoves);
			const clubsAfter = await playerClubs(db, id);
			const strayed = [...clubsAfter].filter(
				([p, club]) => clubsBefore.get(p) !== club,
			).length;
			check(
				broken === 0 && strayed === 0 && clubsAfter.size === clubsBefore.size,
				`startSeason moved players by the ledgers only: ${joiners.length} academy players, ${summerMoves.length} transfers (${broken} not from the player's club), ${strayed} of ${clubsAfter.size} players at another club than before + ledger`,
			);
			await checkGoals(db, check, id, 2, seatsAtGoals);
			const [tired] = await db.execute<{ n: number }>(
				sql`select count(*)::int as n from dugout_game_player_state
					where game_id = ${id} and (fitness <> 100 or yellow_count <> 0)`,
			);
			check(
				tired?.n === 0,
				`fitness 100 and no yellow cards at the start of season 2: ${tired?.n ?? "?"} players differ`,
			);
			await checkTransition(db, check, id, tables, winners, spain);
			await checkHistory(db, api, check, id, seasonOneClub, tables);
			// The human's league in season 2 against his move (or his new club's league).
			const now = await loadCareer(db, id);
			const clubNow = now?.human.clubId ?? null;
			const clubLeague = (await loadMembership(db, id, 2)).find(
				(m) => m.clubId === clubNow,
			)?.leagueApiId;
			const place =
				(tables.get(first.human.leagueApiId) ?? []).indexOf(created.clubId) + 1;
			check(
				now !== null &&
					(clubNow === null
						? market.sackedInSummer
						: now.human.leagueApiId === clubLeague),
				`human's club ${clubNow ?? "none"}${clubNow === created.clubId ? `: place ${place} in ${first.human.leagueApiId} ->` : ` (career club ${created.clubId} left):`} season 2 in ${now?.human.leagueApiId ?? "?"} (fixtures: ${clubLeague ?? "?"})`,
			);
			at = await playSteps(2, season2Steps);
			if ((await loadCareerCups(db, id)).includes(COPA_DEL_REY_ID)) {
				await checkCopaOrder(db, check, id, 2, at.step);
			}
			await checkSuperCups(db, check, id, 2, at.step);
			await checkInbox(db, check, id, "season 2 steps", 1, true);
			if (season2Steps > 0) await checkSeasonTwoPoints(db, check, id);
			await checkRetired(db, check, id, "season 2 steps");
		} else {
			console.log(
				`season 1 not finished (step ${at.step}): season 2 not started (--steps ${CALENDAR.PLAYOFF_POSITIONS.final})`,
			);
		}

		split?.report(check);

		// --- consistency of the current season and the coach points ---------------------------
		// One club per player and >= 11 players per world club (the squads a start plays with).
		const input = await loadStartInput(db, id, RUN_HOOKS.countryOf);
		if (!input) throw new Error("start input not loaded");
		const clubsOf = new Map<number, number>();
		for (const squad of input.squads.values()) {
			for (const p of squad)
				clubsOf.set(p.playerId, (clubsOf.get(p.playerId) ?? 0) + 1);
		}
		const twice = [...clubsOf.values()].filter((n) => n > 1).length;
		check(twice === 0, `players in two clubs: ${twice} (of ${clubsOf.size})`);
		const worldClubs = new Set(
			input.fixtures.flatMap((f) => [f.homeClubId, f.awayClubId]),
		);
		const short = [...worldClubs].filter(
			(c) => (input.squads.get(c)?.length ?? 0) < MIN_SQUAD_SIZE,
		);
		check(
			short.length === 0,
			`world clubs with >= ${MIN_SQUAD_SIZE} players: ${worldClubs.size - short.length}/${worldClubs.size}${short.length > 0 ? ` (short: ${short.join(", ")})` : ""}`,
		);
		// Attributes stored at the creation = recomputed now from the season stats.
		// With the retired players, who keep their rows.
		const stored = await loadStoredPlayers(db, id);
		const recomputed = await computeWorldAttributes(db, id);
		// Start swaps changed the clubs of the picked players: apply them to the recomputed world.
		const picks = await db
			.select()
			.from(schema.gameStartSwap)
			.where(eq(schema.gameStartSwap.gameId, id));
		for (const pick of picks) {
			if (pick.incomingPlayerId === null || pick.leavingPlayerId === null)
				continue;
			const out = recomputed.find((p) => p.playerId === pick.leavingPlayerId);
			const inc = recomputed.find((p) => p.playerId === pick.incomingPlayerId);
			if (out && inc) {
				const outClub = out.clubId;
				out.clubId = inc.clubId;
				inc.clubId = outClub;
			}
		}
		// The academy players with the values they joined with.
		const joiners = await loadJoiners(db, id);
		recomputed.push(...joiners);
		// Then the transfers, in order: each player must be at the club he leaves.
		const transfers = await loadTransferLedger(db, id);
		const clubsNow = new Map(recomputed.map((p) => [p.playerId, p.clubId]));
		const offChain = applyTransfers(clubsNow, transfers);
		for (const p of recomputed) p.clubId = clubsNow.get(p.playerId) ?? p.clubId;
		check(
			offChain === 0,
			`transfers follow the players' clubs from the career start: ${offChain} of ${transfers.length} from a club the player was not at`,
		);
		await checkTransferLedger(db, check, id, transferWindows.length, trades);
		await checkLeaveRequests(db, check, id, trades);
		await checkArrivals(db, check, id, "end");
		const changes = await loadAttributeDeltas(db, id);
		const cmp = compareWorldAttributes(stored, recomputed, changes.deltas);
		check(
			stored.length === recomputed.length &&
				cmp.onlyStored === 0 &&
				cmp.onlyComputed === 0 &&
				cmp.differing === 0,
			`stored attributes and clubs = recomputed + start swaps + ${joiners.length} academy players + transfers + development deltas + training gains (${changes.deltas.size} players changed, ${changes.gains} gains in ${changes.sessions} paid sessions): ${stored.length} stored, ${recomputed.length} recomputed, ${cmp.onlyStored} only stored, ${cmp.onlyComputed} only recomputed, ${cmp.differing} differ${cmp.example ? ` (${cmp.example})` : ""}`,
		);
		const [states] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from dugout_game_player_state where game_id = ${id}`,
		);
		console.log(`player states of the game: ${states?.n ?? 0}`);
		await checkAppearances(db, check, id);
		await checkCupFinalLeagues(db, check, id);
		await checkMatchStats(db, check, id);
		// Coach points: the ledger, the sums, zero-sum matches, ranks and the human's start.
		const [ledger] = await db.execute<{ rows: number; results: number }>(
			sql`select
					(select count(*) from dugout_game_coach_match where game_id = ${id})::int as rows,
					(select count(*) from dugout_game_result where game_id = ${id})::int as results`,
		);
		check(
			ledger !== undefined && ledger.rows === 2 * ledger.results,
			`coach ledger: ${ledger?.rows ?? 0} rows, expected 2 x ${ledger?.results ?? 0} results`,
		);
		await checkPoints(db, check, id);
		const seasonPlayed = at.seasonNo > 1;
		const mustRefuse: AppErrorCode[] = [
			"trainingTooExpensive",
			"matchInProgress",
		];
		if (seasonPlayed) {
			mustRefuse.push("badTraining", "roundMoved", "trainingUsed");
			mustRefuse.push(
				market.sackedAt === null ? "trainingClosed" : "unemployed",
			);
		}
		// An employed human who played the whole of season 1 must have hit the season limit.
		if (training.reachedLimit || (seasonPlayed && market.sackedAt === null)) {
			mustRefuse.push("trainingLimit");
		}
		if (pendingProbed) mustRefuse.push("offersPending");
		await checkTraining(db, check, id, training, seasonPlayed, mustRefuse);
		// Every delta = B x tier weight (x the play-off factor) x (score - expected), times the
		// luck and, near zero, the protection: a loss between nothing and the luck, a gain up to double.
		const weight = sql.join(
			Object.entries(COACH_POINTS.tierWeights).map(
				([tier, w]) => sql`when ${Number(tier)}::int then ${w}::float8`,
			),
			sql` `,
		);
		const [pairs] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from (
					select season_no, fixture_id from dugout_game_coach_match
					where game_id = ${id}
					group by season_no, fixture_id
					having count(*) <> 2
				) x`,
		);
		check(pairs?.n === 0, `matches with two deltas: ${pairs?.n ?? "?"} wrong`);
		// The two ledger rows of a match carry the clubs of its two sides.
		const [sides] = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from (
					select m.season_no, m.fixture_id
					from dugout_game_coach_match m
					join dugout_fixture f on f.id = m.fixture_id
					where m.game_id = ${id}
					group by m.season_no, m.fixture_id, f.home_club_id, f.away_club_id
					having count(*) filter (where m.club_id = f.home_club_id) <> 1
						or count(*) filter (where m.club_id = f.away_club_id) <> 1
				) x`,
		);
		check(
			sides?.n === 0,
			`ledger rows of a match carry the club of each side: ${sides?.n ?? "?"} wrong`,
		);
		const low = 1 - COACH_POINTS.luck;
		const high = 1 + COACH_POINTS.luck;
		// A cup match weighs with the higher tier (lower number) of the two clubs' leagues.
		const [weights] = await db.execute<{
			playoff: number;
			cup: number;
			wrong: number;
		}>(
			sql`with league_tier as (
					select distinct gc.season_no, x.club_id, gc.tier
					from dugout_game_competition gc
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					cross join lateral (values (f.home_club_id), (f.away_club_id)) as x(club_id)
					where gc.game_id = ${id} and gc.stage = 'league'
				)
				select count(*) filter (where stage = 'playoff')::int as playoff,
					count(*) filter (where stage = 'cup')::int as cup,
					count(*) filter (where raw is null or case
						when raw > 0 then delta < raw * ${low}::float8 - 1e-6
							or delta > raw * ${2 * high}::float8 + 1e-6
						else delta > 1e-6 or delta < raw * ${high}::float8 - 1e-6
					end)::int as wrong
				from (
					select gc.stage, m.delta,
						${COACH_POINTS.base * COACH_POINTS.countryWeight}::float8
							* (case (case when gc.stage = 'cup' then least(th.tier, ta.tier)
								else gc.tier end) ${weight} end)
							* (case when gc.stage = 'playoff' then ${PLAYOFF_WEIGHT_FACTOR}::float8 else 1 end)
							* (m.score::float8 - m.expected) as raw
					from dugout_game_coach_match m
					join dugout_fixture f on f.id = m.fixture_id
					join dugout_game_competition gc on gc.game_id = m.game_id
						and gc.season_no = m.season_no and gc.competition_season_id = f.competition_season_id
					left join league_tier th on th.season_no = m.season_no and th.club_id = f.home_club_id
					left join league_tier ta on ta.season_no = m.season_no and ta.club_id = f.away_club_id
					where m.game_id = ${id}
				) x`,
		);
		check(
			weights?.wrong === 0,
			`deltas with the weight of their tier (cup: the higher tier of the two clubs), play-offs x ${PLAYOFF_WEIGHT_FACTOR}, within luck and protection (${weights?.playoff ?? 0} play-off rows, ${weights?.cup ?? 0} cup rows): ${weights?.wrong ?? "?"} wrong`,
		);
		await checkRanks(
			db,
			api,
			check,
			id,
			worldClubs.size,
			`season ${at.seasonNo} step ${at.step}`,
		);
		await checkBackgroundLeagues(db, api, check, id, at.seasonNo);
		await checkPool(db, api, check, id);
		await checkCoachMarket(
			db,
			check,
			id,
			`season ${at.seasonNo} step ${at.step}`,
		);
		await checkCoachMarketDashboards(
			db,
			check,
			id,
			`season ${at.seasonNo} step ${at.step}`,
		);
		dashboardMs.push(
			await checkDashboards(
				db,
				check,
				id,
				`season ${at.seasonNo} step ${at.step}`,
			),
		);
		if (transferWindows.length > 0) {
			await checkTransferDashboards(
				db,
				check,
				id,
				`season ${at.seasonNo} step ${at.step}`,
			);
		}
		clubDashboardMs.push(
			await checkClubDashboards(
				db,
				check,
				id,
				`season ${at.seasonNo} step ${at.step}`,
			),
		);
		playerDashboardMs.push(
			await checkPlayerDashboards(
				db,
				check,
				id,
				`season ${at.seasonNo} step ${at.step}`,
			),
		);
		console.log(
			`loadPlayerDashboard: max ${Math.max(...playerDashboardMs).toFixed(0)} ms over the checked players (${playerDashboardMs.map((m) => m.toFixed(0)).join(", ")} per check); nationalities without a code: ${nationalitiesMissing}`,
		);
		console.log(
			`loadClubDashboard: max ${Math.max(...clubDashboardMs).toFixed(0)} ms over the checked clubs (${clubDashboardMs.map((m) => m.toFixed(0)).join(", ")} per check)`,
		);
		console.log(
			`loadCoachDashboard: max ${Math.max(...dashboardMs).toFixed(0)} ms over the checked coaches (${dashboardMs.map((m) => m.toFixed(0)).join(", ")} per check)`,
		);
		const ranking = await db.execute<{
			rank: number | null;
			name: string;
			club_name: string | null;
			is_human: boolean;
			points: number;
			seed_points: number;
		}>(
			sql`select h.rank, h.name, c.name as club_name, h.is_human, h.points, h.seed_points
				from dugout_game_coach h
				left join dugout_club c on c.id = h.club_id
				where h.game_id = ${id}
				order by h.rank`,
		);
		const human = ranking.find((r) => r.is_human);
		check(
			human !== undefined && Number(human.seed_points) === 0,
			`human starts with 0 points: seed_points ${human?.seed_points ?? "?"}`,
		);
		const rankLine = (r: (typeof ranking)[number]) =>
			`${String(r.rank ?? "-").padStart(3)}. ${r.name || "(no name)"} (${r.club_name ?? "no club"}): ${Number(r.points).toFixed(1)} pts, start ${Number(r.seed_points).toFixed(1)}`;
		console.log("ranking top 5:");
		for (const r of ranking.slice(0, 5)) console.log(rankLine(r));
		if (human) {
			console.log(
				`player (of ${ranking.filter((r) => r.rank !== null).length}):`,
			);
			console.log(rankLine(human));
		}
		if (!keep) {
			// One delete cascades to the game's competitions, fixtures, results, states and attributes.
			const deleted = await timed(() =>
				db.delete(schema.game).where(eq(schema.game.id, id)),
			);
			gameId = null;
			check(
				deleted.ms < GENERATION_RULES.deleteMs,
				`career deleted in ${deleted.ms.toFixed(0)} ms (under ${GENERATION_RULES.deleteMs})`,
			);
			const [left] = await db.execute<{ n: number }>(
				sql`select ((select count(*) from dugout_competition_season where game_id = ${id})
						+ (select count(*) from dugout_fixture where source_key like ${`game:${id}:%`})
						+ (select count(*) from dugout_game_result where game_id = ${id})
						+ (select count(*) from dugout_game_player_attributes where game_id = ${id})
						+ (select count(*) from dugout_game_training_session where game_id = ${id})
						+ (select count(*) from dugout_game_transfer where game_id = ${id})
						+ (select count(*) from dugout_game_leave_request where game_id = ${id})
						+ (select count(*) from dugout_game_generation where game_id = ${id})
						+ (select count(*) from dugout_player where game_id = ${id}))::int as n`,
			);
			check(
				left?.n === 0,
				`game ${id} deleted (use --keep to keep it): ${left?.n ?? "?"} rows of it left`,
			);
		}
		console.log(
			`transfers per window: ${transferWindows.join(", ") || "none"}`,
		);
		console.log(
			`user's transfers: ${trades.windows.join("; ") || "no window"}`,
		);
		console.log(
			`human on the coach market: sacked ${market.sackedAt ?? (market.sackedInSummer ? "season 2 summer" : "never")}; unemployed positions ${market.idleSteps} idle + ${market.skipped} skipped; offers ${market.offers.length === 0 ? "none" : market.offers.join("; ")}; accepted ${market.accepted ?? "-"}, declined ${market.declined}`,
		);
		if (sackHuman) {
			check(
				market.sackedAt !== null &&
					market.idleSteps + market.skipped > 0 &&
					(steps < CALENDAR.PLAYOFF_POSITIONS.final ||
						market.accepted !== null),
				`--sack-human: sacked ${market.sackedAt ?? "never"}, ${market.idleSteps + market.skipped} unemployed positions, accepted ${market.accepted ?? "-"}`,
			);
		}
		if (!parallelStage) {
			console.log(
				"skipped concurrent playStage: no stage without the user's match in this run",
			);
		}
		for (const [name, ms] of [
			["league-step", leagueStepMs],
			["no-user-match", noMatchMs],
		] as const) {
			console.log(
				`TIMING ${name}-median-ms=${median(ms).toFixed(0)} samples=${ms.length}`,
			);
		}
		if (cupPositionMs.length > 0) {
			console.log(
				`TIMING cup-position-max-ms=${Math.max(...cupPositionMs).toFixed(0)}`,
			);
		}
		console.log(`TIMING create-ms=${creation.ms.toFixed(0)}`);
		if (seasonStartMs !== null) {
			console.log(`TIMING season-start-ms=${seasonStartMs.toFixed(0)}`);
		}
		console.log(ok ? "consistency OK" : "consistency FAILED");
		return ok ? 0 : 3;
	} finally {
		if (gameId !== null && !keep) {
			await db.delete(schema.game).where(eq(schema.game.id, gameId));
			console.log(`game ${gameId} deleted (use --keep to keep it)`);
		} else if (gameId !== null) {
			console.log(`game ${gameId} kept`);
		}
		await conn.end();
	}
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(
			`career:smoke error: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	},
);
