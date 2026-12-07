import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Files and directories scanned for literal colours and arbitrary values. A directory means every
// .ts/.tsx file under it (recursively); a later phase extends this list as views are cleaned.
const SCANNED: { dir: string; ext: RegExp }[] = [
	{ dir: "src/components/ui", ext: /\.tsx$/ },
	// Every view and the colour helpers next to them (pill.ts, rating.ts, points-format.ts).
	{ dir: "src/app", ext: /\.tsx?$/ },
];

const LITERAL =
	/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(|-\[[0-9.]+(px|rem)\]|\b(bg|text|border|ring|outline|from|via|to|fill|stroke|shadow|divide)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b/;

function walk(dir: string, ext: RegExp): string[] {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) return walk(p, ext);
		return ext.test(name) ? [p] : [];
	});
}

describe("no literal colours in cleaned files", () => {
	const files = SCANNED.flatMap((s) => walk(join(process.cwd(), s.dir), s.ext));

	it("scans at least one file", () => {
		expect(files.length).toBeGreaterThan(0);
	});

	it("finds no hex/rgb/palette colours or arbitrary px/rem values", () => {
		const hits: string[] = [];
		for (const file of files) {
			readFileSync(file, "utf8")
				.split("\n")
				.forEach((line, i) => {
					if (LITERAL.test(line))
						hits.push(
							`${file.replace(`${process.cwd()}/`, "")}:${i + 1}: ${line.trim()}`,
						);
				});
		}
		expect(hits).toEqual([]);
	});
});
