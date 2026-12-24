import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import en from "../../messages/en.json";
import pl from "../../messages/pl.json";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
	const out = new Map<string, string>();
	for (const [key, value] of Object.entries(tree)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof value === "string") out.set(path, value);
		else for (const [k, v] of flatten(value, path)) out.set(k, v);
	}
	return out;
}

const BRANCHING = new Set(["plural", "select", "selectordinal"]);

/** Index of the "}" matching the "{" at `open`. */
function matchingBrace(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === "{") depth++;
		else if (text[i] === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	throw new Error(`Unbalanced braces in: ${text}`);
}

/** Argument names used in an ICU message, including those inside plural/select branches. */
function icuArgs(message: string): Set<string> {
	const names = new Set<string>();
	let i = 0;
	while (i < message.length) {
		const ch = message[i];
		if (ch === "'" && /[{}#]/.test(message[i + 1] ?? "")) {
			// ICU quoting: '{literal}' — skip to the closing apostrophe.
			const close = message.indexOf("'", i + 1);
			i = close === -1 ? message.length : close + 1;
			continue;
		}
		if (ch !== "{") {
			i++;
			continue;
		}
		const close = matchingBrace(message, i);
		const body = message.slice(i + 1, close);
		const [rawName, rawType] = body.split(",");
		const name = rawName?.trim() ?? "";
		if (name) names.add(name);
		const type = rawType?.trim();
		if (type && BRANCHING.has(type)) {
			// Branches: everything after "name, type," as `selector {content}` pairs.
			const branches = body.slice(body.indexOf(",", body.indexOf(",") + 1) + 1);
			let j = 0;
			while (j < branches.length) {
				const open = branches.indexOf("{", j);
				if (open === -1) break;
				const end = matchingBrace(branches, open);
				for (const n of icuArgs(branches.slice(open + 1, end))) names.add(n);
				j = end + 1;
			}
		}
		i = close + 1;
	}
	return names;
}

describe("icuArgs", () => {
	it("finds simple, typed and nested arguments", () => {
		expect([...icuArgs("Hello")]).toEqual([]);
		expect([...icuArgs("{a} and {b, number}")].sort()).toEqual(["a", "b"]);
		expect(
			[
				...icuArgs(
					"{n, plural, one {# mecz z {club}} few {# mecze} other {# meczów {when}}}",
				),
			].sort(),
		).toEqual(["club", "n", "when"]);
		expect([...icuArgs("'{not}' {real}")]).toEqual(["real"]);
	});
});

describe("messages parity", () => {
	const plFlat = flatten(pl as Tree);
	const enFlat = flatten(en as Tree);

	it("pl.json and en.json have the same keys", () => {
		expect([...plFlat.keys()].sort()).toEqual([...enFlat.keys()].sort());
	});

	it("each key uses the same ICU arguments in both languages", () => {
		for (const [key, enText] of enFlat) {
			const plText = plFlat.get(key);
			if (plText === undefined) continue;
			expect([...icuArgs(plText)].sort(), key).toEqual(
				[...icuArgs(enText)].sort(),
			);
		}
	});
});

/** Branch keywords of every `{arg, plural, ...}` in a message (top level of the plural body). */
function pluralBranches(message: string): Set<string>[] {
	const out: Set<string>[] = [];
	const re = /\{\s*\w+\s*,\s*plural\s*,/g;
	for (let m = re.exec(message); m; m = re.exec(message)) {
		const end = matchingBrace(message, m.index);
		const body = message.slice(m.index + m[0].length, end);
		const keys = new Set<string>();
		let depth = 0;
		let word = "";
		for (const ch of body) {
			if (ch === "{") {
				if (depth === 0 && word.trim())
					keys.add(word.trim().split(/\s+/).pop() ?? "");
				depth++;
				word = "";
			} else if (ch === "}") depth--;
			else if (depth === 0) word += ch;
		}
		out.push(keys);
	}
	return out;
}

describe("plural categories", () => {
	it.each([
		["pl", pl],
		["en", en],
	] as const)(
		"every plural in %s covers the language's categories",
		(locale, tree) => {
			const needed = new Intl.PluralRules(locale).resolvedOptions()
				.pluralCategories;
			const gaps: string[] = [];
			for (const [key, message] of flatten(tree as Tree)) {
				for (const branches of pluralBranches(message)) {
					const missing = needed.filter((c) => !branches.has(c));
					if (missing.length > 0) gaps.push(`${key}: ${missing.join(",")}`);
				}
			}
			expect(gaps).toEqual([]);
		},
	);

	it("finds the branches of a plural", () => {
		expect([
			...(pluralBranches(
				"{n, plural, one {# mecz} few {# mecze} other {# meczu}}",
			)[0] ?? []),
		]).toEqual(["one", "few", "other"]);
	});
});

describe("generations texts", () => {
	const tPl = createTranslator({ locale: "pl", messages: pl });
	const tEn = createTranslator({ locale: "en", messages: en });

	it.each([
		[1, "1 wychowanek dołączył do kadry: X", "1 academy player joined"],
		[3, "3 wychowankowie dołączyli do kadry: X", "3 academy players joined"],
		[5, "5 wychowanków dołączyło do kadry: X", "5 academy players joined"],
	])("counts %i academy players", (count, inPl, inEn) => {
		const args = { count, names: "X" };
		expect(tPl("inbox.generations.joined", args)).toBe(inPl);
		expect(tEn("inbox.generations.joined", args)).toBe(`${inEn} the squad: X`);
	});

	it("counts the world", () => {
		const args = { joined: 312, retired: 95 };
		expect(tPl("inbox.generations.world", args)).toBe(
			"We wszystkich klubach: 312 wychowanków, 95 zakończonych karier",
		);
		expect(tEn("inbox.generations.world", args)).toBe(
			"Across all clubs: 312 academy players, 95 retirements",
		);
	});

	it("labels the stars", () => {
		const args = { stars: 4, max: 5 };
		expect(tPl("common.potential.stars", args)).toBe(
			"Potencjał: 4 z 5 gwiazdek",
		);
		expect(tEn("common.potential.stars", args)).toBe(
			"Potential: 4 out of 5 stars",
		);
	});
});
