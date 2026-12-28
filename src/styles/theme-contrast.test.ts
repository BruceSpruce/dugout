import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/styles/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
	const start = css.indexOf(`${selector} {`);
	if (start < 0) throw new Error(`block ${selector} not found`);
	const end = css.indexOf("}", start);
	const body = css.slice(start, end);
	const vars: Record<string, string> = {};
	for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
		vars[m[1] as string] = (m[2] as string).toLowerCase();
	}
	return vars;
}

const THEMES: Record<string, Record<string, string>> = {
	light: block(":root"),
	dark: block(':root[data-theme="dark"]'),
};

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
		number,
		number,
	];
	return (hi + 0.05) / (lo + 0.05);
}

// [text, background]
const PAIRS: [string, string][] = [
	["foreground", "background"],
	["foreground", "surface"],
	["foreground", "surface-muted"],
	["foreground", "highlight"],
	["success", "highlight"],
	// Potential stars, also in a starter's row of the squad screen.
	["warning", "background"],
	["warning", "highlight"],
	["muted-foreground", "highlight"],
	["muted-foreground", "background"],
	["muted-foreground", "surface"],
	["muted-foreground", "surface-muted"],
	...[
		"link",
		"success",
		"warning",
		"danger",
		"info",
		"rating-none",
		"rating-best",
		"rating-top",
		"rating-high",
		"rating-mid",
		"rating-low",
	].map((n): [string, string] => [n, "surface"]),
	["primary-foreground", "primary"],
	["accent-foreground", "accent"],
	...Array.from({ length: 10 }, (_, i): [string, string] => [
		"badge-foreground",
		`badge-${i + 1}`,
	]),
	...Array.from({ length: 5 }, (_, i): [string, string] => [
		"badge-foreground",
		`sub-pair-${i + 1}`,
	]),
	["pitch-foreground", "pitch"],
	["player-icon-foreground", "player-icon"],
	// The title and the small text of the title artwork.
	["art-title-from", "art-backdrop"],
	["art-title-to", "art-backdrop"],
	["art-foreground", "art-backdrop"],
];

describe("theme palettes", () => {
	it("define the same colour variables in both themes", () => {
		const light = Object.keys(THEMES.light as object).sort();
		const dark = Object.keys(THEMES.dark as object).sort();
		expect(light.length).toBeGreaterThan(0);
		expect(dark).toEqual(light);
	});

	for (const [theme, vars] of Object.entries(THEMES)) {
		it(`${theme}: text/background pairs reach WCAG 4.5`, () => {
			const failures: string[] = [];
			let min = Number.POSITIVE_INFINITY;
			for (const [fg, bg] of PAIRS) {
				const a = vars[fg];
				const b = vars[bg];
				if (!a || !b) {
					failures.push(`${theme}: ${fg} on ${bg}: variable missing`);
					continue;
				}
				const ratio = contrast(a, b);
				min = Math.min(min, ratio);
				if (ratio < 4.5) {
					failures.push(
						`${theme}: ${fg} (${a}) on ${bg} (${b}) = ${ratio.toFixed(2)}`,
					);
				}
			}
			console.log(`${theme} min contrast: ${min.toFixed(2)}`);
			expect(failures).toEqual([]);
		});
	}
});
