// Drizzle schema. Every table goes through `createTable`, which prefixes names with `dugout_`
// (drizzle.config.ts filters on that prefix). Change the schema via `npm run db:generate` +
// `npm run db:migrate`; migrations live in `drizzle/` and are committed.

import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	doublePrecision,
	index,
	integer,
	jsonb,
	numeric,
	pgTableCreator,
	primaryKey,
	real,
	smallint,
	text,
	timestamp,
	unique,
	uniqueIndex,
} from "drizzle-orm/pg-core";

import type { AttributeId, Position } from "~/engine/attributes";
import type { GoalId, GoalOutcome } from "~/engine/board-goal";
import type { LiveChange, LiveSetup } from "~/engine/live-match";
import type { TrainingGain, TrainingInjury } from "~/engine/paid-training";
import type { TrainingArea, TrainingFocus } from "~/engine/player-development";
import type { RedCard } from "~/engine/player-state";
import type { ClubMove } from "~/engine/season-transition";
import type { InboxKind, InboxMessageParams } from "~/server/game/inbox-model";
import type {
	StoredBackground,
	StoredOtherBackground,
} from "~/server/game/match-flow";

export const createTable = pgTableCreator((name) => `dugout_${name}`);

// Competition-independent import tables: API ids are the natural keys used for upserts.

export const competitionSeason = createTable(
	"competition_season",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		leagueApiId: integer("league_api_id").notNull(),
		// Start year of the season (2024 = 2024/25).
		season: integer().notNull(),
		name: text().notNull(),
		country: text(),
		startsOn: date("starts_on", { mode: "string" }),
		endsOn: date("ends_on", { mode: "string" }),
		// Squad version of the season: "generated" (S-14 generator) or "api" (real squads).
		squadSource: text("squad_source").notNull().default("generated"),
		// Set on an "api" version once it passed calibration; new games pick it then.
		readyAt: timestamp("ready_at", { withTimezone: true }),
		// Match model fitted to the real season by calibration; null = MATCH_MODEL value.
		strengthBeta: doublePrecision("strength_beta"),
		logBaseGoals: doublePrecision("log_base_goals"),
		// Null = an imported (global) competition. Set = a competition of one game, deleted with
		// it: squad_source "game" (a league of season N+1), "game_playoff" (the play-offs of
		// season N), "game_playout" (Spain's play-off against relegation) or "game_cup" (a cup of season N: league_api_id 48 the League Cup, 45 the FA Cup, 143 the Copa del Rey). Import,
		// calibration and reports read global rows only.
		gameId: integer("game_id").references(() => game.id, {
			onDelete: "cascade",
		}),
	},
	(t) => [
		uniqueIndex("competition_season_league_season_source_uq")
			.on(t.leagueApiId, t.season, t.squadSource)
			.where(sql`${t.gameId} is null`),
		uniqueIndex("competition_season_game_league_season_source_uq")
			.on(t.gameId, t.leagueApiId, t.season, t.squadSource)
			.where(sql`${t.gameId} is not null`),
	],
);

export const club = createTable("club", {
	id: integer().primaryKey().generatedByDefaultAsIdentity(),
	// Null for clubs loaded from openfootball only.
	apiId: integer("api_id").unique(),
	// "of:<slug>" key of the openfootball source; null for API-only clubs.
	sourceKey: text("source_key").unique(),
	name: text().notNull(),
	code: text(),
	country: text(),
	logoUrl: text("logo_url"),
});

export const player = createTable(
	"player",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		// Null for generated players (see sourceKey).
		apiId: integer("api_id").unique(),
		// "gen:<clubKey>:<season>:<nr>" key of generated players, "academy:<game>:<season>:<club>:<nr>"
		// of the academy players of a career; null for API players.
		sourceKey: text("source_key").unique(),
		firstName: text("first_name"),
		lastName: text("last_name"),
		name: text().notNull(),
		birthDate: date("birth_date", { mode: "string" }),
		nationality: text(),
		heightCm: integer("height_cm"),
		weightKg: integer("weight_kg"),
		// Null = an imported or generated player, shared by all careers. Set = an academy player of one
		// game (src/server/game/generations.ts), deleted with it: he never gets squad_member or
		// player_season_stats rows, and every per-game table that references a player needs its own
		// game_id cascade, or the game cannot be deleted.
		gameId: integer("game_id").references(() => game.id, {
			onDelete: "cascade",
		}),
	},
	(t) => [index("player_game_idx").on(t.gameId)],
);

// One generated coach per club (his favourite formation drives AI clubs).
export const coach = createTable("coach", {
	clubId: integer("club_id")
		.primaryKey()
		.references(() => club.id),
	firstName: text("first_name"),
	lastName: text("last_name"),
	name: text().notNull(),
	nationality: text(),
	birthDate: date("birth_date", { mode: "string" }),
	formation: text().notNull(),
});

const counter = (column: string) => integer(column).notNull().default(0);

export const playerSeasonStats = createTable(
	"player_season_stats",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		competitionSeasonId: integer("competition_season_id")
			.notNull()
			.references(() => competitionSeason.id),
		position: text(),
		appearances: counter("appearances"),
		lineups: counter("lineups"),
		minutes: counter("minutes"),
		subsIn: counter("subs_in"),
		subsOut: counter("subs_out"),
		bench: counter("bench"),
		shotsTotal: counter("shots_total"),
		shotsOn: counter("shots_on"),
		goals: counter("goals"),
		goalsConceded: counter("goals_conceded"),
		assists: counter("assists"),
		saves: counter("saves"),
		passesTotal: counter("passes_total"),
		passesKey: counter("passes_key"),
		tackles: counter("tackles"),
		blocks: counter("blocks"),
		interceptions: counter("interceptions"),
		duels: counter("duels"),
		duelsWon: counter("duels_won"),
		dribblesAttempts: counter("dribbles_attempts"),
		dribblesSuccess: counter("dribbles_success"),
		dribblesPast: counter("dribbles_past"),
		foulsDrawn: counter("fouls_drawn"),
		foulsCommitted: counter("fouls_committed"),
		yellowCards: counter("yellow_cards"),
		yellowRedCards: counter("yellow_red_cards"),
		redCards: counter("red_cards"),
		penaltyWon: counter("penalty_won"),
		penaltyCommitted: counter("penalty_committed"),
		penaltyScored: counter("penalty_scored"),
		penaltyMissed: counter("penalty_missed"),
		penaltySaved: counter("penalty_saved"),
		rating: numeric({ precision: 5, scale: 3, mode: "number" }),
		// API's passes.accuracy as received (meaning differs per response), not interpreted.
		passesAccuracyRaw: integer("passes_accuracy_raw"),
	},
	(t) => [
		unique("player_season_stats_uq").on(
			t.playerId,
			t.clubId,
			t.competitionSeasonId,
		),
	],
);

export const squadMember = createTable(
	"squad_member",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		competitionSeasonId: integer("competition_season_id")
			.notNull()
			.references(() => competitionSeason.id),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		// The club the player counts for in the game (see normalizePlayers).
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		position: text(),
	},
	(t) => [
		unique("squad_member_uq").on(t.competitionSeasonId, t.playerId),
		// Squad of one club in one season.
		index("squad_member_club_season_idx").on(t.clubId, t.competitionSeasonId),
		index("squad_member_player_idx").on(t.playerId),
	],
);

export const fixture = createTable(
	"fixture",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		apiId: integer("api_id").unique(),
		sourceKey: text("source_key").unique(),
		competitionSeasonId: integer("competition_season_id")
			.notNull()
			.references(() => competitionSeason.id, { onDelete: "cascade" }),
		round: integer().notNull(),
		kickoffAt: timestamp("kickoff_at", {
			withTimezone: true,
			mode: "date",
		}).notNull(),
		status: text().notNull(),
		homeClubId: integer("home_club_id")
			.notNull()
			.references(() => club.id),
		awayClubId: integer("away_club_id")
			.notNull()
			.references(() => club.id),
		// Null for fixtures not played yet.
		homeGoals: integer("home_goals"),
		awayGoals: integer("away_goals"),
		homeGoalsHt: integer("home_goals_ht"),
		awayGoalsHt: integer("away_goals_ht"),
	},
	(t) => [
		// Round screen: fixtures of one season by round.
		index("fixture_season_round_idx").on(t.competitionSeasonId, t.round),
		// Club lookups; with the season, the league of a cup club (cup records, #81).
		index("fixture_home_club_season_idx").on(
			t.homeClubId,
			t.competitionSeasonId,
		),
		index("fixture_away_club_idx").on(t.awayClubId),
	],
);

// Game state. Results are the game's own, never the real fixture goals.

export const game = createTable("game", {
	id: integer().primaryKey().generatedByDefaultAsIdentity(),
	// Position in the season, 1..66 (CALENDAR in src/engine/world-calendar.ts): the 46 league steps
	// of the world calendar (every league maps its rounds onto them) with the 7 League Cup and 9 FA
	// Cup rounds between them (1..62), then the promotion play-offs (CALENDAR.PLAYOFF_POSITIONS,
	// 63-65; Spain plays its four rounds at 62-65) and the finished season (CALENDAR.SEASON_END_POSITION, 66).
	currentRound: integer("current_round").notNull().default(1),
	// Season of the game, from 1; season N+1 has its own competitions (startSeason).
	seasonNo: integer("season_no").notNull().default(1),
	createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
		.notNull()
		.defaultNow(),
	// Null = career created before the coach points: its start points are given at the next step write.
	rankingSeededAt: timestamp("ranking_seeded_at", {
		withTimezone: true,
		mode: "date",
	}),
	// Training focus of the user's club (TRAINING_FOCUS_IDS); stamped on every league step written.
	trainingFocus: text("training_focus")
		.$type<TrainingFocus>()
		.notNull()
		.default("balanced"),
	// CALENDAR position of the latest transfer window (0, or 1 in older careers = summer, else winter): the user may trade
	// while current_round equals it. Null = no window yet since the user can trade.
	transferWindowPosition: integer("transfer_window_position"),
});

// Ledger of the user's training focus: one row per league position (CALENDAR.isLeaguePosition) of a season, stamped with
// game.training_focus when the step is written. A missing step counts as balanced.
export const gameTrainingStep = createTable(
	"game_training_step",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		step: integer().notNull(),
		focus: text().$type<TrainingFocus>().notNull(),
	},
	(t) => [primaryKey({ columns: [t.gameId, t.seasonNo, t.step] })],
);

// The career world of a game per season: one row per competition (tiers 1-4 = leagues, tier 5 =
// the two non-league pool groups; a play-off competition carries the tier of its league, the League
// Cup (stage "cup") tier 1, so a query by tier must also filter by stage). Stage "pool" = the
// European pool (src/import/world/europe-pool.ts): tier 1, in season 1 only, a competition without
// fixtures whose clubs are those of its squads. Squads of every season come from the league and pool
// rows of season 1.
export const gameCompetition = createTable(
	"game_competition",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		// 1-4 = league tier, 5 = pool.
		tier: integer().notNull(),
		competitionSeasonId: integer("competition_season_id")
			.notNull()
			.references(() => competitionSeason.id),
		stage: text()
			.$type<"league" | "playoff" | "cup" | "pool">()
			.notNull()
			.default("league"),
	},
	(t) => [
		primaryKey({
			columns: [t.gameId, t.seasonNo, t.competitionSeasonId],
		}),
		index("game_competition_competition_season_idx").on(t.competitionSeasonId),
		check("game_competition_tier_ck", sql`${t.tier} between 1 and 5`),
		check(
			"game_competition_stage_ck",
			sql`${t.stage} in ('league', 'playoff', 'cup', 'pool')`,
		),
	],
);

// Coaches of a game: at most one per club of the world (the club's current coach), AI or the
// human (at most one per game); club_id null = unemployed. Club history is in game_coach_spell.
// The formation of an AI coach drives his club's tactic; the human's is the last formation he chose (Squad save or in-match change).
export const gameCoach = createTable(
	"game_coach",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		// Current club; null = unemployed.
		clubId: integer("club_id").references(() => club.id),
		isHuman: boolean("is_human").notNull().default(false),
		name: text().notNull(),
		// Profile of the seat; null for seats created before the profile existed.
		nationality: text(),
		birthDate: date("birth_date", { mode: "string" }),
		formation: text().notNull(),
		// Coach points: always seed_points + the sum of the coach's game_coach_match deltas + his
		// season bonuses (game_coach_season) - the cost of his training sessions
		// (game_training_session) - the price of the players he bought + the income from the players
		// he sold (game_transfer), never below zero.
		points: doublePrecision().notNull().default(0),
		// Start points by the club's position (0 for the human).
		seedPoints: doublePrecision("seed_points").notNull().default(0),
		// Place in the world ranking; null before the first ranking and, like the three columns
		// below, always for a coach of a background league (rankMarketCoaches).
		rank: integer(),
		// Rank before the last step write (for the change of place).
		prevRank: integer("prev_rank"),
		// Best place in the world ranking since the first step write (seed not counted) and the
		// season it was first reached; null before the first step write.
		bestRank: smallint("best_rank"),
		bestRankSeason: integer("best_rank_season"),
		createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		uniqueIndex("game_coach_game_club_uq")
			.on(t.gameId, t.clubId)
			.where(sql`${t.clubId} is not null`),
		uniqueIndex("game_coach_one_human_uq")
			.on(t.gameId)
			.where(sql`${t.isHuman}`),
		index("game_coach_club_idx").on(t.clubId),
	],
);

// Ledger of the coach points: one row per coach and match of the game.
export const gameCoachMatch = createTable(
	"game_coach_match",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		fixtureId: integer("fixture_id")
			.notNull()
			.references(() => fixture.id),
		coachId: integer("coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		// The club the coach led in this match (his side of the fixture).
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		// World step the match was played in.
		step: integer().notNull(),
		// Expected result of this coach, 0..1.
		expected: doublePrecision().notNull(),
		// Result of this coach: 1 / 0.5 / 0; after a shootout 0.75 / 0.25.
		score: real().notNull(),
		delta: doublePrecision().notNull(),
	},
	(t) => [
		primaryKey({
			columns: [t.gameId, t.seasonNo, t.fixtureId, t.coachId],
		}),
		// Season points of a coach, and his last match without a sort (the index read backwards).
		index("game_coach_match_game_coach_season_step_idx").on(
			t.gameId,
			t.coachId,
			t.seasonNo,
			t.step,
		),
		index("game_coach_match_coach_idx").on(t.coachId),
		index("game_coach_match_fixture_idx").on(t.fixtureId),
	],
);

// Ledger of the paid training sessions (src/engine/paid-training.ts): append-only, at most one per
// coach and league step. Its costs are subtracted in every sum of the coach points; its gains are
// already in game_player_attributes.
export const gameTrainingSession = createTable(
	"game_training_session",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		// The league step the session was bought for: CALENDAR.upcomingLeagueStep(step).
		leagueStep: integer("league_step").notNull(),
		coachId: integer("coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		// The club he trained.
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		// CALENDAR position of the game when he paid: the points were spent BEFORE its matches.
		step: integer().notNull(),
		kind: text().$type<"team" | "individual">().notNull(),
		area: text().$type<TrainingArea>().notNull(),
		// Individual session: the trained player.
		playerId: integer("player_id").references(() => player.id),
		// Price paid, in coach points.
		cost: doublePrecision().notNull(),
		// Improvements: player, attribute and gain in integer tenths.
		gains: jsonb().$type<TrainingGain[]>().notNull(),
		// Injuries of the session, in club matches to miss.
		injuries: jsonb().$type<TrainingInjury[]>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({
			columns: [t.gameId, t.seasonNo, t.leagueStep, t.coachId],
		}),
		index("game_training_session_coach_idx").on(t.coachId),
		index("game_training_session_club_idx").on(t.clubId),
		index("game_training_session_player_idx").on(t.playerId),
		check(
			"game_training_session_kind_ck",
			sql`${t.kind} in ('team', 'individual')`,
		),
		check(
			"game_training_session_player_ck",
			sql`(${t.kind} = 'individual') = (${t.playerId} is not null)`,
		),
		check("game_training_session_cost_ck", sql`${t.cost} > 0`),
	],
);

// Ledger of the transfers between clubs (src/engine/transfers.ts): append-only, in the order the
// window made them (seq). Every sum of the coach points subtracts the price from the buyer and adds
// the income to the seller; the player's new club is already in game_player_attributes.
export const gameTransfer = createTable(
	"game_transfer",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		// The season the window belongs to (summer: the one that starts).
		seasonNo: integer("season_no").notNull(),
		window: text().$type<"summer" | "winter">().notNull(),
		seq: integer().notNull(),
		// CALENDAR position from which the move holds: paid BEFORE its matches (0 or 1 in summer).
		position: integer().notNull(),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		fromClubId: integer("from_club_id")
			.notNull()
			.references(() => club.id),
		toClubId: integer("to_club_id")
			.notNull()
			.references(() => club.id),
		sellerCoachId: integer("seller_coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		buyerCoachId: integer("buyer_coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		// Points the buyer paid.
		price: doublePrecision().notNull(),
		// Points the seller got (0 below the floor of his league); the rest of the price is gone.
		income: doublePrecision().notNull(),
		// The facts the price follows from, as they were in the window (float8: exactly the
		// engine's numbers, so the price can be recomputed). The floors cannot be found later.
		overall: doublePrecision().notNull(),
		// Counts in the price of a prospect (marketOverall); null = not known then.
		potential: doublePrecision(),
		// Full years in the season; null = birth date unknown.
		age: smallint(),
		buyerTier: smallint("buyer_tier").notNull(),
		sellerTier: smallint("seller_tier").notNull(),
		buyerFloor: doublePrecision("buyer_floor").notNull(),
		sellerFloor: doublePrecision("seller_floor").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.seasonNo, t.window, t.seq] }),
		// A player moves at most once per window.
		unique("game_transfer_once_uq").on(
			t.gameId,
			t.seasonNo,
			t.window,
			t.playerId,
		),
		index("game_transfer_buyer_idx").on(t.buyerCoachId),
		index("game_transfer_seller_idx").on(t.sellerCoachId),
		index("game_transfer_player_idx").on(t.playerId),
		index("game_transfer_game_from_club_idx").on(t.gameId, t.fromClubId),
		index("game_transfer_game_to_club_idx").on(t.gameId, t.toClubId),
		check("game_transfer_window_ck", sql`${t.window} in ('summer', 'winter')`),
		check("game_transfer_clubs_ck", sql`${t.fromClubId} <> ${t.toClubId}`),
		check("game_transfer_price_ck", sql`${t.price} > 0`),
		check(
			"game_transfer_income_ck",
			sql`${t.income} >= 0 and ${t.income} <= ${t.price}`,
		),
	],
);

// Players of the user's club who ask to leave in a transfer window (src/engine/transfers.ts), written
// once when his window opens. The facts never change; decision null = waiting for the user, 'kept' =
// he paid the cost (every sum of the coach points subtracts it), 'sold' = the transfer is in
// game_transfer and does not count towards his sales limit, 'lapsed' = no club could buy the player
// any more (no cost).
export const gameLeaveRequest = createTable(
	"game_leave_request",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		window: text().$type<"summer" | "winter">().notNull(),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		// CALENDAR position of the window: the cost is paid BEFORE its matches.
		position: integer().notNull(),
		// The user's coach and the club he held.
		coachId: integer("coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		// Points (float8: exactly the engine's numbers); cost = share x market value.
		marketValue: doublePrecision("market_value").notNull(),
		share: doublePrecision().notNull(),
		cost: doublePrecision().notNull(),
		decision: text().$type<"kept" | "sold" | "lapsed">(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.seasonNo, t.window, t.playerId] }),
		index("game_leave_request_coach_idx").on(t.coachId),
		index("game_leave_request_player_idx").on(t.playerId),
		check(
			"game_leave_request_window_ck",
			sql`${t.window} in ('summer', 'winter')`,
		),
		check(
			"game_leave_request_decision_ck",
			sql`${t.decision} in ('kept', 'sold', 'lapsed')`,
		),
		check("game_leave_request_cost_ck", sql`${t.cost} > 0`),
		check(
			"game_leave_request_share_ck",
			sql`${t.share} >= 0.15 and ${t.share} <= 0.4`,
		),
	],
);

// Board objective of a coaching seat per season (src/engine/board-goal.ts): set when the season
// starts; the evaluation columns and bonuses are filled once, after the play-off finals.
export const gameCoachSeason = createTable(
	"game_coach_season",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		coachId: integer("coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		// The club of this row: one row per coach and club in a season.
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		// Position at which the coach left the club during the season (null = still there or the
		// season ended with him); such a row is never evaluated and gets no bonus.
		leftPosition: integer("left_position"),
		// League of the club in the season.
		leagueApiId: integer("league_api_id").notNull(),
		expectedPlace: integer("expected_place").notNull(),
		goal: text().$type<GoalId>().notNull(),
		// The goal one rung above the main one.
		extraGoal: text("extra_goal").$type<GoalId>().notNull(),
		// Null until evaluated: place in the league table, outcome and move (null = stayed).
		finalPlace: integer("final_place"),
		outcome: text().$type<GoalOutcome>(),
		move: text().$type<ClubMove["kind"]>(),
		// Bonus points as applied (a penalty already cut so that points do not drop below zero).
		goalDelta: doublePrecision("goal_delta").notNull().default(0),
		moveDelta: doublePrecision("move_delta").notNull().default(0),
		// Trophy bonuses of the cup winners' coach: League Cup 3 stakes, FA Cup 4, Copa del Rey 7,
		// the sum when the coach won more than one (0 for every other seat).
		cupDelta: doublePrecision("cup_delta").notNull().default(0),
		// Season-end bonus for the coach's players in the top 5 scorers of the league and of each
		// cup (#40), only for a coach who led the club the whole season; 0 for every other seat.
		scorerDelta: doublePrecision("scorer_delta").notNull().default(0),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.seasonNo, t.coachId, t.clubId] }),
		index("game_coach_season_coach_idx").on(t.coachId),
		check(
			"game_coach_season_outcome_ck",
			sql`${t.outcome} in ('failed', 'met', 'exceeded')`,
		),
		check(
			"game_coach_season_move_ck",
			sql`${t.move} in ('promoted', 'playoff', 'relegated')`,
		),
	],
);

// A coach's spell at a club: opened when he takes the club (career start, hire), closed when he
// leaves it (to_* set, end_reason). Positions are CALENDAR positions of the season.
export const gameCoachSpell = createTable(
	"game_coach_spell",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		coachId: integer("coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		fromSeason: integer("from_season").notNull(),
		fromPosition: integer("from_position").notNull(),
		// Null while the spell is open.
		toSeason: integer("to_season"),
		toPosition: integer("to_position"),
		endReason: text("end_reason").$type<"sacked" | "poached">(),
	},
	(t) => [
		primaryKey({
			columns: [t.gameId, t.coachId, t.fromSeason, t.fromPosition],
		}),
		index("game_coach_spell_game_club_idx").on(t.gameId, t.clubId),
		check(
			"game_coach_spell_end_reason_ck",
			sql`${t.endReason} in ('sacked', 'poached')`,
		),
	],
);

// Log of the coach windows (src/server/game/coach-market.ts): one row per sacking and per hire,
// in the order the window made them (seq). `position` is the CALENDAR position from which the
// move holds (the first position of the new coach; 0 or 1 for the summer window).
export const gameCoachMove = createTable(
	"game_coach_move",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		window: text().$type<"summer" | "winter">().notNull(),
		seq: integer().notNull(),
		position: integer().notNull(),
		coachId: integer("coach_id")
			.notNull()
			.references(() => gameCoach.id, { onDelete: "cascade" }),
		// The club sacking or hiring.
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		kind: text().$type<"sacked" | "hired">().notNull(),
		// Sacked: why.
		reason: text().$type<
			"losses" | "relegation" | "cupUpset" | "random" | "replaced"
		>(),
		// Hired: where from (poached: fromClubId is the club he left).
		source: text().$type<"unemployed" | "poached" | "new">(),
		fromClubId: integer("from_club_id").references(() => club.id),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.seasonNo, t.window, t.seq] }),
		// A coach is sacked or hired at most once per window.
		unique("game_coach_move_once_uq").on(
			t.gameId,
			t.seasonNo,
			t.window,
			t.coachId,
			t.kind,
		),
		index("game_coach_move_coach_idx").on(t.coachId),
		check(
			"game_coach_move_window_ck",
			sql`${t.window} in ('summer', 'winter')`,
		),
		check("game_coach_move_kind_ck", sql`${t.kind} in ('sacked', 'hired')`),
		check(
			"game_coach_move_detail_ck",
			sql`(${t.kind} = 'sacked' and ${t.reason} in ('losses', 'relegation', 'cupUpset', 'random', 'replaced') and ${t.source} is null and ${t.fromClubId} is null)
				or (${t.kind} = 'hired' and ${t.reason} is null and ${t.source} in ('unemployed', 'poached', 'new')
					and (${t.source} = 'poached') = (${t.fromClubId} is not null))`,
		),
	],
);

// Offers of a coach window to the human coach (src/engine/coach-market.ts `humanOffers`): up to 3
// rows per window, created pending (`decided_at` null) by the window, stamped by the decision
// (`accepted` true on the taken offer only). `replace` = the club's AI coach is displaced
// (`replaced_coach_id`). The goal columns hold the season goal of a club held by an offer in the
// summer window (the club has no coach until the decision), copied to the coach who takes it.
export const gameCoachOffer = createTable(
	"game_coach_offer",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		window: text().$type<"summer" | "winter">().notNull(),
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		tier: integer().notNull(),
		kind: text().$type<"vacancy" | "replace">().notNull(),
		replacedCoachId: integer("replaced_coach_id").references(
			() => gameCoach.id,
			{ onDelete: "cascade" },
		),
		// CALENDAR position at which the window created the offer.
		createdPosition: integer("created_position").notNull(),
		expectedPlace: integer("expected_place"),
		goal: text().$type<GoalId>(),
		extraGoal: text("extra_goal").$type<GoalId>(),
		decidedAt: timestamp("decided_at", { withTimezone: true }),
		accepted: boolean(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.seasonNo, t.window, t.clubId] }),
		index("game_coach_offer_pending_idx")
			.on(t.gameId)
			.where(sql`${t.decidedAt} is null`),
		check(
			"game_coach_offer_window_ck",
			sql`${t.window} in ('summer', 'winter')`,
		),
		check("game_coach_offer_kind_ck", sql`${t.kind} in ('vacancy', 'replace')`),
		check(
			"game_coach_offer_replaced_ck",
			sql`(${t.kind} = 'replace') = (${t.replacedCoachId} is not null)`,
		),
	],
);

// Pre-season swaps of a career started at a random club (src/engine/start-swap.ts): START_SWAPS rows created
// pending (`decided_at` null) at career creation (older careers may hold up to 3, the check allows
// 1-3; rows beyond START_SWAPS are ignored); a pick sets the leaving and incoming player and
// the club on the other side, a skip sets `skipped`. The draw itself is deterministic from the game id
// and `candidates`, the number of players it offers (START_SWAP_CANDIDATES by the way the career
// started; 3 in older careers), so that number is stored.
export const gameStartSwap = createTable(
	"game_start_swap",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		swapNo: integer("swap_no").notNull(),
		leavingPlayerId: integer("leaving_player_id").references(() => player.id),
		incomingPlayerId: integer("incoming_player_id").references(() => player.id),
		otherClubId: integer("other_club_id").references(() => club.id),
		decidedAt: timestamp("decided_at", { withTimezone: true }),
		skipped: boolean().notNull().default(false),
		candidates: integer().notNull().default(3),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.swapNo] }),
		check("game_start_swap_no_ck", sql`${t.swapNo} between 1 and 3`),
		check(
			"game_start_swap_candidates_ck",
			sql`${t.candidates} between 1 and 5`,
		),
	],
);

// Inbox of a game (src/server/game/inbox-model.ts): one row per message, written by the step that
// causes it (cup draw, coach window, transfers, generations, season end, world moves). `position` is the CALENDAR position
// at which it arrived; `key` is unique per game and season, so a replayed write adds nothing.
// `params` holds only ids and numbers (never text), the screen renders the message in the language
// of the reader. `read_at` null = unread.
export const gameMessage = createTable(
	"game_message",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		position: integer().notNull(),
		kind: text().$type<InboxKind>().notNull(),
		key: text().notNull(),
		params: jsonb().$type<InboxMessageParams>().notNull(),
		readAt: timestamp("read_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`now()`),
	},
	(t) => [
		unique("game_message_key_uq").on(t.gameId, t.seasonNo, t.key),
		index("game_message_game_idx").on(t.gameId, t.id),
		index("game_message_unread_idx")
			.on(t.gameId)
			.where(sql`${t.readAt} is null`),
		check(
			"game_message_kind_ck",
			sql`${t.kind} in ('cupDraw', 'coachWindow', 'seasonEnd', 'worldMoves', 'coachOffers', 'transfers', 'generations')`,
		),
	],
);

export const gameResult = createTable(
	"game_result",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		fixtureId: integer("fixture_id")
			.notNull()
			.references(() => fixture.id),
		// After 90 minutes, or 120 with extra time; the shootout is not counted.
		homeGoals: integer("home_goals").notNull(),
		awayGoals: integer("away_goals").notNull(),
		extraTime: boolean("extra_time").notNull().default(false),
		// Shootout score: both set and different, or both null (no shootout).
		homePens: smallint("home_pens"),
		awayPens: smallint("away_pens"),
	},
	(t) => [
		check(
			"game_result_pens_ck",
			sql`(${t.homePens} is null and ${t.awayPens} is null) or (${t.homePens} is not null and ${t.awayPens} is not null and ${t.homePens} <> ${t.awayPens})`,
		),
		unique("game_result_game_season_fixture_uq").on(
			t.gameId,
			t.seasonNo,
			t.fixtureId,
		),
		index("game_result_fixture_idx").on(t.fixtureId),
	],
);

// Goals of the game's own matches (minute, side, scorer); a match has complete goal data when
// its row count equals home_goals + away_goals of its game_result. Rounds played before this
// table existed have no rows.
export const gameGoal = createTable(
	"game_goal",
	{
		id: integer().primaryKey().generatedByDefaultAsIdentity(),
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		fixtureId: integer("fixture_id")
			.notNull()
			.references(() => fixture.id),
		// 1.. within the match: by minute, home before away in the same minute.
		seq: integer().notNull(),
		// 1..90, up to 120 with extra time.
		minute: integer().notNull(),
		// home | away
		side: text().notNull(),
		// Null = scorer unknown (round started before scorers were stored).
		playerId: integer("player_id").references(() => player.id),
		// Null = no assist (or a goal written before assists were stored).
		assistPlayerId: integer("assist_player_id").references(() => player.id),
		// From an in-match penalty (never the shootout); false in goals written before it was stored.
		penalty: boolean().notNull().default(false),
	},
	(t) => [
		unique("game_goal_game_season_fixture_seq_uq").on(
			t.gameId,
			t.seasonNo,
			t.fixtureId,
			t.seq,
		),
		index("game_goal_fixture_idx").on(t.fixtureId),
		index("game_goal_player_idx").on(t.playerId),
		index("game_goal_assist_player_idx").on(t.assistPlayerId),
	],
);

// One saved lineup per game: starters in the slot order of the formation, bench of 0-9.
export const gameLineup = createTable("game_lineup", {
	gameId: integer("game_id")
		.primaryKey()
		.references(() => game.id, { onDelete: "cascade" }),
	formation: text().notNull(),
	style: text().notNull(),
	starters: jsonb().$type<number[]>().notNull(),
	bench: jsonb().$type<number[]>().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
		.notNull()
		.defaultNow(),
});

// Player state between matches per game (cards, bans, injuries, fitness, form). No row = fresh state.
export const gamePlayerState = createTable(
	"game_player_state",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		fitness: real().notNull(),
		form: real().notNull(),
		yellowCount: integer("yellow_count").notNull(),
		suspendedFor: integer("suspended_for").notNull(),
		injuredFor: integer("injured_for").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.playerId] }),
		index("game_player_state_player_idx").on(t.playerId),
	],
);

// The 18 attributes and hidden class of every player of a career's world, written when the career is
// created (src/server/game/player-attributes.ts); the game reads squads from here. 1-99.9, one
// decimal. club_id = the player's current club (one at a time): changed by the start swaps
// (dugout_game_start_swap, before step 1 of season 1) and by the transfer windows
// (dugout_game_transfer). A retired player keeps his row (names, positions, history) with the club he
// left, but is in no squad.
export const gamePlayerAttributes = createTable(
	"game_player_attributes",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		position: text().$type<Position>().notNull(),
		// Minutes of the source season (input of the attributes).
		minutes: integer().notNull(),
		finishing: real().notNull(),
		shooting: real().notNull(),
		penalties: real().notNull(),
		heading: real().notNull(),
		passing: real().notNull(),
		keyPassing: real("key_passing").notNull(),
		dribbling: real().notNull(),
		tackling: real().notNull(),
		interceptions: real().notNull(),
		duels: real().notNull(),
		marking: real().notNull(),
		shotStopping: real("shot_stopping").notNull(),
		penaltySaving: real("penalty_saving").notNull(),
		sweeping: real().notNull(),
		pace: real().notNull(),
		stamina: real().notNull(),
		discipline: real().notNull(),
		injuryProneness: real("injury_proneness").notNull(),
		class: real().notNull(),
		// Overall the growth by age aims at (src/engine/generations.ts), one decimal; never sent to the
		// client. Null = a career older than the potentials, until its next season end.
		potential: real(),
		// First season he is no longer in; null = active.
		retiredSeason: integer("retired_season"),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.playerId] }),
		index("game_player_attributes_game_club_idx").on(t.gameId, t.clubId),
		index("game_player_attributes_player_idx").on(t.playerId),
	],
);

// Development of every player of the world at the end of a season (src/server/game/development.ts):
// written once with the move to CALENDAR.SEASON_END_POSITION, in the same transaction as the attribute update.
export const gamePlayerDevelopment = createTable(
	"game_player_development",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		// Full years on <season year>-07-01; null = birth date unknown.
		age: smallint(),
		// Appearances with a rating in the season (all matches).
		ratedApps: smallint("rated_apps").notNull(),
		// Average rating in tenths; null = no rated appearance.
		avgRating: smallint("avg_rating"),
		// Development coach offset (rank of the coach's season result over the squad expectation in his
		// league).
		coachOffset: real("coach_offset").notNull(),
		overallBefore: real("overall_before").notNull(),
		overallAfter: real("overall_after").notNull(),
		// Delta applied per attribute (after the clamp to 1-99.9), in tenths as integers.
		deltas: jsonb().$type<Record<AttributeId, number>>().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.seasonNo, t.playerId] }),
		index("game_player_development_game_season_club_idx").on(
			t.gameId,
			t.seasonNo,
			t.clubId,
		),
		index("game_player_development_player_idx").on(t.playerId),
	],
);

// Ledger of the generations (src/server/game/generations.ts): one row per academy player who joined
// and per player who retired in the summer before `season_no`.
export const gameGeneration = createTable(
	"game_generation",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		// The season that started.
		seasonNo: integer("season_no").notNull(),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		// The club he joined, or the one he left.
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		kind: text().$type<"joined" | "retired">().notNull(),
		// Full years on <season year>-07-01.
		age: smallint().notNull(),
		overall: doublePrecision().notNull(),
		// Joined only.
		potential: doublePrecision(),
		// Joined only: the 18 attributes and class he started with, in integer tenths.
		startValues:
			jsonb("start_values").$type<Record<AttributeId | "class", number>>(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.playerId, t.kind] }),
		index("game_generation_game_season_club_idx").on(
			t.gameId,
			t.seasonNo,
			t.clubId,
		),
		index("game_generation_player_idx").on(t.playerId),
		check("game_generation_kind_ck", sql`${t.kind} in ('joined', 'retired')`),
		check(
			"game_generation_start_ck",
			sql`(${t.kind} = 'joined') = (${t.startValues} is not null)`,
		),
	],
);

// Ledger of appearances: one row per player who was on the pitch in a match of the game.
export const gamePlayerMatch = createTable(
	"game_player_match",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		seasonNo: integer("season_no").notNull(),
		fixtureId: integer("fixture_id")
			.notNull()
			.references(() => fixture.id),
		playerId: integer("player_id")
			.notNull()
			.references(() => player.id),
		// The club he played for.
		clubId: integer("club_id")
			.notNull()
			.references(() => club.id),
		// World step the match was played in.
		step: integer().notNull(),
		// 1..90, up to 120 with extra time.
		minutes: integer().notNull(),
		yellow: boolean().notNull(),
		// Null = no red card.
		red: text().$type<Exclude<RedCard, "none">>(),
		// Injury picked up in the match, in matches to miss; 0 = none.
		injured: integer().notNull(),
		// Match statistics of the event engine (PlayerMatchStats without the cards, which are the
		// columns above); null in appearances written before they were stored.
		goals: smallint(),
		assists: smallint(),
		shots: smallint(),
		shotsOn: smallint("shots_on"),
		keyPasses: smallint("key_passes"),
		passes: smallint(),
		passesOk: smallint("passes_ok"),
		tackles: smallint(),
		interceptions: smallint(),
		blocks: smallint(),
		duels: smallint(),
		duelsWon: smallint("duels_won"),
		dribbles: smallint(),
		dribblesOk: smallint("dribbles_ok"),
		fouls: smallint(),
		fouled: smallint(),
		saves: smallint(),
		// Goals let in while in goal; 0 for outfield players.
		conceded: smallint(),
		// Mistakes that led to a goal.
		errors: smallint(),
		penaltiesMissed: smallint("penalties_missed"),
		// Match rating in tenths (30-100 = 3.0-10.0); null below 10 minutes of the regular 90 and
		// in appearances written before ratings were stored.
		rating: smallint(),
	},
	(t) => [
		primaryKey({
			columns: [t.gameId, t.seasonNo, t.fixtureId, t.playerId],
		}),
		// Appearances of a club in a season; the history of a player.
		index("game_player_match_game_season_club_idx").on(
			t.gameId,
			t.seasonNo,
			t.clubId,
		),
		index("game_player_match_game_player_idx").on(t.gameId, t.playerId),
		index("game_player_match_player_idx").on(t.playerId),
	],
);

// The user's match of the current round, replayed from (setup, seed, changes) up to `minute`.
// One row per game: `start` overwrites a finished row, `finish` flips status to finished.
export const gameLiveMatch = createTable(
	"game_live_match",
	{
		gameId: integer("game_id")
			.primaryKey()
			.references(() => game.id, { onDelete: "cascade" }),
		fixtureId: integer("fixture_id")
			.notNull()
			.references(() => fixture.id),
		seasonNo: integer("season_no").notNull(),
		round: integer().notNull(),
		seed: integer().notNull(),
		setup: jsonb().$type<LiveSetup>().notNull(),
		background: jsonb().$type<StoredBackground>().notNull(),
		// The matches of `background.otherCountries`; null = not played yet, or no other country.
		otherBackground: jsonb("other_background").$type<StoredOtherBackground>(),
		changes: jsonb().$type<LiveChange[]>().notNull(),
		minute: integer().notNull(),
		// live | finished
		status: text().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
			.notNull()
			.defaultNow(),
	},
	(t) => [index("game_live_match_fixture_idx").on(t.fixtureId)],
);

// In-app data import (S-09). Single row (id = 1): the player's own API-Football key (plain text,
// goes into pg_dump) and the last known daily limit.
export const dataSource = createTable(
	"data_source",
	{
		id: smallint().primaryKey().default(1),
		apiKey: text("api_key"),
		limitDay: integer("limit_day"),
		usedToday: integer("used_today"),
		checkedAt: timestamp("checked_at", { withTimezone: true }),
	},
	(t) => [check("data_source_single_ck", sql`${t.id} = 1`)],
);

// One import job per (league, season), run by a detached process (scripts/data-import.ts).
// `error` is a code, `detail` is redacted text (<= 300 chars), never the key.
export const dataImport = createTable(
	"data_import",
	{
		leagueApiId: integer("league_api_id").notNull(),
		season: integer().notNull(),
		// queued | running | waiting | done | failed
		status: text().notNull(),
		// fetch | link | load | coaches | calibrate
		stage: text(),
		filesDone: integer("files_done").notNull().default(0),
		filesTotal: integer("files_total"),
		ready: boolean(),
		error: text(),
		detail: text(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.leagueApiId, t.season] }),
		check(
			"data_import_status_ck",
			sql`${t.status} in ('queued', 'running', 'waiting', 'done', 'failed')`,
		),
		check(
			"data_import_stage_ck",
			sql`${t.stage} is null or ${t.stage} in ('fetch', 'link', 'load', 'coaches', 'calibrate')`,
		),
	],
);
