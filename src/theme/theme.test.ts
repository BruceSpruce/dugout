import { describe, expect, it } from "vitest";

import {
	applyTheme,
	isThemeChoice,
	resolveTheme,
	THEME_STORAGE_KEY,
	themeInitScript,
} from "./theme";

describe("isThemeChoice", () => {
	it("accepts the three choices", () => {
		for (const v of ["light", "dark", "system"]) {
			expect(isThemeChoice(v)).toBe(true);
		}
	});

	it("rejects everything else", () => {
		for (const v of ["", "auto", "Dark", null, undefined, 1]) {
			expect(isThemeChoice(v)).toBe(false);
		}
	});
});

describe("resolveTheme", () => {
	it("follows the system for system", () => {
		expect(resolveTheme("system", true)).toBe("dark");
		expect(resolveTheme("system", false)).toBe("light");
	});

	it("ignores the system for an explicit choice", () => {
		expect(resolveTheme("light", true)).toBe("light");
		expect(resolveTheme("dark", false)).toBe("dark");
	});
});

describe("applyTheme", () => {
	it("sets data-theme and color-scheme", () => {
		const root = {
			dataset: {} as Record<string, string | undefined>,
			style: { colorScheme: "" },
		};
		applyTheme(root, "dark");
		expect(root.dataset.theme).toBe("dark");
		expect(root.style.colorScheme).toBe("dark");
	});
});

describe("themeInitScript", () => {
	function run(
		stored: string | null | "throw",
		systemDark: boolean,
	): { theme: string | undefined; colorScheme: string } {
		const root = {
			dataset: {} as Record<string, string | undefined>,
			style: { colorScheme: "" },
		};
		const document = { documentElement: root };
		const localStorage = {
			getItem(key: string) {
				if (stored === "throw") throw new Error("blocked");
				return key === THEME_STORAGE_KEY ? stored : null;
			},
		};
		const matchMedia = (query: string) => ({
			matches: query === "(prefers-color-scheme: dark)" && systemDark,
		});
		new Function("document", "localStorage", "matchMedia", themeInitScript)(
			document,
			localStorage,
			matchMedia,
		);
		return { theme: root.dataset.theme, colorScheme: root.style.colorScheme };
	}

	it("uses the system theme without an entry", () => {
		expect(run(null, true)).toEqual({ theme: "dark", colorScheme: "dark" });
		expect(run(null, false)).toEqual({ theme: "light", colorScheme: "light" });
	});

	it("prefers an explicit choice over the system", () => {
		expect(run("light", true).theme).toBe("light");
		expect(run("dark", false).theme).toBe("dark");
	});

	it("treats garbage as system", () => {
		expect(run("purple", true).theme).toBe("dark");
		expect(run("purple", false).theme).toBe("light");
	});

	it("falls back to system when storage throws", () => {
		expect(run("throw", true).theme).toBe("dark");
		expect(run("throw", false).theme).toBe("light");
	});
});
