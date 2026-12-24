import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) },
	},
	test: {
		// Some engine tests simulate for 4-5 s, close to the default 5 s when the machine is busy.
		testTimeout: 30_000,
		environment: "node",
		include: ["src/**/*.test.ts"],
	},
});
