# Repository Guidelines

Dugout is a single-user, offline Premier League football manager game. Stack: T3 (Next.js 15 App Router, tRPC 11, Drizzle ORM, PostgreSQL 18, Tailwind 4, Biome), TypeScript strict, npm.

## Hard Rules

- Keep the match/season simulation engine framework-free: no imports from `next`, `react`, `~/trpc` or `~/server/db`. It must run from the command line for batch calibration (FR-013 in @context/foundation/prd.md; rationale in @context/foundation/tech-stack.md).
- Never edit `context/archive/`. Foundation docs in `context/foundation/` are edited in place (@context/foundation/README.md); change-scoped docs go to `context/changes/<change-id>/`.
- Never commit `.env`. Add new env vars to the schema in @src/env.js and to @.env.example in the same change.
- Before declaring work done, all four must pass: `npm test`, `npm run typecheck`, `npm run check`, `npm run build`. The owner reviews schema, migrations and calibration output more easily than React code, so keep those diffs explicit.

## Project Structure

- `src/app/` — Next.js routes; put route-local client components in `_components/`.
- `src/engine/` — pure match/season engine (attributes, club strength, report); framework-free, see Hard Rules.
- `src/server/api/` — tRPC: routers in `routers/`, registered in @src/server/api/root.ts.
- `src/server/db/` — Drizzle schema (@src/server/db/schema.ts) and client.
- `src/trpc/` — client/server tRPC helpers.
- `src/import/` — API-Football (`api-football/`) and openfootball (`openfootball/`) import stages.
- `data/openfootball/` — verbatim CC0 copies of openfootball JSON; do not edit (refresh per `data/openfootball/README.md`).
- `drizzle/` — committed SQL migrations; `scripts/` — thin CLI entry points.
- `context/` — PRD, tech stack, change plans and logs. Local only: it is in `.gitignore` and not part of the public repo, so `@context/...` references resolve only in the maintainer's copy.

## Commands

- `./start-database.sh` — start the `dugout-postgres` container (Docker, `postgres:18`).
- `npm run attributes:report -- --league 39 --season 2024 [--source generated|api] [--club <name>]` — player attributes and club strength vs. the final table (needs a loaded season).
- `npm run calibration:report -- --league 39 --season 2024 [--source generated|api [--fit] [--mark-ready]] [--seasons 100] [--seed 1] [--club <name|apiId>]` — simulated seasons vs. real league stats and PRD ranges, lineup test (needs a loaded season). `--promotion [--source generated|api] [--seasons 200]` instead measures how often promoted clubs go straight back down at each tier boundary (tuning of `TIER_STRENGTH_OFFSET`, read-only). `--fit` first fits and saves the version's `strengthBeta`/`logBaseGoals` to the real season (writes to the DB). `--mark-ready` sets `ready_at` of the api version only on PASS with every club ≥ 11 players. `--coach-effect` (read-only, not with `--fit`/`--mark-ready`) runs every simulation with the coach effect, each coach at the career-start points of his club's place in the real table (`seedPoints` → `coachRatingOffset`).
- Squad versions: a league season has a `generated` version (openfootball + `squads:generate`) and/or an `api` version (real squads). New games get the api version only when `ready_at` is set; reports without `--source` read the ready api version, else generated, else the only version. After `npm run api:link-clubs [-- --league <id>]` and `npm run import:load -- --league <id> --season 2024`, run `FIT=1 SOURCE=api bash scripts/calibrate-all.sh` (also after any re-import that changes squads: re-imports keep the fitted `strength_beta`/`log_base_goals`, so without `FIT=1` the gate judges a model fitted to the old squads); `FIT=1` adds `--fit` for every league (both modes); `MARK_READY=0 SOURCE=api` measures without touching `ready_at`.
- `npm run open:load [-- --league <code>]` — clubs and fixtures of 10 leagues from `data/openfootball/` (no API key; run after `import:season` for a league with real squads and before `pool:generate`; idempotent).
- Career world: PL (39), Championship (40), League One (41), League Two (42) and two generated non-league pool groups (900001, 900002; `src/import/world/england.ts`). 41/42 (en.3/en.4, 24 clubs, 46 rounds) come from openfootball like en.1/en.2: `open:load`, then `squads:generate` (generated squads and coaches), no API key needed; `import:load --league 41|42` plus `SOURCE=api` is only the optional real-squad route. The fitted `strengthBeta`/`logBaseGoals` of the `generated` versions of 39–42 live in code (`src/import/openfootball/generated-params.ts`, written by `open:load` where the database has null, fitted values win); refit them after any change to the squad generator with `FIT=1 SOURCE=generated MARK_READY=0 bash scripts/calibrate-all.sh` plus, for 39 (the script fits it with `--source api`), `npm run calibration:report -- --league 39 --season 2024 --source generated --fit --seasons 100 --seed 1`, and update that file. `open:load` only fills nulls, so a database that already holds the old constants keeps them: reset first with `update dugout_competition_season set strength_beta = null, log_base_goals = null where squad_source = 'generated' and league_api_id in (39, 40, 41, 42) and game_id is null`. For generated squads the League Two (42) rho is informational (owner decision 2026-12-01). `dugout_game.current_round` is the position in the season, not a league round: world steps 1–46 are league steps, 47–49 promotion play-offs, 50 season finished (`src/engine/world-calendar.ts`).
- `dugout_competition_season.game_id` set = a competition of one game (deleted with it): every query that picks competitions by league and season or scans all fixtures must filter `game_id is null`; league reads of `dugout_game_competition` filter `stage = 'league'`. Squads of a career come from its season-1 competitions; their attributes are stored once at career creation in `dugout_game_player_attributes` (18 attributes + hidden class, 1–99.9) and the game reads them from there, while calibration and reports compute them fresh (`computeTierAttributes`); `career:smoke` checks stored = recomputed.
- `npm run data:import -- --league <id>` — import process of the `/dane` screen (39–42, season 2024): fetch → link clubs → load → coaches → calibration `--fit --mark-ready`. The app starts it detached; from the terminal it runs an existing job row of `dugout_data_import` (exit 1 without one) and writes to the DB. The API key comes from `dugout_data_source` (plain text, so also in `pg_dump`), not from `.env`; it must never reach a log, error, job row, process argument or environment. `WORKER_LOCK` (one import at a time, free lock = no live process) and `API_LOCK` (shared with `daily:fetch`; the import holds it only while fetching, the timer for its whole run) are session advisory locks per database: the timer waits for `API_LOCK` up to 25 min and exits 75, the import goes to `waiting`/`quotaBusy`. An api version that is ready or used by a career is never touched.
- `npm run pool:generate` — the two pool groups (24 clubs each, squads, coaches, 46-round fixtures); deterministic and idempotent.
- Match engine: `src/engine/match-events.ts` plays every match minute by minute (passes, duels, shots); score, player statistics (`game_player_match` columns, assists and penalties in `game_goal`) and ratings (`match-rating.ts`: from 6.0, step 0.1, null below 10 of the regular 90 minutes) come from those events, for the user's match, background matches and calibration alike. λ from `MatchModel` sets the chance intensity, so fitted `strengthBeta`/`logBaseGoals` keep their meaning; the analytic grid (`outcomeProbabilities`, `drawRho`) is only the coach-points expectation and is tested against the engine. `SeasonOptions.engine: "analytic"` is the fast path for report/fit logic tests only. Any change of the engine changes a match in progress (it is replayed from setup, seed and changes) and needs the full refit (`FIT=1 SOURCE=api MARK_READY=0 bash scripts/calibrate-all.sh`, about 30 min, plus the generated refit above).
- `npm run live:calibration -- --league 39 --season 2024 [--matches 3800] [--seed 1]` — live matches with AI on both sides: goals (real league ± 0.6), home wins and draws (PRD), and for league 39 player statistics (PL 2024 ± 25%) and ratings (mean 6.7–7.0, sd 0.40–0.60, < 6.0 below 5%); read-only.
- `npm run career:smoke -- [--steps 46] [--season2-steps 3] [--club <id>] [--keep]` — creates a career, plays steps with AI lineups through the same server code as the router (`--steps 49` includes the play-offs, then starts season 2 and plays `--season2-steps` of it), prints ms and queries per step and consistency checks; deletes the career unless `--keep` (writes to the DB).
- `npm run dev` — dev server (Turbopack).
- `npm run db:generate` then `npm run db:migrate` — the only way to change the schema; SQL migrations in `drizzle/` are committed. Do not use `db:push`.
- `npx tsx scripts/<name>.ts` — run CLI scripts that import from `src/` (`tsx` resolves the `~/` alias; plain `node` does not).
- `npm run check:write` — Biome format + lint fixes.
- `npm run typecheck` — `tsc --noEmit`.

## Coding Style

- Biome (@biome.jsonc) enforces formatting (tabs), import sorting and Tailwind class order; `context/`, generated `drizzle/` and `data/openfootball/` (verbatim copies) are excluded from Biome.
- Import from `src` via the `~/` alias (@tsconfig.json). `noUncheckedIndexedAccess` is on — handle `undefined` from index access.
- Every table is created through `createTable`, so names carry the `dugout_` prefix; `drizzle.config.ts` filters on it.

## Testing

Vitest (@vitest.config.ts), Node environment. Tests sit next to the code as `src/**/*.test.ts`. Run all with `npm test`, one file with `npx vitest run <path>`. Tests must not need the network, an API key or a running database — inject `fetch`, use committed JSON fixtures.

## Commits

Conventional Commits, as in `git log`: `chore:`, `chore(deps):`, `feat:`, `fix:`. Branch: `main`. Remote: `origin` (public GitHub repo). Push `main` after every finished change whose four gates pass: plain `git push origin main`, never `--force` or `--mirror`, and only after checking that no key, `.env`, `.data/` or `context/` content is in the outgoing commits. Known problems and deferred findings are tracked as GitHub issues (`gh issue`); a commit that fixes one says `Fixes #N`. Issues are public: no keys, local paths or quotes from `context/`.
