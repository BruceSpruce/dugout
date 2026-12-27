"use client";

// Names of the tiers on the screens of one career. The layout of `/game/[id]` says whether the
// career has several countries: then a tier is no longer one league and gets a neutral name.

import { useTranslations } from "next-intl";
import { createContext, type ReactNode, useContext } from "react";

import { tierLabelKey } from "./ranking-tiers";

const SeveralCountries = createContext(false);

export function CareerCountriesProvider({
	several,
	children,
}: {
	several: boolean;
	children: ReactNode;
}) {
	return <SeveralCountries value={several}>{children}</SeveralCountries>;
}

/** Whether the career has leagues of more than one country. */
export const useSeveralCountries = () => useContext(SeveralCountries);

/** The name of a tier (1-5, 0 = no club) in this career; the number itself for any other value. */
export function useTierName(): (tier: number | string) => string {
	const several = useSeveralCountries();
	const t = useTranslations("ranking");
	return (tier) => {
		const key = tierLabelKey(tier, several);
		return key ? t(key) : String(tier);
	};
}

/** useTierName as an element, for server pages. */
export function TierName({ tier }: { tier: number | string }) {
	return useTierName()(tier);
}
