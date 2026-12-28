"use client";

// The cup tabs of the cup screen: the cups of the user's country and, in a career of several
// countries, "Other" with a country picker and the cups of that country. Every cup's content is
// rendered by the server page, switching only swaps it and writes `?cup=<id>` into the URL
// (history.replaceState, no server round trip), so a reload or a shared link opens the same cup.

import { useTranslations } from "next-intl";
import { useState } from "react";

import { type TabItem, Tabs } from "~/components/ui/tabs";
import { CountryTabs } from "../../_components/country-tabs";
import {
	type CupGroup,
	cupOfCountry,
	cupOfTab,
	foreignCountryOf,
	OTHER_TAB,
	tabOfCup,
} from "./cup-choice";

type CupTabsProps = {
	/** The cups by country, the user's country first. */
	groups: CupGroup<TabItem>[];
	/** The cup shown first: the one the server chose (`?cup=` or the cup with the nearest round). */
	initial: string;
};

/** The choice starts again when the server picks another cup. */
export function CupTabs(props: CupTabsProps) {
	return <CupChoice key={props.initial} {...props} />;
}

function CupChoice({ groups, initial }: CupTabsProps) {
	const t = useTranslations("cup");
	const [cup, setCup] = useState(initial);
	// Only for "Other" to come back to it; what is shown follows from `cup`.
	const [lastForeign, setLastForeign] = useState(
		foreignCountryOf(groups, initial) === null ? null : initial,
	);
	const [own, ...others] = groups;
	if (!own) return null;

	const pick = (id: string) => {
		setCup(id);
		if (foreignCountryOf(groups, id) !== null) setLastForeign(id);
		const url = new URL(window.location.href);
		url.searchParams.set("cup", id);
		window.history.replaceState(window.history.state, "", url);
	};

	const tabs: TabItem[] = [...own.tabs];
	if (others.length > 0) {
		tabs.push({
			id: OTHER_TAB,
			label: t("other"),
			content: (
				<CountryTabs
					countries={others.map((g) => ({
						country: g.country,
						content: (
							<Tabs
								className="gap-4"
								onValueChange={pick}
								panelClassName="flex flex-col gap-8"
								tabs={g.tabs}
								value={cup}
							/>
						),
					}))}
					onValueChange={(country) => pick(cupOfCountry(groups, country, cup))}
					value={foreignCountryOf(groups, cup) ?? undefined}
				/>
			),
		});
	}

	return (
		<Tabs
			className="w-full max-w-3xl gap-4"
			onValueChange={(tab) => pick(cupOfTab(groups, tab, lastForeign))}
			panelClassName="flex flex-col gap-8"
			tabs={tabs}
			value={tabOfCup(groups, cup)}
		/>
	);
}
