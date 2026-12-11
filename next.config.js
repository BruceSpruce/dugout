/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import "./src/env.js";

import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";
import createNextIntlPlugin from "next-intl/plugin";

// Finds ./src/i18n/request.ts on its own.
const withNextIntl = createNextIntlPlugin();

/**
 * `next dev` keeps `.next`; `next build` and `next start` use `.next-build`, so a build (for example
 * the pre-commit gate) never overwrites the files of a running dev server.
 *
 * @param {string} phase
 * @returns {import("next").NextConfig}
 */
export default function config(phase) {
	return withNextIntl({
		distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next" : ".next-build",
	});
}
