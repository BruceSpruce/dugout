"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { errorText } from "~/i18n/error-text";
import { cupRoundKey, leagueKeyOf } from "~/i18n/labels";
import type { CareerStage } from "~/server/game/world";
import { api } from "~/trpc/react";

type SavedGame = {
	gameId: number;
	coachName: string;
	clubName: string;
	leagueName: string;
	leagueApiId: number | null;
	seasonNo: number;
	stage: CareerStage;
};

/**
 * Saved careers (coach, club, league, season) with delete; deleting asks inline first (no
 * browser dialog).
 */
export function SavedGames({ games }: { games: SavedGame[] }) {
	const t = useTranslations();
	const router = useRouter();
	const [confirming, setConfirming] = useState<number | null>(null);
	const leagueName = (g: SavedGame) => {
		const key = g.leagueApiId === null ? null : leagueKeyOf(g.leagueApiId);
		return key ? t(`career.league.${key}`) : g.leagueName;
	};
	const stageName = ({ stage }: SavedGame) =>
		stage.kind === "round"
			? t("home.stage.round", { round: stage.round })
			: stage.kind === "cup"
				? t("home.stage.cup", {
						round: t(`round.cup.${cupRoundKey(stage.round)}`),
					})
				: t(`home.stage.${stage.kind}`);
	const remove = api.game.delete.useMutation({
		onSuccess: () => {
			setConfirming(null);
			router.refresh();
		},
	});

	return (
		<section className="w-full max-w-4xl">
			<h2 className="mb-4 text-2xl font-bold">{t("home.yourGames")}</h2>
			<ul className="flex flex-col gap-2">
				{games.map((g) => (
					<li className="flex items-stretch gap-2" key={g.gameId}>
						<Link
							className="block flex-1 rounded-lg bg-white/10 p-3 hover:bg-white/20"
							href={`/game/${g.gameId}`}
						>
							{t("home.gameItem", {
								coach: g.coachName,
								club: g.clubName,
								league: leagueName(g),
								season: g.seasonNo,
								stage: stageName(g),
							})}
						</Link>
						{confirming === g.gameId ? (
							<div className="flex items-center gap-2 rounded-lg bg-red-950/60 px-3">
								<span className="text-sm">{t("home.deleteConfirm")}</span>
								<button
									className="rounded bg-red-600 px-2 py-1 text-sm font-semibold hover:bg-red-500 disabled:opacity-50"
									disabled={remove.isPending}
									onClick={() => remove.mutate({ gameId: g.gameId })}
									type="button"
								>
									{t("home.deleteYes")}
								</button>
								<button
									className="rounded bg-white/10 px-2 py-1 text-sm hover:bg-white/20"
									disabled={remove.isPending}
									onClick={() => setConfirming(null)}
									type="button"
								>
									{t("home.deleteNo")}
								</button>
							</div>
						) : (
							<button
								className="rounded-lg bg-white/10 px-3 text-sm hover:bg-red-700"
								onClick={() => {
									remove.reset();
									setConfirming(g.gameId);
								}}
								type="button"
							>
								{t("home.deleteGame")}
							</button>
						)}
					</li>
				))}
			</ul>
			{remove.error ? (
				<p className="mt-2 text-red-300">{errorText(t, remove.error)}</p>
			) : null}
		</section>
	);
}
