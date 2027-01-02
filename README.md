# Dugout

![Dugout: one team bench running from a rainy lower-league ground to a European cup night](docs/screenshots/banner.webp)

A single-player, offline football manager game that runs on your own machine. You start a coaching career in the English or the Spanish football pyramid, can move to the other country when a job offer comes (the top leagues of five more countries play in the background), pick the lineup and tactics, play every matchday minute by minute with live commentary and substitutions, and carry your club from one season into the next.

The game is available in English and Polish, in a light or dark theme (switches in the top-right corner, next to the sound switch).

## Screenshots

![A live League Two match at the 72nd minute: events, the table of player statistics and ratings, an injury, substitutions and the other matches of the round](docs/screenshots/match.png)

|                                                                                                                                                 |                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| ![Round screen of a coach in Spain: open transfer window, board objective, country picker and the La Liga table](docs/screenshots/round.png)    | ![Squad screen: training focus and a paid team session with its result](docs/screenshots/squad.png)                         |
| Round: board objective, next match, tables of every league in England and Spain                                                                 | Squad: training focus, paid training, formation and lineup                                                                  |
| ![Job offer from a La Liga club for a coach in League Two, next to the La Liga table](docs/screenshots/offers.png)                              | ![Copa del Rey screen of a Spanish club: your match lost on penalties and every tie of the round](docs/screenshots/cup.png) |
| Job offers after a coach window, from England or Spain                                                                                          | Cups: your matches and all rounds                                                                                           |
| ![Manager ranking across all leagues, with the player's coach highlighted](docs/screenshots/ranking.png)                                        | ![Coach dashboard: ranking points, best place, coach effect and board objective](docs/screenshots/coach.png)                |
| Manager ranking of the coaches of both countries                                                                                                | Coach dashboard: points, ranking, objective and records                                                                     |
| ![Player dashboard: age, position, overall, potential stars, fitness, form and attributes](docs/screenshots/player.png)                         | ![Club dashboard: coach, strength, table position and the league table](docs/screenshots/club.png)                          |
| Player dashboard: status, potential, attributes                                                                                                 | Club dashboard: strength, league table, squad, fixtures                                                                     |
| ![Cup draw window: seeded and unseeded pots and the pairs drawn so far](docs/screenshots/draw.png)                                              | ![Cup records: the biggest upsets of the career](docs/screenshots/records.png)                                              |
| Cup draw: pots and pairs, one ball per click                                                                                                    | Cup records: biggest upsets and furthest runs                                                                               |
| ![Transfers screen: the open summer window with players of English and Spanish clubs for sale and their prices](docs/screenshots/transfers.png) | ![Start swap: the leaving player next to five candidates, the best values highlighted](docs/screenshots/swap.png)           |
| Transfers: your open window, prices in coach points                                                                                             | Start swap: candidates compared with the leaving player                                                                     |

## Features

### Career

- Career start: a random club of a random or a chosen country (England or Spain) from its fourth tier, or any club of tiers 1-4 of either country. The random draw never gives a reserve team; a reserve team, which you can pick yourself, never plays the Copa del Rey. England has four leagues (Premier League, Championship, League One, League Two) plus two generated pool groups below them.
- Spain, in the background while your career is in England (and England while it is in Spain): La Liga, Segunda División, Primera Federación (2 groups), Segunda Federación (5 groups) and five generated pool groups play every round with the same match engine; the coach market and the transfer market are shared with England. Pick the country above the league tabs to see their tables, results, clubs, coaches and players. The season ends by the real Spanish rules: two-legged play-offs, promotion and relegation on every tier, and reserve teams kept below their first team. Careers created before Spain was added go on without it.
- Europe in the background: Serie A, Bundesliga, Ligue 1, Eredivisie and Primeira Liga play every round of a new career, with tables, results, clubs, coaches and players to look at; the strength of the leagues is on one scale. Their players age, retire and are followed by academy players, but these leagues have no cups and no relegation, and no transfers, job offers or places in the manager ranking: those stay with England and Spain. Another 100 real clubs from 40 countries already have their squads in the world, without a league, for the European cups to come. Careers created before go on without them.
- Your coach: name, nationality and birth date on the new-career form; leave the name empty and one is drawn to fit the nationality, and the nationality and age are drawn when you open the form.
- Start swap: after a random start the board brings in one player from the lower half of a league one level above in the same country (of each of its groups), with 5 candidates after a random country and 4 after a chosen one; you compare every attribute of the candidates with the player who would leave (the best values stand out), look at your squad on the same screen, and pick one or pass.
- Manager ranking of the coaches of England and Spain: coach points weighted by the level of the league, with bonuses for every cup and for top-5 scorers of your squad.
- Board objective for every season, with a review at the end.
- Promotions and relegations between all English tiers, including the pool, with play-offs in the Championship, League One and League Two; the next seasons follow.
- League Cup: 92 clubs of tiers 1-4, seven single-match rounds between league matchdays.
- FA Cup: the 92 clubs of tiers 1-4 and 32 of the pool clubs, nine single-match rounds (qualifying round, rounds 1-5, quarter-final, semi-final, final) between league matchdays, extra time and penalties in every round, neutral semi-final and final, so a small club can knock out a big one.
- Copa del Rey: 126 Spanish clubs, all first teams of the top two tiers and the best of the third and fourth (no reserve teams), with last season's top four of La Liga entering in the round of 32. In the rounds before the semi-final the club from the lower league plays at home; the semi-final has two legs, the final is on neutral ground. You play it with a Spanish club and can follow it from England.
- Super cups: the Community Shield before the first matchday and the Supercopa de España (four clubs) in the middle of the season, in the first season with the real pairs of 2024/25.
- Cup screen: one tab per cup of your country; the cups of the other countries are under "Other", with a country picker.
- Cup draw: every round is drawn a league matchday ahead (the second leg of a semi-final and the super cups need no draw); open the draw window, watch the clubs leave the pots ball by ball or draw to the end.
- Cup records: the biggest upsets and the furthest run of every league tier, also on the coach dashboard.
- Coach market: in a summer and a winter window coaches of tiers 1-4 are sacked and hired, you included. You can get up to 3 job offers from clubs with a vacancy, in England or Spain; play waits until you accept one or decline them all. At a Spanish club you play its league, the Copa del Rey and its season end (the English cups go on without you), and you can come back with a later offer. If you are sacked, the world plays on while you are unemployed (next round, or skip to the window) and the next window brings 1-3 offers that fit your ranking, at least one of them from the country of your last club.
- Transfers: in the same two windows AI clubs buy and sell players for coach points. The price follows the player's overall, his age, the potential of a youngster and the level of the league. There is one market for England and Spain, so players move across the border; the transfers screen shows the country of a club. It lists every window by league, and the club and player dashboards show the moves.
- Your own transfers: after the AI clubs have traded, the window stays open for you until your next match, from the winter of season 1. Buy from the list of players for sale and sell to one of the clubs that want your player, English or Spanish (the Buy list filters by country), at the same prices and limits as the AI coaches; like them you keep a reserve of three match stakes after a purchase. A player with more than three seasons at your club may ask to leave: pay 15-40% of his market value to keep him, or sell him, before the next match can start.
- Generations: every summer old players retire (from 33, at the latest at 40) and each club gets 1-3 academy players aged 16-18, your club too. Players up to 23 show their potential as 1-5 stars; the higher it is, the faster they grow. The club dashboard lists the academy players and retirements of the season.
- Inbox with messages about cup draws, coach windows, transfers, academy players and retirements, the season end and other events.
- Player development once per season (age, potential, ratings, the club coach) and a training focus you choose.
- Paid training: spend coach points on a team session of an area (a small chance for every player, with an injury risk) or on one player (a bigger chance, no injury), at most once per league matchday and 15 times per season, and see the result at once; attributes improved this season are green on the squad screen. The points you pay lower your ranking; AI coaches pay the same prices.
- Season summary, history of all seasons and an all-time table for every league.

### Matches

- Match engine that plays every match minute by minute (passes, duels, shots), with player ratings from 6.0 to 10, a table of player statistics, live commentary, substitutions, tactics and penalty shootouts.
- Fresh legs: a player who comes on during a match gets a random boost of 5-15% that fades away over 5-15 minutes, for both teams; the match screen shows it next to the player.
- Lineup on a pitch, the last used formation as the default, team strength for each formation, hints for fitness, cards and substitutions.
- Match sounds (whistles, goals, cards, crowd), on or off with the 🔊/🔇 switch.

### Tables and dashboards

- League tables with form, home/away, over/under, half-time/full-time, scorers and average ratings; click a column to sort, long lists are paged to fit the screen, and a hint explains every column whose name is not plain.
- Club name pronunciation: 🔈 buttons next to the club names (English and, where the system has a voice, the club's own language, e.g. ES for Spanish); the Welsh clubs' Welsh names are bundled recordings (CY) that work without a system voice; hide the buttons with the small speaker icon above the table.
- Dashboards for every coach, club and player; the club dashboard has the league table and the full squad with sortable parameters.

### Data

- English and Polish.
- Optional real squads: the Data screen downloads them with your own API-Football key.

## Play with Docker

You need only Docker with Compose (on Windows and macOS: Docker Desktop) and one file, [compose.yaml](https://raw.githubusercontent.com/BruceSpruce/dugout/main/compose.yaml). Save it in a folder of its own and run there:

```bash
docker compose up                 # downloads the game on the first run, then http://localhost:3000
```

The first run needs the internet; then the game loads its open data once and works offline. The database lives in a Docker volume, so careers survive a restart. The port is open on your machine only, because the game has no login.

```bash
docker compose stop               # stop (or Ctrl+C); `docker compose up` continues
docker compose down -v            # remove the game with ALL careers
```

When port 3000 is taken, put the line `DUGOUT_PORT=3001` into a file named `.env` in the same folder and open that port instead.

To upgrade, back up the database, replace `compose.yaml` with the new one (in a clone: `git pull`) and start the game again; the start applies the migrations and keeps your careers (see [Upgrading](#upgrading) for what each version changes):

```bash
docker compose up -d db
docker compose exec db pg_dump -U postgres -f /tmp/backup.sql dugout
docker compose cp db:/tmp/backup.sql dugout-backup.sql
docker compose up                 # with the new compose.yaml
```

Real squads work here too: open the Data screen and see [Real squads](#real-squads-optional).

### Build the image yourself

In a clone of the repository `docker compose up --build` builds the image from the source code instead of downloading it; it takes a few minutes. Compose also builds it when the published image cannot be downloaded.

### The build stops with a certificate error

`UNABLE_TO_GET_ISSUER_CERT_LOCALLY` or `unable to get local issuer certificate` during the build means that an antivirus or a company proxy inspects HTTPS on your computer. The published image needs no build, so use it if you can. To build anyway, give the build the certificates Windows trusts: in the folder of the repository run in PowerShell

```powershell
$pem = Get-ChildItem Cert:\LocalMachine\Root, Cert:\CurrentUser\Root | ForEach-Object {
  "-----BEGIN CERTIFICATE-----`n" + [Convert]::ToBase64String($_.RawData, 'InsertLineBreaks') + "`n-----END CERTIFICATE-----"
}
[IO.File]::WriteAllText("$PWD\docker\certs\ca.pem", ($pem -join "`n"))
docker compose up --build
```

On another system save the certificate of the antivirus or the proxy as a `.pem` file in `docker/certs/`. The game inside such an image trusts it too, which the download on the Data screen needs behind the same proxy.

The rest of this file is about running the game from source, for development.

## Requirements

- Node.js 20.6+ and npm
- Docker (the local PostgreSQL 18 database runs in a container)
- Linux or macOS; on Windows use WSL (`start-database.sh` is a Bash script)
- Optional: an [API-Football](https://www.api-football.com/) key for real squads (the free plan is enough). Without it the game runs on generated squads.

## Setup (no API key)

```bash
cp .env.example .env              # DATABASE_URL works with the script below; API_FOOTBALL_KEY stays empty
./start-database.sh               # starts the dugout-postgres container (answer y to generate a password)
npm install
npm run db:migrate
npm run open:load                 # clubs and fixtures from openfootball
npm run squads:generate           # coaches and generated squads
npm run pool:generate             # Spanish tiers 3-4, the non-league pools and the European pool (after open:load)
npm run preview                   # builds the game, then http://localhost:3000
```

Next time `npm start` is enough; run `npm run preview` again after an upgrade. `npm run dev` is for working on the code: every request is much slower there, so the match stutters.

If you already have a database, back it up (`pg_dump`) before `db:migrate`.

### Upgrading

```bash
git pull
npm install
npm run db:migrate
npm run open:load                 # these three are idempotent; they add the leagues and clubs that are missing
npm run squads:generate
npm run pool:generate
npm run preview                   # builds the new version and starts it
```

A new career needs every league of the seven countries and the European pool, so an older database needs the migration and the three loading commands before you start one; until then the new-career form names what is missing. Running careers do not change. The Docker setup does all of it itself.

After 0.7.1 (not released yet): `db:migrate` changes one check, no data. Careers keep working, without the five background leagues and the European pool; for a new career run the three loading commands above.

From 0.7.0 to 0.7.1: no migration; the game itself does not change.

From 0.6.0 to 0.7.0: `db:migrate` adds one column. Careers keep working. Those with Spain get the Copa del Rey this season if they have not reached the second round of the League Cup yet, and the Supercopa if they have not reached its fourth round, otherwise from the next season; the Community Shield comes with the next season in every career.

From 0.5.0 to 0.6.0: finish a match in progress before you upgrade, because the match engine has changed. `db:migrate` replaces one index and adds one column. Careers keep working, without Spain; for a new career load the Spanish leagues with the three loading commands above.

From 0.4.0 to 0.5.0: `db:migrate` adds tables for transfers, generations and requests to leave. Careers keep working: transfers start in the next window, academy players come in the next summer.

From 0.3.1 to 0.4.0: `db:migrate` replaces one index. The season now has FA Cup rounds (66 positions instead of 57), so careers created before this version do not continue; start a new career.

From 0.3.0 to 0.3.1: no migration; careers keep working and get the new paid training prices and the season limit at once.

From 0.2.0 to 0.3.0: careers keep working; `db:migrate` adds two tables (job offers and paid training).

From 0.1.0 to 0.2.0: careers saved with 0.1.0 beyond matchday 2 are not compatible (the season now has League Cup rounds); start a new career. See the [CHANGELOG](CHANGELOG.md).

A league is playable only when its clubs have squads. Real squads are optional and come separately.

### Real squads (optional)

The "Data" screen (`/dane`, linked from the home page) downloads the real 2024/25 squads of the Premier League, Championship, League One and League Two. Save your own API-Football key there, then click Download next to a league. A background process downloads the files, links the clubs, loads the squads and calibrates the match engine; you can close the app meanwhile. When the daily limit runs out or the process is interrupted, click Resume (for the limit: the next day).

From the terminal, `npm run import:season -- --league 39 --season 2024` does the same for one league (it needs `API_FOOTBALL_KEY` in `.env`). It stops with exit code 2 when the daily quota runs out; run it again the next day. Run it before `open:load`, so `open:load` links those clubs.

Downloaded squads concern new careers only, and only after the league passes calibration; otherwise new careers keep the generated squads. A download never changes the squads of a running career.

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
| `npm run preview`                                         | Production build, then its server: the way to play                 |
| `npm run dev`                                             | Development server (slower, for working on the code)               |
| `npm run build` / `npm start`                             | Production build and server                                        |
| `npm run open:load`                                       | Load clubs and fixtures of 11 leagues from openfootball            |
| `npm run pool:generate`                                   | Generate Spanish tiers 3-4 and all pools (run after `open:load`)   |
| `npm run squads:generate`                                 | Generate coaches and synthetic squads (clubs without a real squad) |
| `npm run import:season -- --league <id> --season <year>`  | Download, load and check one league season                         |
| `npm run import:fetch` / `import:load` / `import:report`  | The same import, stage by stage                                    |
| `npm run data:import -- --league <id>`                    | Run again a download started on the Data screen (39, 40, 41 or 42) |
| `npm run daily:fetch` / `daily:install`                   | Daily league download by hand / as a systemd user timer            |
| `npm run calibration:report -- --league 39 --season 2024` | Simulated seasons compared with real league statistics             |
| `npm run attributes:report -- --league 39 --season 2024`  | Player attributes and club strength                                |
| `npm run development:report`                              | Multi-season world run with and without player development         |
| `npm run market:report`                                   | Seasons of England and Spain with the coach windows (sackings)     |
| `npm run training:report`                                 | Multi-season world run with and without paid training (balance)    |
| `npm run transfers:report [-- --trader]`                  | Seasons with and without paid training and transfers (balance)     |
| `npm run generations:report [-- --background]`            | 20 seasons with and without retirements and academies (balance)    |
| `npm run live:calibration -- --league 39 --season 2024`   | Live matches with AI on both sides compared with real statistics   |
| `npm run career:smoke [-- --sack-human]` (or `--abroad`)  | Create a career, play it through and check consistency             |
| `npm run db:generate` then `npm run db:migrate`           | Schema changes (SQL migrations in `drizzle/`)                      |

## Tests and checks

```bash
npm test             # Vitest, no network or database needed
npm run typecheck
npm run check        # Biome lint and format
npm run build
```

## Known limitations

- Nationality flags are emoji; on Windows they show as letters ([#28](https://github.com/BruceSpruce/dugout/issues/28)).
- There are no club crests; the player dashboard shows badges with initials ([#27](https://github.com/BruceSpruce/dugout/issues/27)).
- Single-player and offline: no multiplayer, no synchronisation.
- A career starts in England or Spain; you can move to the other country only by a job offer. The first season is 2024/25.
- A career saved before a cup was added gets it when that cup's first round is still ahead, otherwise from its next season.

See the [open issues](https://github.com/BruceSpruce/dugout/issues) for more.

## Stack

Next.js 15 (App Router), tRPC 11, Drizzle ORM, PostgreSQL 18, Tailwind CSS 4, next-intl, Biome and Vitest. The match and season engine in `src/engine/` is plain TypeScript with no framework imports, so it also runs from the command line for batch calibration.

## Data

Clubs and fixtures of 11 leagues for 2024/25 come from [openfootball](https://github.com/openfootball/football.json) (CC0, public domain) and are included in `data/openfootball`. The club names of the Spanish third and fourth tier come from [Wikidata](https://www.wikidata.org/) and [openfootball/clubs](https://github.com/openfootball/clubs) (both CC0); their fixtures and strength are generated and do not follow the real season. The club names of the European pool come from openfootball/clubs too, their strength is an estimate and their squads are invented. Player data and squads come from API-Football and are **not** included in this repository. Everyone downloads them with their own key (on the Data screen or with the import commands) into the local `.data/` folder and database, under [API-Football's terms of use](https://www.api-football.com/terms), and is responsible for how they use the data. The test fixtures in `src/import/api-football/__fixtures__/` are invented and only mimic the shape of API responses.

This is a fan project, not affiliated with any league, club or data provider.

## Roadmap

What comes next is in [ROADMAP.md](ROADMAP.md) and in the [open issues](https://github.com/BruceSpruce/dugout/issues).

## Contributing

Bug reports and ideas are welcome as issues. To work on code, read [CONTRIBUTING.md](CONTRIBUTING.md) first: pick an issue labelled `help wanted` and wait until the maintainer confirms it for you.

## License

[MIT](LICENSE)

The sounds in `public/sounds/` have their own licences, see `public/sounds/SOURCES.md`.
