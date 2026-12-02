CREATE TABLE "dugout_data_import" (
	"league_api_id" integer NOT NULL,
	"season" integer NOT NULL,
	"status" text NOT NULL,
	"stage" text,
	"files_done" integer DEFAULT 0 NOT NULL,
	"files_total" integer,
	"ready" boolean,
	"error" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dugout_data_import_league_api_id_season_pk" PRIMARY KEY("league_api_id","season"),
	CONSTRAINT "data_import_status_ck" CHECK ("dugout_data_import"."status" in ('queued', 'running', 'waiting', 'done', 'failed')),
	CONSTRAINT "data_import_stage_ck" CHECK ("dugout_data_import"."stage" is null or "dugout_data_import"."stage" in ('fetch', 'link', 'load', 'coaches', 'calibrate'))
);
--> statement-breakpoint
CREATE TABLE "dugout_data_source" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"api_key" text,
	"limit_day" integer,
	"used_today" integer,
	"checked_at" timestamp with time zone,
	CONSTRAINT "data_source_single_ck" CHECK ("dugout_data_source"."id" = 1)
);
