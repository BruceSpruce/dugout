import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("compose.yaml", () => {
	it("starts the published image of the version in package.json", () => {
		const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
			version: string;
		};
		expect(readFileSync("compose.yaml", "utf8")).toContain(
			`image: ghcr.io/brucespruce/dugout:\${DUGOUT_VERSION:-${version}}`,
		);
	});
});
