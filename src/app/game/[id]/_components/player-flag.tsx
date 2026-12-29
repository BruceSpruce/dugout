"use client";

// The nationality of a player next to his name: text for an <option>, an element for a table.

import { useLocale, useTranslations } from "next-intl";

import { NationFlag } from "~/components/ui/nation-flag";
import {
	flagEmoji,
	hasFlag,
	nationalityCode,
	nationalityLabel,
	withNationality,
} from "~/i18n/nationality";

/** Localized country name of a nationality; the raw name outside the map, null when unknown. */
export function useNationalityLabel(): (
	nationality: string | null,
) => string | null {
	const locale = useLocale();
	const tn = useTranslations("player.nation");
	return (nationality) =>
		nationalityLabel(nationalityCode(nationality), locale, {
			"GB-ENG": tn("GB-ENG"),
			"GB-SCT": tn("GB-SCT"),
			"GB-WLS": tn("GB-WLS"),
			"GB-NIR": tn("GB-NIR"),
		}) ?? nationality;
}

/** The text of a player option: the name with the flag, or with the country name. */
export function useNameWithFlag(): (
	name: string,
	nationality: string | null,
) => string {
	const label = useNationalityLabel();
	return (name, nationality) => {
		const flag = flagEmoji(nationalityCode(nationality));
		// The country name is needed only without a flag (lists have hundreds of options).
		return withNationality(name, flag, flag ? null : label(nationality));
	};
}

/** The flag before a name in a table; the country name where there is none; else nothing. */
export function PlayerFlag({ nationality }: { nationality: string | null }) {
	const label = useNationalityLabel()(nationality);
	if (label === null) return null;
	const code = nationalityCode(nationality);
	return hasFlag(code) ? (
		<span aria-label={label} className="mr-1" role="img" title={label}>
			<NationFlag code={code} />
		</span>
	) : (
		<span className="text-muted-foreground mr-1 text-xs">{label}</span>
	);
}
