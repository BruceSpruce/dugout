"use client";

// The job offers of a coach window the human has to decide (`game.offers`): accept one club or,
// with a club, decline them all. Play is blocked on the server until then; a decision refreshes
// the round screen query, which then shows the next state.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import { errorText } from "~/i18n/error-text";
import { leagueKeyOf } from "~/i18n/labels";
import { api } from "~/trpc/react";
import { ClubCountry } from "./country-name";

export function CoachOffers({ gameId }: { gameId: number }) {
	const t = useTranslations("offers");
	const te = useTranslations();
	const tl = useTranslations("career.league");
	const utils = api.useUtils();
	const query = api.game.offers.useQuery({ gameId });
	const decide = api.game.decideOffers.useMutation();
	const [busy, setBusy] = useState(false);
	// Guards a fast double click: state updates are not synchronous, a ref is (as season-actions).
	const sending = useRef(false);
	const [error, setError] = useState<{ cause: unknown } | null>(null);

	const send = async (
		input: { accept: number } | { declineAll: true },
	): Promise<void> => {
		if (sending.current) return;
		sending.current = true;
		setBusy(true);
		setError(null);
		try {
			await decide.mutateAsync({ gameId, ...input });
		} catch (e) {
			setError({ cause: e });
		}
		await Promise.all([
			utils.game.roundScreen.invalidate(),
			utils.game.offers.invalidate(),
		]).catch(() => undefined);
		void utils.game.inboxUnread.invalidate();
		sending.current = false;
		setBusy(false);
	};

	const data = query.data;
	return (
		<Panel>
			<h2 className="mb-1 text-lg font-bold">
				{data?.window
					? t("title", { window: te(`inbox.window.${data.window}`) })
					: t("titleNoWindow")}
			</h2>
			<p className="text-muted-foreground mb-2 text-sm">
				{data?.employed ? t("introEmployed") : t("intro")}
			</p>
			<ul className="flex flex-col gap-2">
				{(data?.offers ?? []).map((o) => {
					const key =
						o.leagueApiId === null ? null : leagueKeyOf(o.leagueApiId);
					return (
						<li
							className="border-border flex flex-wrap items-center justify-between gap-2 rounded border p-2"
							key={o.clubId}
						>
							<div className="flex flex-col text-sm">
								<Link
									className="font-semibold hover:underline"
									href={`/game/${gameId}/klub/${o.clubId}`}
								>
									{o.clubName}
								</Link>
								<span className="text-muted-foreground">
									{key ? tl(key) : (o.leagueName ?? "")} ·{" "}
									{t("tier", { tier: o.tier })}
								</span>
								<ClubCountry country={o.country} />
								<span>
									{o.kind === "vacancy"
										? t("vacancy")
										: t("replace", { coach: o.replacedCoachName ?? "" })}
								</span>
							</div>
							<Button
								disabled={busy}
								onClick={() => void send({ accept: o.clubId })}
								size="sm"
							>
								{t("accept")}
							</Button>
						</li>
					);
				})}
			</ul>
			{data?.employed ? (
				<Button
					className="mt-2"
					disabled={busy}
					onClick={() => void send({ declineAll: true })}
					size="sm"
					variant="secondary"
				>
					{t("declineAll")}
				</Button>
			) : null}
			{error || query.error ? (
				<p className="text-danger mt-2 text-sm" role="alert">
					{errorText(te, error?.cause ?? query.error)}
				</p>
			) : null}
		</Panel>
	);
}
