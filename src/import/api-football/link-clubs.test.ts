import { describe, expect, it } from "vitest";

import { type ClubLinkInput, planClubLinks } from "./link-clubs";
import { normalizeRegularSeasonFixtures } from "./normalize";

// Four clubs, double round robin, one match a day. API team ids 1..4, club ids 100..400.
const TEAMS = [1, 2, 3, 4];
const NAMES = ["Alpha", "Beta", "Gamma", "Delta"];
const PLAYOFF_TEAM = 9;
const day = (n: number) => new Date(Date.UTC(2024, 7, 1 + n, 15));
const clubOf = (apiId: number) => apiId * 100;

function schedule() {
	const out: { h: number; a: number; t: Date }[] = [];
	let i = 0;
	for (const h of TEAMS)
		for (const a of TEAMS) if (h !== a) out.push({ h, a, t: day(i++) });
	return out;
}

const rawFixture = (
	id: number,
	round: string,
	h: number,
	a: number,
	t: Date,
) => ({
	fixture: { id, date: t.toISOString(), status: { short: "FT" } },
	league: { round },
	teams: { home: { id: h }, away: { id: a } },
	goals: { home: 1, away: 0 },
	score: { halftime: { home: 0, away: 0 } },
});

// Raw fixtures.json: the regular season plus a relegation play-off against an extra team.
const rawFixtures = () => ({
	response: [
		...schedule().map((s, i) =>
			rawFixture(i + 1, `Regular Season - ${i + 1}`, s.h, s.a, s.t),
		),
		rawFixture(99, "Relegation Round", 4, PLAYOFF_TEAM, day(40)),
	],
});

const input = (): ClubLinkInput => ({
	apiFixtures: normalizeRegularSeasonFixtures(rawFixtures()),
	apiTeams: [...TEAMS, PLAYOFF_TEAM].map((apiId, i) => ({
		apiId,
		name: `${NAMES[i] ?? "Playoff"} FC`,
		code: `C${apiId}`,
		country: null,
		logoUrl: `https://logo/${apiId}.png`,
	})),
	existing: schedule().map((s) => ({
		homeClubId: clubOf(s.h),
		awayClubId: clubOf(s.a),
		kickoffAt: s.t,
	})),
	clubs: TEAMS.map((apiId, i) => ({
		id: clubOf(apiId),
		name: NAMES[i] ?? "",
		apiId: null,
	})),
	holders: new Map(),
});

describe("normalizeRegularSeasonFixtures", () => {
	it("drops relegation rounds and play-offs", () => {
		const f = normalizeRegularSeasonFixtures(rawFixtures());
		expect(f).toHaveLength(12);
		expect(f.some((x) => x.awayClubApiId === PLAYOFF_TEAM)).toBe(false);
	});
});

describe("planClubLinks", () => {
	it("links every club of the league with logo and code", () => {
		const links = planClubLinks(input());
		expect(links).toHaveLength(4);
		expect(links.find((l) => l.clubId === 300)).toEqual({
			clubId: 300,
			name: "Gamma",
			apiId: 3,
			apiName: "Gamma FC",
			code: "C3",
			logoUrl: "https://logo/3.png",
			changed: true,
		});
	});

	it("tolerates a match postponed by a day", () => {
		const i = input();
		const first = i.apiFixtures[0];
		if (!first) throw new Error("fixture");
		i.apiFixtures[0] = { ...first, kickoffAt: day(-1) };
		expect(planClubLinks(i)).toHaveLength(4);
	});

	it("ignores the play-off opponent", () => {
		expect(planClubLinks(input()).map((l) => l.apiId)).not.toContain(
			PLAYOFF_TEAM,
		);
	});

	it("marks a re-run as unchanged", () => {
		const i = input();
		i.clubs = i.clubs.map((c) => ({ ...c, apiId: c.id / 100 }));
		expect(planClubLinks(i).every((l) => !l.changed)).toBe(true);
	});

	it("throws when the mapping is not a bijection", () => {
		const i = input();
		i.apiFixtures = i.apiFixtures.map((f) =>
			f.homeClubApiId === 2 ? { ...f, homeClubApiId: 1 } : f,
		);
		expect(() => planClubLinks(i)).toThrow(/club matching failed/);
	});

	it("throws when a club already has another api_id", () => {
		const i = input();
		i.clubs = i.clubs.map((c) => (c.id === 200 ? { ...c, apiId: 77 } : c));
		expect(() => planClubLinks(i)).toThrow(/already has api_id 77/);
	});

	it("throws when another club holds the api_id", () => {
		const i = input();
		i.holders = new Map([[3, 555]]);
		expect(() => planClubLinks(i)).toThrow(/held by club 555/);
	});
});
