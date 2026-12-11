# Contributing to Dugout

Thanks for your interest! Dugout is a small, single-maintainer hobby project: an offline football manager game. Contributions are welcome within the rules below.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting bugs

Search the [open](https://github.com/BruceSpruce/dugout/issues) and [closed](https://github.com/BruceSpruce/dugout/issues?q=is%3Aissue+is%3Aclosed) issues first. If nothing matches, open a new issue with the **Bug report** template: what you did, what you saw (a screenshot helps), what you expected, and the language (PL/EN) and theme (light/dark) you used.

## Requesting features

Open an issue with the **Feature request** template and describe the problem you want solved. The game follows its own product plan, so not every idea fits; we will discuss it in the issue before any code is written.

## Working on an issue

1. Pick an issue labelled [`help wanted`](https://github.com/BruceSpruce/dugout/issues?q=is%3Aopen+label%3A%22help+wanted%22) or [`good first issue`](https://github.com/BruceSpruce/dugout/issues?q=is%3Aopen+label%3A%22good+first+issue%22). Other issues are reserved for the maintainer.
2. Comment that you want to work on it and **wait until the maintainer confirms it** (an assignment or a reply in the issue). Pull requests for unconfirmed issues may be closed.
3. Fork the repository, create a branch from `main`, and open a pull request against `main` that says `Fixes #<number>`.
4. Keep the pull request small and limited to its issue. No unrelated formatting or refactoring.

Using AI tools is fine. [AGENTS.md](AGENTS.md) is the guide for agents and humans alike: read it before you start. Some files it references (under `context/`) are private and not in the repository; the issue holds everything you need.

### Areas that need the maintainer's agreement first

Do not change these without an explicit go-ahead in the issue:

- the match and season engine (`src/engine/`): every engine change needs a full recalibration of all leagues on the maintainer's data;
- player development, the coach market and the coach ranking points;
- the database schema and migrations (`src/server/db/schema.ts`, `drizzle/`);
- data imports (`src/import/`) and the verbatim openfootball copies in `data/openfootball/` (never edit those).

## Setup

Follow [Setup (no API key)](README.md#setup-no-api-key) in the README: Node.js 20.6+, npm and Docker. No API key is needed.

## Rules for code

- TypeScript strict; Biome formatting (tabs) and lint: run `npm run check:write`.
- UI: theme token classes only (`bg-surface`, `text-muted-foreground`, ...). No literal colours (hex, `rgb()`, palette classes like `bg-green-500`) and no arbitrary values (`-[13px]`). A new token goes into both the light and the dark block of `src/styles/globals.css`. Check the shared components in `src/components/ui/` before writing a new one.
- Every visible text exists in Polish and English (`messages/`); no hard-coded strings.
- Tests sit next to the code as `src/**/*.test.ts` and must not need the network, an API key or a running database.
- Conventional Commits: `feat:`, `fix:`, `chore:`.

## Before you open a pull request

All four must pass:

```bash
npm test
npm run typecheck
npm run check
npm run build
```

For UI changes, add screenshots in the light and the dark theme. Never commit `.env`, API keys or files from `.data/` or `context/`.

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
