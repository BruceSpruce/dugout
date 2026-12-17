"use client";

// The current start swap of a career begun at a random club: the leaving player, up to three
// candidates, pick / skip / finish. The server decides what is open; every mutation refetches it.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button, buttonClass } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import { errorText } from "~/i18n/error-text";
import { api, type RouterOutputs } from "~/trpc/react";
import { AttributeCompare } from "./attribute-compare";

type StartSwapState = RouterOutputs["game"]["startSwap"];
type SwapPlayer = Extract<StartSwapState, { open: true }>["leaving"];

function PlayerFacts({ player }: { player: SwapPlayer }) {
	const t = useTranslations("startSwap");
	const tl = useTranslations("labels");
	return (
		<ul className="text-muted-foreground flex flex-col gap-0.5 text-sm">
			<li>{tl(`position.${player.position}`)}</li>
			<li>
				{player.age === null ? t("ageUnknown") : t("age", { age: player.age })}
			</li>
			<li>{player.clubName}</li>
			<li className="text-foreground font-semibold">
				{t("overall", { overall: Math.round(player.overall) })}
			</li>
		</ul>
	);
}

export function SwapScreen({
	gameId,
	initialData,
}: {
	gameId: number;
	initialData: StartSwapState;
}) {
	const t = useTranslations("startSwap");
	const te = useTranslations();
	const utils = api.useUtils();
	const query = api.game.startSwap.useQuery({ gameId }, { initialData });
	const [error, setError] = useState<{ cause: unknown } | null>(null);

	const refresh = async () => {
		await utils.game.startSwap.invalidate({ gameId });
		void utils.game.roundScreen.invalidate();
	};
	const options = {
		onMutate: () => setError(null),
		onSuccess: refresh,
		onError: (cause: unknown) => {
			setError({ cause });
			// Another tab may have decided already: show what the server holds now.
			void utils.game.startSwap.invalidate({ gameId });
		},
	};
	const pick = api.game.startSwapPick.useMutation(options);
	const skip = api.game.startSwapSkip.useMutation(options);
	const finish = api.game.startSwapFinish.useMutation(options);
	const busy = pick.isPending || skip.isPending || finish.isPending;

	const state = query.data;
	if (!state.open) {
		return (
			<Panel bodyClassName="flex flex-col items-start gap-3" padding="lg">
				<p>{t("closed")}</p>
				<Link className={buttonClass("primary")} href={`/game/${gameId}`}>
					{t("toRound")}
				</Link>
			</Panel>
		);
	}

	return (
		<div className="flex w-full max-w-3xl flex-col gap-4">
			{state.total > 1 ? (
				<h2 className="text-xl font-bold">
					{t("swapOf", { swapNo: state.swapNo, total: state.total })}
				</h2>
			) : null}
			<Panel bodyClassName="flex flex-col gap-2" title={t("leaving")}>
				<span className="text-lg font-bold">{state.leaving.name}</span>
				<PlayerFacts player={state.leaving} />
			</Panel>
			<section className="flex flex-col gap-2">
				<h3 className="text-muted-foreground text-sm font-semibold">
					{t("candidates")}
				</h3>
				{state.candidates.length === 0 ? (
					<p className="text-muted-foreground">{t("noCandidates")}</p>
				) : (
					<ul className="grid gap-3 sm:grid-cols-3">
						{state.candidates.map((c) => (
							<li key={c.playerId}>
								<Panel bodyClassName="flex flex-col gap-3" className="h-full">
									<span className="font-bold">{c.name}</span>
									<PlayerFacts player={c} />
									<Button
										disabled={busy}
										onClick={() =>
											pick.mutate({
												gameId,
												swapNo: state.swapNo,
												playerId: c.playerId,
											})
										}
									>
										{t("pick")}
									</Button>
								</Panel>
							</li>
						))}
					</ul>
				)}
			</section>
			<AttributeCompare
				columns={[state.leaving, ...state.candidates].map((p) => ({
					key: String(p.playerId),
					name: p.name,
					values: p.attributes,
				}))}
			/>
			<div className="flex flex-wrap items-center gap-2">
				<Button
					disabled={busy}
					onClick={() => skip.mutate({ gameId, swapNo: state.swapNo })}
					variant="secondary"
				>
					{t("skip")}
				</Button>
				{state.swapNo < state.total ? (
					<Button
						disabled={busy}
						onClick={() => finish.mutate({ gameId })}
						variant="secondary"
					>
						{t("finish")}
					</Button>
				) : null}
			</div>
			{error ? (
				<p className="text-danger text-sm" role="alert">
					{errorText(te, error.cause, "unknown")}
				</p>
			) : null}
		</div>
	);
}
