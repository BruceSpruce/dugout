"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { appErrorOf, type ErrorTranslator, errorText } from "~/i18n/error-text";
import { api } from "~/trpc/react";

/** leagueApiIds with a `career.league.<id>` name. */
const LEAGUE_KEYS = ["39", "40", "41", "42", "900001", "900002"] as const;
type LeagueKey = (typeof LEAGUE_KEYS)[number];
const isLeagueKey = (id: string): id is LeagueKey =>
	(LEAGUE_KEYS as readonly string[]).includes(id);

function leagueName(t: ErrorTranslator, leagueApiId: number | string): string {
	const id = String(leagueApiId).trim();
	return isLeagueKey(id) ? t(`career.league.${id}`) : id;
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

/** New career: optional coach name, a random League Two club or a club of tiers 1-4. */
export function NewGame() {
	const t = useTranslations();
	const router = useRouter();
	const [coachName, setCoachName] = useState("");
	const [picking, setPicking] = useState(false);
	const [tier, setTier] = useState(1);
	const world = api.game.worldClubs.useQuery(undefined, { retry: false });
	const create = api.game.create.useMutation({
		onSuccess: ({ gameId }) => router.push(`/game/${gameId}`),
	});
	const busy = create.isPending || create.isSuccess;
	const start = (clubId?: number) =>
		create.mutate({ clubId, coachName: coachName.trim() || undefined });
	const competition = world.data?.find((c) => c.tier === tier);

	const pill = (active: boolean) =>
		`rounded-full px-3 py-1 text-sm font-semibold ${
			active
				? "bg-green-500 text-[#071a0e]"
				: "bg-white/10 text-green-100 hover:bg-white/20"
		}`;

	return (
		<section className="w-full max-w-4xl">
			<h2 className="mb-4 text-2xl font-bold">{t("home.newGame")}</h2>
			{world.isPending ? <p>{t("career.loadingWorld")}</p> : null}
			{world.error ? (
				<p className="text-red-300">{careerErrorText(t, world.error)}</p>
			) : null}
			{world.data ? (
				<div className="flex flex-col gap-4 rounded-lg bg-white/10 p-4">
					<label className="flex flex-col gap-1 sm:max-w-sm">
						<span className="text-sm font-semibold">
							{t("career.coachName")}
						</span>
						<input
							className="rounded bg-[#071a0e] px-2 py-1 text-white ring-1 ring-white/20 placeholder:text-white/40"
							disabled={busy}
							maxLength={60}
							onChange={(e) => setCoachName(e.target.value)}
							placeholder={t("career.coachNamePlaceholder", {
								name: t("career.defaultCoachName"),
							})}
							type="text"
							value={coachName}
						/>
					</label>
					<div className="flex flex-wrap items-center gap-3">
						<button
							className="rounded bg-green-500 px-4 py-2 font-bold text-[#071a0e] hover:bg-green-400 disabled:opacity-50"
							disabled={busy}
							onClick={() => start()}
							type="button"
						>
							{t("career.randomClub")}
						</button>
						<button
							aria-expanded={picking}
							className="rounded bg-white/10 px-4 py-2 font-semibold hover:bg-white/20 disabled:opacity-50"
							disabled={busy}
							onClick={() => setPicking((p) => !p)}
							type="button"
						>
							{picking ? "▾" : "▸"} {t("career.chooseClub")}
						</button>
					</div>
					{picking ? (
						<div className="flex flex-col gap-3">
							<div className="flex flex-wrap gap-2">
								{world.data.map((c) => (
									<button
										className={pill(c.tier === tier)}
										key={c.competitionSeasonId}
										onClick={() => setTier(c.tier)}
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
											className="flex w-full flex-col items-center gap-2 rounded-lg bg-white/10 p-3 text-center hover:bg-white/20 disabled:opacity-50"
											disabled={busy}
											onClick={() => start(c.clubId)}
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
											<span className="text-sm font-semibold">{c.name}</span>
											{c.coach ? (
												<span className="text-xs text-white/70">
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
					) : null}
					{create.error ? (
						<p className="text-red-300">{careerErrorText(t, create.error)}</p>
					) : null}
				</div>
			) : null}
		</section>
	);
}
