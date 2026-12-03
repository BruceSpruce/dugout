# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/BruceSpruce/dugout/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/BruceSpruce/dugout/releases/tag/v0.1.0
