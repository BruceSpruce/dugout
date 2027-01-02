"use client";

// The names of the countries on the screens of one career, in the language of the page.

import { useLocale, useTranslations } from "next-intl";

import { NationFlag } from "~/components/ui/nation-flag";
import type { CareerCountry } from "~/engine/career-leagues";
import { nationalityCode, nationalityLabel } from "~/i18n/nationality";
import { useSeveralCountries } from "./tier-name";

export function useCountryName(): (country: string) => string {
	const locale = useLocale();
	const tn = useTranslations("player.nation");
	return (country) =>
		nationalityLabel(nationalityCode(country), locale, {
			"GB-ENG": tn("GB-ENG"),
			"GB-SCT": tn("GB-SCT"),
			"GB-WLS": tn("GB-WLS"),
			"GB-NIR": tn("GB-NIR"),
		}) ?? country;
}

/**
 * The country of a club on a line under its name, also for server pages; nothing in a career of one
 * country or for an unknown country.
 */
export function ClubCountry({ country }: { country: CareerCountry | null }) {
	const name = useCountryName();
	const several = useSeveralCountries();
	if (!several || country === null) return null;
	return (
		<span className="text-muted-foreground block text-xs">{name(country)}</span>
	);
}

/**
 * The flag and country of a club in the header of a dashboard, also for server pages: one of the seven
 * countries of the leagues or any other of the European pool. Nothing in a career of one country.
 */
export function ClubNation({ country }: { country: string | null }) {
	const name = useCountryName();
	const several = useSeveralCountries();
	if (!several || country === null) return null;
	return (
		<span className="whitespace-nowrap">
			<NationFlag code={nationalityCode(country)} /> {name(country)}
		</span>
	);
}
