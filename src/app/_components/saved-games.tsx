"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { errorText } from "~/i18n/error-text";
import { cupKeyOf, cupRoundKey, leagueKeyOf } from "~/i18n/labels";
import type { CareerStage } from "~/server/game/world";
import { api } from "~/trpc/react";

type SavedGame = {
	gameId: number;
	coachName: string;
	/** Null while the coach is unemployed. */
	clubName: string | null;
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
						cup: t(`career.league.${cupKeyOf(stage.cup)}`),
						round: t(`round.cup.${cupRoundKey(stage.cup, stage.round)}`),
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
								club: g.clubName ?? t("offers.noClub"),
								league: leagueName(g),
								season: g.seasonNo,
								stage: stageName(g),
							})}
						</Link>
						{confirming === g.gameId ? (
							<div className="bg-danger/10 flex items-center gap-2 rounded-lg px-3">
								<span className="text-sm">{t("home.deleteConfirm")}</span>
								<Button
									disabled={remove.isPending}
									onClick={() => remove.mutate({ gameId: g.gameId })}
									size="sm"
									type="button"
									variant="destructive"
								>
									{t("home.deleteYes")}
								</Button>
								<Button
									disabled={remove.isPending}
									onClick={() => setConfirming(null)}
									size="sm"
									type="button"
									variant="secondary"
								>
									{t("home.deleteNo")}
								</Button>
							</div>
						) : (
							<Button
								onClick={() => {
									remove.reset();
									setConfirming(g.gameId);
								}}
								size="sm"
								type="button"
								variant="danger"
							>
								{t("home.deleteGame")}
							</Button>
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
