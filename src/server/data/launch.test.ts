import { describe, expect, it } from "vitest";

import { launchArgs, launchEnv } from "./launch";

describe("launchArgs", () => {
	it("runs the import script of one league through tsx", () => {
		expect(launchArgs(42)).toEqual([
			"--import",
			"tsx",
			"scripts/data-import.ts",
			"--league",
			"42",
		]);
	});
});

describe("launchEnv", () => {
	it("drops the API key and node options, keeps the rest", () => {
		const env = {
			NODE_ENV: "production",
			DATABASE_URL: "postgresql://localhost/dugout",
			API_FOOTBALL_KEY: "secret",
			NODE_OPTIONS: "--inspect",
		} as const;
		expect(launchEnv(env)).toEqual({
			NODE_ENV: "production",
			DATABASE_URL: "postgresql://localhost/dugout",
		});
		expect(env.API_FOOTBALL_KEY).toBe("secret");
	});
});
