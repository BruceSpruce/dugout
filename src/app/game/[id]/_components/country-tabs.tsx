"use client";

// The country picker above a list of leagues. A career of one country has nothing to pick: its
// content is shown alone. In a career of several countries a list with only one of them still names it.

import type { ReactNode } from "react";

import { Tabs } from "~/components/ui/tabs";
import type { CareerCountry } from "~/engine/career-leagues";
import { useCountryName } from "./country-name";
import { useSeveralCountries } from "./tier-name";

export function CountryTabs({
	countries,
	defaultValue,
	value,
	onValueChange,
	panelClassName,
}: {
	countries: { country: CareerCountry; content: ReactNode }[];
	/** The country open at first; with `value` the parent owns the choice. */
	defaultValue?: CareerCountry;
	value?: CareerCountry;
	onValueChange?: (country: CareerCountry) => void;
	/** Extra classes of the panel, only with a picker. */
	panelClassName?: string;
}) {
	const name = useCountryName();
	const several = useSeveralCountries();
	const [first, ...others] = countries;
	if (!first) return null;
	if (others.length === 0 && !several) return first.content;
	return (
		<Tabs
			defaultValue={defaultValue}
			onValueChange={(id) => {
				const picked = countries.find((c) => c.country === id);
				if (picked) onValueChange?.(picked.country);
			}}
			panelClassName={panelClassName}
			tabs={countries.map((c) => ({
				id: c.country,
				label: name(c.country),
				content: c.content,
			}))}
			value={value}
		/>
	);
}
