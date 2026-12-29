"use client";

import { useTranslations } from "next-intl";

import { Tabs } from "~/components/ui/tabs";
import { careerLeagueOf } from "~/engine/career-leagues";
import { leagueKeyOf } from "~/i18n/labels";
import type { RouterOutputs } from "~/trpc/react";
import { CountryTabs } from "../../_components/country-tabs";
import { groupByCountry } from "../../_components/league-countries";
import { AllTimeTable } from "./all-time-table";

/** The all-time tables: a country picker, a tab per league; opens on the user's league. */
export function AllTimeTables({
	gameId,
	tables,
	userLeagueApiId,
	userClubId,
}: {
	gameId: number;
	tables: RouterOutputs["game"]["history"]["allTime"];
	userLeagueApiId: number;
	userClubId: number;
}) {
	const t = useTranslations("round.leagueTab");
	return (
		<CountryTabs
			countries={groupByCountry(tables).map((c) => ({
				country: c.country,
				content: (
					<Tabs
						// The countries share the place of the picker: without a key also its choice.
						defaultValue={
							c.leagues.some((l) => l.leagueApiId === userLeagueApiId)
								? String(userLeagueApiId)
								: undefined
						}
						key={c.country}
						tabs={c.leagues.map((l) => {
							const key = leagueKeyOf(l.leagueApiId);
							return {
								id: String(l.leagueApiId),
								label: key ? t(key) : String(l.leagueApiId),
								content: (
									<AllTimeTable
										gameId={gameId}
										key={l.leagueApiId}
										rows={l.rows}
										userClubId={userClubId}
									/>
								),
							};
						})}
					/>
				),
			}))}
			defaultValue={careerLeagueOf(userLeagueApiId).country}
		/>
	);
}
