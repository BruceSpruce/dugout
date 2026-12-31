# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.7.1] - 2026-12-31

### Added

- A ready Docker image with every release, for Intel/AMD and ARM: `docker compose up` downloads it, and `compose.yaml` alone is enough, without the source code. `docker compose up --build` still builds it from a clone (#94).

### Fixed

- The Docker build works behind an antivirus or a company proxy that inspects HTTPS: put its certificate into `docker/certs/`; the README has the command for Windows (#118).

## [0.7.0] - 2026-12-30

### Added

- One transfer market for England and Spain: AI clubs buy and sell across the border, you can buy from and sell to the clubs of both countries, and a player who asks to leave may go abroad. The transfers screen names the country of a club and its Buy tab filters by country (#87).
- A career can start in Spain: draw a random club of a random country or of a chosen one, or pick any club of tiers 1-4 of England or Spain. The random draw takes a club of the fourth tier and never a reserve team. The pre-season swap offers 5 candidates after a random country and 4 after a chosen one; `db:migrate` adds one column (#87).
- Copa del Rey: 126 Spanish clubs, all first teams of La Liga and Segunda División and the best of the third and fourth tier; reserve teams and the non-league pool do not play. Last season's top four of La Liga enter in the round of 32. The club from the lower league is at home up to the quarter-final, the semi-final has two legs decided on aggregate, and the final is on neutral ground. Level ties go to extra time and penalties.
- At a Spanish club you play the Copa and get messages about its draws. Winning it brings the coach the biggest cup bonus: 7 match stakes of his league (FA Cup 4, League Cup 3). Its top five scorers count for the season-end bonus too.
- The cup screen has a Copa del Rey tab in every career with Spain. Cup records, coach achievements and the season summary include the Copa; a two-legged semi-final counts there as one tie with the goals of both matches.
- Community Shield: a season now starts with one match before the first matchday, the champion of England against the FA Cup winner (against the runner-up after a double). A level match goes straight to penalties (#64).
- Supercopa de España: the champion and the runner-up of La Liga and both finalists of the Copa del Rey, two semi-finals and a final on neutral ground in the middle of the season.
- In the first season of a career both have the real pairs of 2024/25: Manchester City - Manchester United, Real Madrid - Mallorca and Athletic - Barcelona. Winning the Shield brings the coach 1 match stake of his league, the Supercopa 2. Both have a tab on the cup screen and a coach achievement; nothing is drawn, so they send no draw messages.
- Every screen shows the game version in the bottom left corner (#103).
- The line-up, training, substitution, buying and selling lists show the nationality of each player (#105).
- The pre-season swap screen shows the nationality of the player leaving and of each candidate, in the attribute comparison too (#109).
- The home page opens with a picture of one bench from the lower leagues to a European cup night, and the first load of a browser tab shows it full screen for three seconds; a click or a key skips it (#99).
- Before the start of a match its screen lists every injured or suspended player of your saved line-up, with a button to the squad screen; you used to learn about the first one only after clicking Start match (#112).
- Players and coaches from Northern Ireland have a flag; emoji have none, so the tables showed the country name in its place (#114).
- Table columns that are not plain from their name explain themselves: a dotted underline marks them, and a hint shows under the mouse, on keyboard focus and after a tap, in every table (#115).
- The history screen has an all-time table for every league of the career, with a country and league picker; the single table added up the leagues your clubs played in, whatever their level (#116).

### Changed

- The price floor of a league level is now the same in both countries. Careers with Spain follow the new market from their next move, also in an open window; a career of England alone plays as before.
- `npm run transfers:report` and `npm run generations:report` play England and Spain (`--countries England` for England alone).
- The summer transfer window closes when you play the Community Shield stage, also when your club is not in it; it used to stay open until the first matchday.
- `npm run market:report` plays the Copa del Rey too, so a defeat there can cost a coach his job in the report as in the game.
- The cup screen shows the cups of your country as tabs; those of the other countries are under "Other", by country (#106).
- The crowd now roars for a goal that puts the away side ahead, as loud as for the home side; on neutral ground for a goal that takes the lead. A penalty your opponent misses is cheered, in the match and in a shootout (#108).
- A cup draw no longer gives away your opponent: watch the draw to the end or skip it first, and only then do the round screen, the cup screen, the club pages and the inbox show the pairs. It is remembered in the career; rounds already played are always shown (#107).

### Fixed

- The Polish name of the marking attribute is written in full, not as its column abbreviation (#104).
- On a phone the Buy and Sell tabs of the transfer screen no longer scroll the whole page sideways, only their tables (#110).
- In development, a refusal the screen already explains no longer opens the Next.js error overlay (#111).
- `npm run dev` no longer delays every request by a random 100-500 ms, which made the match and the screens stutter (#113).

### Upgrading

- Run `npm run db:migrate` before you start the new version: it adds one column. A career with an open pre-season swap keeps its 3 candidates. Running careers with Spain play the Copa this season if they have not reached the second round of the League Cup yet, otherwise from next season. Careers without Spain go on without it.
- Running careers play the Community Shield from their next season, and those with Spain the Supercopa this season if they have not reached the fourth round of the League Cup yet.

## [0.6.0] - 2026-12-27

### Added

- Play with only Docker installed (#93): `docker compose up` builds the game, sets up the database and starts it at http://localhost:3000. Careers live in a Docker volume; a start after an upgrade applies the migrations. See "Play with Docker" in the README.
- Spanish leagues in the background of a new career: La Liga, Segunda División, Primera Federación, Segunda Federación and a non-league pool, 262 clubs with their own transfer market. A country picker on the round screen and in the season summary shows their tables and results. Careers still start in England. Running careers go on without Spain; before a new career run `npm run open:load`, `npm run squads:generate` and `npm run pool:generate` (Docker does it itself).
- Play-offs, promotion and relegation in Spain by the rules of 2024/25: two-legged ties, also the final (level after extra time, the higher placed club goes through), a play-off against relegation in the fourth tier, reserve teams never on the tier of their first team, and regional groups drawn up every season.
- Jobs in Spain: English and Spanish clubs share one coach market. Coaches move between the countries, and your job offers can come from both; the offers and the coach windows name the country. Take a Spanish club, play its league and play-offs, and come back with a later offer. If you are unemployed, at least one offer comes from the country of your last club. A user at a Spanish club gets no messages about the English cup draws. Running careers with Spain get the shared market from their next window.
- Fresh legs (#57): a player who comes on during a match gets a random boost of 5-15% that fades away over 5-15 minutes. It works for both teams, in live and background matches, and the match screen shows the current boost next to the player.

### Changed

- Playing a round is faster (#18): the appearances of a round are written in one statement; a league round takes about 440 ms instead of 600 ms in `career:smoke`.
- Playing a round is faster again: the states of all players (fitness, form, cards, bans, injuries) are written in one statement too; a league round takes about 320 ms instead of 450 ms in `career:smoke`.
- The manager ranking reads the last match of every coach straight from an index (#13).
- `npm run market:report` plays England and Spain together and checks the number of sackings in each country.

### Upgrading

- Finish a match in progress before you upgrade: the match engine has changed, so an unfinished match would play out differently.
- Run `npm run db:migrate`: migration 0036 replaces one index and 0037 adds one column. Back up the database first (`pg_dump`).
- Careers from 0.5.0 keep working, in England only. For a new career load the Spanish leagues first: `npm run open:load`, `npm run squads:generate`, `npm run pool:generate` (Docker does it itself).

## [0.5.0] - 2026-12-25

### Added

- Transfers between AI clubs (#62, #68): in the summer and the winter window, right after the coach market, AI coaches buy and sell players for coach points. The price follows the player's overall above the level of the league, his age and the higher of the two leagues; the seller gets at most 95% of it. A club makes at most 3 purchases and 3 sales in summer and 1 of each in winter.
- Transfers of your club (#62, #68): after the AI clubs have traded and you have decided on your job offers, the window stays open for you until your next match, from the winter of season 1. Buy from the list of players for sale and sell to one of the interested clubs, at the prices and limits of the AI coaches and with their reserve: three match stakes stay on your balance after a purchase. The round screen shows the open window, and starting the match asks before it closes.
- Players who ask to leave: a player with more than three seasons at his club (counted from the career start) may want a better club, or one where he would be a starter; the chance is 10% per window. An AI club cannot refuse him. You can keep your own player for 15-40% of his market value or sell him outside the sales limit; the next match waits for your decision.
- Transfers screen with every window of the career and a league filter, linked from the round screen; an inbox message after each window with transfers; arrivals and departures on the club dashboard and a player's moves on the player dashboard.
- `npm run transfers:report` checks the balance of the transfer market over many seasons; with `-- --trader` it measures a club that trades as actively as a user can.
- Generations of players (#86): every summer from season 2 old players retire (from 33, at the latest at 40) and every club gets academy players aged 16-18: 2-3 in the leagues, 1-2 in the pool, your club too. Each player up to 23 has a potential, shown as 1-5 stars; the higher it is, the faster he grows until 24. The club dashboard lists the academy players and retirements of the season, the player dashboard shows a player's academy and the end of his career, and an inbox message sums up the summer.
- `npm run generations:report` checks over 20 seasons that the level and the age of the squads stay stable.
- Start swap (#75): the leaving player's column stands apart in the comparison, the best value of every attribute is bold and coloured, and you can open your squad on the same screen with the leaving player highlighted.

### Changed

- Coach points in the manager ranking also count the transfers: minus the price of the players bought, plus the income from the players sold, minus what you paid to keep players who asked to leave.
- Match screen (#49): player statistics are a table with one line per player, saves for goalkeepers and a ball for every goal.
- Injury proneness bars have the colour of a risk and say that lower is better (#16).
- A player who changed clubs during a season is listed once: among the scorers with the club of his latest goal, in the ratings with the club of his latest match. The top-scorer bonus goes to the coach who led the club of the latest goal for the whole season.

### Fixed

- The season-end panels show that they are loading (#33).
- The cup finals in the season summary show the league of both finalists (#35).

### Upgrading

- Run `npm run db:migrate`: migrations 0033-0035 add tables for transfers, generations and the requests to leave, plus a few columns. Back up the database first (`pg_dump`).
- Careers from 0.4.0 keep working: transfers start in their next window, potentials are drawn at the end of the season and academy players come in the next summer.

## [0.4.0] - 2026-12-23

### Added

- FA Cup (#64): the 92 clubs of tiers 1-4 and 32 of the 48 non-league pool clubs, nine single-match rounds (qualifying round, rounds 1-5, quarter-final, semi-final, final) between league matchdays, an open draw every round, extra time and penalties in every round, the semi-final and the final on a neutral pitch. Cup matches count in the manager ranking like League Cup matches; the winner's coach gets 4 stakes of his tier (a coach who wins both cups gets both bonuses).
- The cup screen has a tab per cup (League Cup | FA Cup); the round screen, match screen, live draw, inbox, season summary, coach achievements and the club and player dashboards name the right cup. Pool clubs get a league badge in cup ties.
- Cup records (#78): a screen with the biggest upsets (a club of a lower league knocks out a club of a higher one) and the furthest cup run of every league tier; the coach dashboard shows the coach's own cup upsets and best cup runs.
- Club dashboard: the current league table with the club highlighted, and the squad with every player parameter in sortable tabs (#83).
- Squad screen: attributes improved by paid training in the current season are green in the squad table and the attributes window, with the gain in a tooltip (#85).
- Club and coach names on the round screen link to their dashboards.

### Changed

- The cup draw opens on demand ("See the draw" next to the match button and on the cup screen) in a window with the pots (seeded and unseeded in League Cup rounds 1-2, one pot otherwise): draw one ball per click or draw to the end; every drawn club leaves its pot (#80).
- A cup round is drawn one league matchday earlier, so you know your cup opponent before the last league match before the tie (#82).
- The season has 66 positions: 46 league matchdays, 7 League Cup and 9 FA Cup rounds, the play-offs at 63-65.

### Fixed

- An injured player in the saved lineup leaves it instead of blocking the lineup in a loop.
- The inbox message about a cup draw waits until the draw is shown.

### Upgrading

- Run `npm run db:migrate`: one migration replaces an index on the fixtures table (no data changes).
- Careers created before this version do not continue (the calendar changed); start a new career.

## [0.3.1] - 2026-12-20

### Changed

- Paid training is limited to 15 sessions per coach and season (#73); the squad screen shows how many are left, and AI coaches obey the limit too. A session now costs three times as much (75 / 22.5 / 7.5 / 0.75 / 0.075 points for tiers 1–5) and gives three times the expected gain: a team session has a 5% chance of +3.6 per player, an individual one 60% of +3.6. Sessions already bought in the running season count towards the 15.

### Upgrading

- No migration: `git pull` and `npm install` are enough. Careers keep working and get the new prices and the limit at once.

## [0.3.0] - 2026-12-19

### Added

- Coach market for your coach: up to 3 job offers in a coach window from clubs with a vacancy (accept one or decline them all; play waits for the decision), sacking by the same criteria as AI coaches, and unemployment until the next window with "Next round" and "Skip to the window", then 1-3 offers fitting your ranking (#67).
- The new-career form draws the coach nationality and age (#65).
- Paid training on the squad screen: spend coach points on a team session of an area (each player has a 5% chance of +1.2 in one attribute and a small injury risk) or on one player (30% chance of +2.4, no injury), with the result at once. A session costs 25 / 7.5 / 2.5 / 0.25 points in tiers 1-4, at most one per league matchday; AI coaches train at the same prices (#62).

### Changed

- Coach points are now also a currency: the season points in the manager ranking are net of paid training (#62).
- History, season pages and the development report show the club you coached in each season; the club dashboard also shows a club without a coach.
- The name pronunciation switch of the league table is a small icon apart from the overall/home/away filters (#70).
- The CY pronunciation button of the Welsh clubs (Cardiff, Swansea, Wrexham, Newport) plays bundled recordings of their Welsh names and works without a Welsh system voice (#71).

### Fixed

- Paging through a long table (manager ranking, scorers, ratings, all-time table, inbox) no longer crashes with "Maximum update depth exceeded" (#69).
- Match screen: the "Went off" list shows the cards of a player, so a sent-off player has his red card (#72).

### Upgrading

- Run `npm run db:migrate` (migration 0030 adds the job offers table, 0031 the paid training sessions; existing careers keep working, and their AI coaches start to train with the next league matchday).

## [0.2.0] - 2026-12-17

### Added

- League Cup: 92 clubs of tiers 1-4, seven single-match rounds between league matchdays (penalties straight after a draw, the final on neutral ground with extra time), played live or with "Play the round"; cup matches count in the manager ranking with the weight of the higher tier, and the winner's coach gets a trophy bonus. The cup has its own screen and a live draw (seeded pots in rounds 1-2).
- Coach market: AI coaches of tiers 1-4 are sacked and hired in a summer and a winter window; coach history per club on the dashboards.
- Coach profile on the new-career form (name, nationality, birth date); an empty name is drawn to fit the nationality (#61).
- Start swap: a career started at a random club below the top tier can swap one player with a club of the league above before the first match, comparing every attribute (#63, #66).
- Inbox with messages about cup draws, coach windows, the season end and other events (#51).
- Coach points for the top 5 scorers of a season (#40); cup and top-scorer bonuses in the season summary and the board panel (#58).
- Dark theme with a light/dark/system switcher.
- Match sounds (whistles, goals, cards, crowd) with an on/off switch.
- Club name pronunciation buttons in the league table, with a switch to hide them.
- League tables: column sorting (#37), pagination fitted to the screen (#36, #56) and an average player rating tab (#45).
- Match screen: team strength for each formation (#47), the last used formation as the default (#46), player names linked to the dashboard while paused or finished (#43), colour per substitution pair (#39), no hint to take off a substitute (#38), injured players first in the substitution list.
- Squad and lineup hints with fitness, cards and suggestions; formation shown on a pitch; career minutes in the squad screen.

### Changed

- The season position now has 57 steps (cup rounds inserted, play-offs at 54-56). Careers saved with 0.1.0 beyond matchday 2 are not compatible: start a new career.
- Pastel interface with theme tokens; the round and match screens fit on one screen.
- Previous round tab as a score grid with current table positions (#53).
- Home goals get the loud crowd roar, and the half-time whistle no longer runs into the kick-off whistle (#54, #55).

### Fixed

- Cardiff City, Swansea City and other Welsh clubs have country Wales (#59).
- Leaving a match no longer hangs or briefly shows another screen (#10, #34, #42), and a match settled in the background no longer shows the old view (#52).
- Step writes lock the game row (#11); player development guards against NaN (#26).
- Build output is separate from the dev server (#50).

## [0.1.0] - 2026-12-03

### Added

- Career start with a random League Two club or any club of tiers 1-4 in a four-league English world plus two generated pool groups.
- Manager ranking with coach points weighted by league level.
- Board objective for every season, with a review at the end.
- Promotions and relegations between all tiers, including the pool, with play-offs in the Championship, League One and League Two, and following seasons.
- Player development once per season (age, ratings, club coach) and a training focus.
- Minute-by-minute match engine with player ratings from 6.0 to 10, live commentary, substitutions, tactics and penalty shootouts.
- Dashboards for the coach, the club and the player.
- Season summary and history of all seasons.
- English and Polish interface.
- Optional real squads from the Data screen with your own API-Football key.

### Fixed

- A penalty shootout without takers no longer throws an error (#19).
- Player development: the coach offset is ranked within the league (#24).

[Unreleased]: https://github.com/BruceSpruce/dugout/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/BruceSpruce/dugout/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/BruceSpruce/dugout/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/BruceSpruce/dugout/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/BruceSpruce/dugout/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/BruceSpruce/dugout/releases/tag/v0.1.0
