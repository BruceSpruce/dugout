"use client";

// The names of the countries on the screens of one career, in the language of the page.

import { useLocale, useTranslations } from "next-intl";

import type { CareerCountry } from "~/engine/career-leagues";
import { nationalityCode, nationalityLabel } from "~/i18n/nationality";
import { useSeveralCountries } from "./tier-name";

export function useCountryName(): (country: CareerCountry) => string {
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
