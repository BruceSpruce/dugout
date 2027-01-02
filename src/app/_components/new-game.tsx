"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import {
	EUROPE_POOL_ID,
	isMarketCountry,
	type MarketCountry,
} from "~/engine/career-leagues";
import { START_SWAP_CANDIDATES } from "~/engine/start-swap";
import { appErrorOf, type ErrorTranslator, errorText } from "~/i18n/error-text";
import { leagueKeyOf } from "~/i18n/labels";
import {
	NATIONALITIES,
	nationalityCode,
	nationalityLabel,
} from "~/i18n/nationality";
import {
	COACH_AGE_MAX,
	COACH_AGE_MIN,
	drawCoachAge,
	drawCoachNationality,
} from "~/server/game/coach-profile";
import { api } from "~/trpc/react";
import { useCountryName } from "../game/[id]/_components/country-name";
import { CountryTabs } from "../game/[id]/_components/country-tabs";
import { groupByCountry } from "../game/[id]/_components/league-countries";

function leagueName(t: ErrorTranslator, leagueApiId: number | string): string {
	if (Number(leagueApiId) === EUROPE_POOL_ID) return t("career.europePool");
	const key = leagueKeyOf(leagueApiId);
	return key ? t(`career.league.${key}`) : String(leagueApiId).trim();
}

/** Error text; `worldNotLoaded` lists the missing leagues by name instead of id. */
function careerErrorText(t: ErrorTranslator, error: unknown): string {
	const data = appErrorOf(error);
	if (data?.code !== "worldNotLoaded") return errorText(t, error);
	const ids = String(data.params?.leagues ?? "").split(",");
	return `${t("errors.worldNotLoaded", {
		leagues: ids.map((id) => leagueName(t, id)).join(", "),
	})} ${t("career.worldNotLoadedHint")}`;
}

const field =
	"bg-surface text-foreground ring-border placeholder:text-muted-foreground rounded px-2 py-1 ring-1";

/**
 * New career: coach profile (names, nationality, age), then a random club of a random or a chosen
 * country, or a chosen club of tiers 1-4 of any country.
 */
export function NewGame() {
	const t = useTranslations();
	const router = useRouter();
	const locale = useLocale();
	const tn = useTranslations("player.nation");
	const countryName = useCountryName();
	const [firstName, setFirstName] = useState("");
	const [lastName, setLastName] = useState("");
	// Drawn after mount (a random value in the initial state would differ between server and client).
	const [nationality, setNationality] = useState("");
	const [ageText, setAgeText] = useState("");
	const [drawnAge, setDrawnAge] = useState(COACH_AGE_MIN);
	useEffect(() => {
		setNationality(drawCoachNationality(Math.random));
		const a = drawCoachAge(Math.random);
		setDrawnAge(a);
		setAgeText(String(a));
	}, []);
	const [picking, setPicking] = useState(false);
	// The picked league (competitionSeasonId); null = the top league of the open country.
	const [leagueId, setLeagueId] = useState<number | null>(null);
	const world = api.game.worldClubs.useQuery(undefined, { retry: false });
	const create = api.game.create.useMutation({
		onSuccess: ({ gameId, startSwaps }) =>
			router.push(startSwaps ? `/game/${gameId}/wymiany` : `/game/${gameId}`),
	});
	const busy = create.isPending || create.isSuccess;
	const ready = nationality !== "";
	const nationOptions = useMemo(() => {
		const subregionNames = {
			"GB-ENG": tn("GB-ENG"),
			"GB-SCT": tn("GB-SCT"),
			"GB-WLS": tn("GB-WLS"),
			"GB-NIR": tn("GB-NIR"),
		};
		return NATIONALITIES.map((n) => ({
			value: n,
			label: nationalityLabel(nationalityCode(n), locale, subregionNames) ?? n,
		})).sort((a, b) => a.label.localeCompare(b.label, locale));
	}, [locale, tn]);
	// An integer inside the allowed range, whatever was typed; empty or non-numeric text means the drawn age.
	const age = Math.min(
		COACH_AGE_MAX,
		Math.max(COACH_AGE_MIN, Math.round(Number(ageText)) || drawnAge),
	);
	// No choice = a random club of a random country.
	const start = (choice: { clubId?: number; country?: MarketCountry } = {}) =>
		create.mutate({
			...choice,
			firstName: firstName.trim() || undefined,
			lastName: lastName.trim() || undefined,
			nationality,
			age,
		});
	const countries = groupByCountry(world.data ?? []);

	const pill = (active: boolean) =>
		`rounded-full px-3 py-1 text-sm font-semibold ${
			active
				? "bg-primary text-primary-foreground"
				: "bg-surface-muted text-foreground hover:bg-border"
		}`;

	return (
		<section className="w-full max-w-4xl">
			<h2 className="mb-4 text-2xl font-bold">{t("home.newGame")}</h2>
			{world.isPending ? <p>{t("career.loadingWorld")}</p> : null}
			{world.error ? (
				<p className="text-danger">{careerErrorText(t, world.error)}</p>
			) : null}
			{world.data ? (
				<Panel bodyClassName="flex flex-col gap-4" padding="lg">
					<div className="grid gap-3 sm:grid-cols-2">
						<label className="flex flex-col gap-1">
							<span className="text-sm font-semibold">
								{t("career.firstName")}
							</span>
							<input
								className={field}
								disabled={busy}
								maxLength={30}
								onChange={(e) => setFirstName(e.target.value)}
								placeholder={t("career.namePlaceholder")}
								type="text"
								value={firstName}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span className="text-sm font-semibold">
								{t("career.lastName")}
							</span>
							<input
								className={field}
								disabled={busy}
								maxLength={30}
								onChange={(e) => setLastName(e.target.value)}
								placeholder={t("career.namePlaceholder")}
								type="text"
								value={lastName}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span className="text-sm font-semibold">
								{t("career.nationality")}
							</span>
							<select
								className={field}
								disabled={busy}
								onChange={(e) => setNationality(e.target.value)}
								value={nationality}
							>
								{nationOptions.map((o) => (
									<option key={o.value} value={o.value}>
										{o.label}
									</option>
								))}
							</select>
						</label>
						<label className="flex flex-col gap-1">
							<span className="text-sm font-semibold">{t("career.age")}</span>
							<input
								className={field}
								disabled={busy}
								inputMode="numeric"
								max={COACH_AGE_MAX}
								min={COACH_AGE_MIN}
								onBlur={() => setAgeText(String(age))}
								onChange={(e) => setAgeText(e.target.value)}
								type="number"
								value={ageText}
							/>
						</label>
					</div>
					<fieldset>
						<legend className="mb-2 text-sm font-semibold">
							{t("career.randomClub")}
						</legend>
						<div className="flex flex-wrap items-center gap-3">
							<Button
								disabled={busy || !ready}
								onClick={() => start()}
								type="button"
							>
								{t("career.randomCountry")}
							</Button>
							{countries
								.map((g) => g.country)
								.filter(isMarketCountry)
								.map((country) => (
									<Button
										disabled={busy || !ready}
										key={country}
										onClick={() => start({ country })}
										type="button"
										variant="secondary"
									>
										{countryName(country)}
									</Button>
								))}
						</div>
						<p className="text-muted-foreground mt-2 text-sm">
							{t("career.randomClubHint", {
								random: START_SWAP_CANDIDATES.randomCountry,
								chosen: START_SWAP_CANDIDATES.chosenCountry,
							})}
						</p>
					</fieldset>
					<div>
						<Button
							aria-expanded={picking}
							disabled={busy || !ready}
							onClick={() => setPicking((p) => !p)}
							type="button"
							variant="secondary"
						>
							{picking ? "▾" : "▸"} {t("career.chooseClub")}
						</Button>
					</div>
					{picking ? (
						<CountryTabs
							countries={countries.map(({ country, leagues }) => {
								const competition =
									leagues.find((c) => c.competitionSeasonId === leagueId) ??
									leagues[0];
								return {
									country,
									content: (
										<div className="flex flex-col gap-3">
											<div className="flex flex-wrap gap-2">
												{leagues.map((c) => (
													<button
														aria-pressed={c === competition}
														className={pill(c === competition)}
														key={c.competitionSeasonId}
														onClick={() => setLeagueId(c.competitionSeasonId)}
														type="button"
													>
														{leagueName(t, c.leagueApiId)}
													</button>
												))}
											</div>
											<ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
												{(competition?.clubs ?? []).map((c) => (
													<li key={c.clubId}>
														<button
															className="border-border bg-surface hover:bg-surface-muted flex w-full flex-col items-center gap-2 rounded-lg border p-3 text-center disabled:opacity-50"
															disabled={busy || !ready}
															onClick={() => start({ clubId: c.clubId })}
															type="button"
														>
															{c.logoUrl ? (
																// biome-ignore lint/performance/noImgElement: external logo URLs, no remote image config
																<img
																	alt={c.name}
																	className="h-12 w-12"
																	src={c.logoUrl}
																/>
															) : null}
															<span className="text-sm font-semibold">
																{c.name}
															</span>
															{c.coach ? (
																<span className="text-muted-foreground text-xs">
																	{t("home.coach", {
																		name: c.coach.name,
																		formation: c.coach.formation,
																	})}
																</span>
															) : null}
														</button>
													</li>
												))}
											</ul>
										</div>
									),
								};
							})}
							onValueChange={() => setLeagueId(null)}
						/>
					) : null}
					{create.error ? (
						<p className="text-danger">{careerErrorText(t, create.error)}</p>
					) : null}
				</Panel>
			) : null}
		</section>
	);
}
