import { getTranslations } from "next-intl/server";

import pkg from "../../../package.json";

/**
 * The game version in the bottom left corner of every screen. It fits in the 12 px margin of the
 * full height screens, never takes a click, and has no z-index, so dialogs cover it.
 */
export async function AppVersion() {
	const t = await getTranslations("meta");
	return (
		<p className="text-2xs text-muted-foreground pointer-events-none absolute bottom-0 left-1 leading-none lg:fixed">
			<span aria-hidden>v{pkg.version}</span>
			<span className="sr-only">{t("version", { version: pkg.version })}</span>
		</p>
	);
}
