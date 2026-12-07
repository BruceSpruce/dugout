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
							className="border-border bg-surface hover:bg-surface-muted block flex-1 rounded-lg border p-3"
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
							<div className="bg-danger/10 flex items-center gap-2 rounded-lg px-3">
								<span className="text-sm">{t("home.deleteConfirm")}</span>
								<button
									className="bg-danger text-surface hover:bg-danger/80 rounded px-2 py-1 text-sm font-semibold disabled:opacity-50"
									disabled={remove.isPending}
									onClick={() => remove.mutate({ gameId: g.gameId })}
									type="button"
								>
									{t("home.deleteYes")}
								</button>
								<button
									className="border-border bg-surface hover:bg-surface-muted rounded border px-2 py-1 text-sm"
									disabled={remove.isPending}
									onClick={() => setConfirming(null)}
									type="button"
								>
									{t("home.deleteNo")}
								</button>
							</div>
						) : (
							<button
								className="border-border bg-surface hover:bg-danger hover:text-surface rounded-lg border px-3 text-sm"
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
				<p className="text-danger mt-2">{errorText(t, remove.error)}</p>
			) : null}
		</section>
	);
}
