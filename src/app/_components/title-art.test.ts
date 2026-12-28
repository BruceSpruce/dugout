import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("title picture", () => {
	const file = readFileSync(join(process.cwd(), "public/art/dugout.webp"));

	it("is a WebP under 700 kB", () => {
		expect(file.toString("latin1", 0, 4)).toBe("RIFF");
		expect(file.toString("latin1", 8, 12)).toBe("WEBP");
		expect(file.length).toBeLessThan(700_000);
	});
});
