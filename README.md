# Dugout

A single-player football manager game that runs on your own machine. You take over a club from a real league season, pick the lineup and tactics, play every matchday minute by minute with live commentary and substitutions, and carry your squad from one season into the next.

The game is available in English and Polish (switch in the top-right corner).

## Features

- New game: pick any club from a loaded league season.
- Round screen: next fixture, league table, results of the previous round.
- Lineup and tactics: formation, style, AI-suggested lineup, injuries and suspensions.
- Live matchday: minute-by-minute commentary, substitutions and tactic changes, other matches of the round simulated alongside.
- Leave at any moment and resume later; an abandoned match is finished by the AI.
- Season summary, history of all seasons and an all-time table; the next season starts after the last round.
- Match engine calibrated against real league statistics (goals per match, home wins, draws), with a batch calibration report.

## Requirements

- Node.js 20.6+ and npm
- Docker (for the local PostgreSQL 18 database)
- Optional: an [API-Football](https://www.api-football.com/) key for real squads (the free plan is enough; it allows 100 requests per day). Without it the game runs on generated squads.

## Setup

```bash
cp .env.example .env              # API_FOOTBALL_KEY is optional; DATABASE_URL works with the script below
./start-database.sh               # starts the dugout-postgres container (answer y to generate a password)
npm install
npm run db:migrate
npm run import:season -- --league 39 --season 2024   # optional: real squads for one league (needs your API key);
                                                     # repeat daily until it exits with code 0, then continue
npm run open:load                 # clubs and fixtures of 10 leagues from openfootball, no API key needed
npm run squads:generate           # coaches for all clubs and generated squads for clubs without real ones
npm run pool:generate             # non-league pool clubs of the career world (after open:load)
npm run dev                       # http://localhost:3000
```

Start without an API key: `npm run db:migrate`, `npm run open:load`, `npm run squads:generate`, `npm run pool:generate`, `npm run dev`. `open:load` must run before `pool:generate`. The career world is four English tiers (Premier League, Championship, League One, League Two) from openfootball, with generated squads, plus the generated pool below them.

If you already have a database, back it up (`pg_dump`) before `db:migrate`.

A league is playable only when its clubs have squads. Run the optional `import:season` for a league with real squads (it needs your own API key and may take several days of free quota) **before** `open:load`. `open:load` then links those clubs to the openfootball names and adds the other leagues. A league first created by `open:load` gets generated squads from `squads:generate` (run it after `open:load`) and is playable with those; the four English leagues can get real squads later, in the app (below).

A full league season needs more requests than the free daily quota. `import:season` stops with exit code 2 when the budget runs out. Run it again the next day and it continues where it stopped.

### Real squads in the app (optional)

The "Data" screen (`/dane`, linked from the home page) downloads the real 2024/25 squads of the Premier League, Championship, League One and League Two. Save your own API-Football key there, then click Download next to a league. A background process downloads the files, links the clubs, loads the squads and calibrates the match engine; you can close the app meanwhile. When the daily limit runs out or the process is interrupted, click Resume (for the limit: the next day).

Downloaded squads concern new careers only, and only after the league passes calibration; otherwise new careers keep the generated squads (a league without generated squads plays the downloaded ones). Squads already used by a career are never changed.

The key is stored as plain text in the local database (`dugout_data_source`), so it is also in every `pg_dump` of it. The app does not use `API_FOOTBALL_KEY` from `.env`; the daily timer and the import commands still do. Without a click the app makes no network requests to API-Football.

### Daily download (optional, Linux)

`scripts/league-queue.json` lists leagues to download one after another with each day's quota. On Linux you can install a systemd user timer that runs the download every day just after the quota resets:

```bash
npm run daily:install                       # installs and starts the timer
journalctl --user -u dugout-daily-fetch     # logs
```

You can also run it by hand: `npm run daily:fetch`. It uses the key from `.env` and shares a database lock with the app, so they do not download at the same time: while the app downloads, it waits up to 25 minutes and then exits with code 75; while it runs, a download started in the app stops and can be resumed later.

## Commands

| Command                                                   | What it does                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| `npm run dev`                                             | Development server                                                 |
| `npm run build` / `npm start`                             | Production build and server                                        |
| `npm run open:load`                                       | Load clubs and fixtures of 10 leagues from openfootball            |
| `npm run pool:generate`                                   | Generate the non-league pool clubs (run after `open:load`)         |
| `npm run squads:generate`                                 | Generate coaches and synthetic squads (clubs without a real squad) |
| `npm run import:season -- --league <id> --season <year>`  | Download, load and check one league season                         |
| `npm run import:fetch` / `import:load` / `import:report`  | The same import, stage by stage                                    |
| `npm run data:import -- --league <id>`                    | Run again a download started on the Data screen (39, 40, 41 or 42) |
| `npm run calibration:report -- --league 39 --season 2024` | Simulated seasons compared with real league statistics             |
| `npm run attributes:report -- --league 39 --season 2024`  | Player attributes and club strength                                |
| `npm run db:generate` then `npm run db:migrate`           | Schema changes (SQL migrations in `drizzle/`)                      |

## Tests and checks

```bash
npm test             # Vitest, no network or database needed
npm run typecheck
npm run check        # Biome lint and format
npm run build
```

## Stack

Next.js 15 (App Router), tRPC 11, Drizzle ORM, PostgreSQL 18, Tailwind CSS 4, next-intl, Biome and Vitest. The match and season engine in `src/engine/` is plain TypeScript with no framework imports, so it also runs from the command line for batch calibration.

## Data

Clubs and fixtures of 10 leagues for 2024/25 come from [openfootball](https://github.com/openfootball/football.json) (CC0, public domain) and are included in `data/openfootball`. Player data and squads come from API-Football and are **not** included in this repository. Everyone downloads them with their own key (on the Data screen or with the import commands) into the local `.data/` folder and database, under [API-Football's terms of use](https://www.api-football.com/terms), and is responsible for how they use the data. The test fixtures in `src/import/api-football/__fixtures__/` are invented and only mimic the shape of API responses.

This is a fan project, not affiliated with any league, club or data provider.

## License

[MIT](LICENSE)
